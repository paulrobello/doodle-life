import {
  createSourceOnlyRenderBinding,
  type FaceControlRegion,
  type RigArtifact,
} from "@doodle-life/rig-format";
import {
  assertValidPixels,
  type CanonicalArtwork,
  canonicalizePixels,
  readCanvasPixels,
  type RgbaPixels,
  writePixelsToCanvas,
} from "../artwork/core";

export type SourceCanvasFactory = () => HTMLCanvasElement;

declare const SOURCE_ONLY_CANVAS_BRAND: unique symbol;

export type SourceOnlyCanvas = HTMLCanvasElement & {
  readonly [SOURCE_ONLY_CANVAS_BRAND]: true;
};

interface SourceOnlyCanvasProvenance {
  readonly sourceHash: string;
  readonly width: number;
  readonly height: number;
}

const SOURCE_ONLY_CANVAS_PROVENANCE = new WeakMap<HTMLCanvasElement, SourceOnlyCanvasProvenance>();

export interface FacePixelLayer {
  readonly name: FaceControlRegion["name"];
  readonly pixels: RgbaPixels;
  readonly bounds: FacePixelBounds;
}

export interface FacePixelBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FacePixelPartition {
  readonly base: RgbaPixels;
  readonly layers: readonly FacePixelLayer[];
}

export interface FaceTextureCanvases {
  readonly base: HTMLCanvasElement;
  readonly layers: readonly {
    readonly name: FaceControlRegion["name"];
    readonly canvas: HTMLCanvasElement;
    readonly bounds: FacePixelBounds;
  }[];
}

export function partitionFacePixels(
  source: RgbaPixels,
  regions: readonly FaceControlRegion[],
): FacePixelPartition {
  assertValidPixels(source);
  const base = new Uint8ClampedArray(source.data);
  const claimed = new Set<number>();
  const layers: FacePixelLayer[] = [];

  for (const region of regions) {
    const layer = new Uint8ClampedArray(source.data.length);
    let copied = 0;
    let minimumX = source.width;
    let maximumX = -1;
    let minimumY = source.height;
    let maximumY = -1;
    for (const pixelIndex of region.sourcePixelIndices ?? []) {
      if (
        !Number.isInteger(pixelIndex) ||
        pixelIndex < 0 ||
        pixelIndex >= source.width * source.height ||
        claimed.has(pixelIndex)
      ) {
        continue;
      }
      claimed.add(pixelIndex);
      const dataIndex = pixelIndex * 4;
      layer.set(source.data.subarray(dataIndex, dataIndex + 4), dataIndex);
      base[dataIndex + 3] = 0;
      const x = pixelIndex % source.width;
      const y = Math.floor(pixelIndex / source.width);
      minimumX = Math.min(minimumX, x);
      maximumX = Math.max(maximumX, x);
      minimumY = Math.min(minimumY, y);
      maximumY = Math.max(maximumY, y);
      copied += 1;
    }
    if (copied > 0) {
      layers.push({
        name: region.name,
        pixels: { width: source.width, height: source.height, data: layer },
        bounds: {
          x: minimumX,
          y: minimumY,
          width: maximumX - minimumX + 1,
          height: maximumY - minimumY + 1,
        },
      });
    }
  }

  return {
    base: { width: source.width, height: source.height, data: base },
    layers,
  };
}

export function createFaceTextureCanvases(
  sourceCanvas: SourceOnlyCanvas,
  regions: readonly FaceControlRegion[],
  canvasFactory: SourceCanvasFactory = createBrowserCanvas,
): FaceTextureCanvases {
  const partition = partitionFacePixels(readCanvasPixels(sourceCanvas), regions);
  const base = canvasFactory();
  writePixelsToCanvas(base, partition.base);
  const layers = partition.layers.map((layer) => {
    const canvas = canvasFactory();
    writePixelsToCanvas(canvas, cropPixels(layer.pixels, layer.bounds));
    return { name: layer.name, canvas, bounds: layer.bounds };
  });
  return { base, layers };
}

function cropPixels(pixels: RgbaPixels, bounds: FacePixelBounds): RgbaPixels {
  const data = new Uint8ClampedArray(bounds.width * bounds.height * 4);
  for (let y = 0; y < bounds.height; y += 1) {
    const sourceStart = ((bounds.y + y) * pixels.width + bounds.x) * 4;
    const sourceEnd = sourceStart + bounds.width * 4;
    data.set(pixels.data.subarray(sourceStart, sourceEnd), y * bounds.width * 4);
  }
  return { width: bounds.width, height: bounds.height, data };
}

/**
 * Applies the visible cutout to an owned copy of the accepted artwork. RGB
 * values are always sampled from the immutable source; the mask affects alpha
 * only, and the invisible support mask is deliberately absent from this API.
 */
export function applyVisualMask(
  artwork: CanonicalArtwork,
  visualMask: Uint8ClampedArray,
): RgbaPixels {
  assertValidPixels(artwork);
  if (visualMask.length !== artwork.width * artwork.height) {
    throw new RangeError("The visual mask dimensions do not match the artwork.");
  }

  const masked = canonicalizePixels(artwork);
  for (let pixelIndex = 0; pixelIndex < visualMask.length; pixelIndex += 1) {
    const alphaIndex = pixelIndex * 4 + 3;
    masked.data[alphaIndex] = Math.round((masked.data[alphaIndex] * visualMask[pixelIndex]) / 255);
  }

  return canonicalizePixels(masked);
}

export function createSourceOnlyCanvas(
  artwork: CanonicalArtwork,
  visualMask: Uint8ClampedArray,
  canvasFactory: SourceCanvasFactory = createBrowserCanvas,
): SourceOnlyCanvas {
  const canvas = canvasFactory();
  writePixelsToCanvas(canvas, applyVisualMask(artwork, visualMask));
  SOURCE_ONLY_CANVAS_PROVENANCE.set(canvas, {
    sourceHash: normalizeSourceHash(artwork.sourceHash),
    width: artwork.width,
    height: artwork.height,
  });
  return canvas as SourceOnlyCanvas;
}

export function assertSourceOnlyCanvasMatchesRig(canvas: SourceOnlyCanvas, rig: RigArtifact): void {
  const binding = createSourceOnlyRenderBinding(rig);
  const provenance = SOURCE_ONLY_CANVAS_PROVENANCE.get(canvas);
  if (provenance === undefined) {
    throw new Error("The renderer requires a canvas created by the source-only canvas factory.");
  }
  if (provenance.sourceHash !== binding.sourceHash) {
    throw new Error("The renderer rejected a source canvas with a mismatched immutable hash.");
  }

  const expectedWidth = binding.originalTexture.width;
  const expectedHeight = binding.originalTexture.height;
  const visualMask = binding.visualMask;
  if (
    provenance.width !== expectedWidth ||
    provenance.height !== expectedHeight ||
    canvas.width !== expectedWidth ||
    canvas.height !== expectedHeight ||
    visualMask.width !== expectedWidth ||
    visualMask.height !== expectedHeight
  ) {
    throw new Error("The renderer rejected source, canvas, or visual-mask dimensions that differ.");
  }
}

function createBrowserCanvas(): HTMLCanvasElement {
  return document.createElement("canvas");
}

function normalizeSourceHash(sourceHash: string): string {
  return sourceHash.startsWith("sha256:") ? sourceHash : `sha256:${sourceHash}`;
}
