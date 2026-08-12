import { createSourceOnlyRenderBinding, type RigArtifact } from "@doodle-life/rig-format";
import {
  assertValidPixels,
  type CanonicalArtwork,
  canonicalizePixels,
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
