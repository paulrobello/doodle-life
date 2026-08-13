import { assertValidPixels, canonicalizePixels, type RgbaPixels } from "./core";

export interface ArtworkBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type LocalAnalysisMode = "source-alpha" | "border-background";

export interface LocalArtworkAnalysis {
  readonly mode: LocalAnalysisMode;
  readonly bounds: ArtworkBounds | null;
  readonly visualMask: Uint8ClampedArray;
  readonly supportMask: Uint8ClampedArray;
  readonly foregroundPixelCount: number;
  readonly estimatedBackground: readonly [number, number, number] | null;
}

export interface LocalAnalysisOptions {
  readonly alphaThreshold?: number;
  readonly backgroundDistanceThreshold?: number;
  readonly supportRadius?: number;
}

export interface CharacterMaskGeometry {
  readonly bounds: ArtworkBounds | null;
  readonly foregroundPixelCount: number;
}

interface MaskComponent {
  readonly area: number;
  readonly bounds: ArtworkBounds;
}

export const DEFAULT_ALPHA_THRESHOLD = 48;
const DEFAULT_BACKGROUND_DISTANCE_THRESHOLD = 26;
const DEFAULT_SUPPORT_RADIUS = 1;
// Preserve meaningful disconnected character marks without letting distant page
// content redefine the character: at least 2% of the primary component's area
// and within 10% of its larger bound.
const CHARACTER_SUPPORT_MINIMUM_AREA_FRACTION = 0.02;
const CHARACTER_SUPPORT_PROXIMITY_RADIUS_FRACTION = 0.1;

/**
 * Provides an immediate deterministic baseline while learned perception loads.
 * It returns masks and geometry only and never creates or modifies RGB pixels.
 */
export function analyzeArtworkLocally(
  pixels: RgbaPixels,
  options: LocalAnalysisOptions = {},
): LocalArtworkAnalysis {
  assertValidPixels(pixels);
  const canonical = canonicalizePixels(pixels);
  const alphaThreshold = normalizeByteThreshold(
    options.alphaThreshold ?? DEFAULT_ALPHA_THRESHOLD,
    "alphaThreshold",
  );
  const backgroundDistanceThreshold = normalizeDistanceThreshold(
    options.backgroundDistanceThreshold ?? DEFAULT_BACKGROUND_DISTANCE_THRESHOLD,
  );
  const supportRadius = normalizeSupportRadius(options.supportRadius ?? DEFAULT_SUPPORT_RADIUS);

  const hasTransparency = hasAnyTransparency(canonical.data);
  let estimatedBackground: readonly [number, number, number] | null = null;
  let visualMask: Uint8ClampedArray;
  if (hasTransparency) {
    visualMask = visualMaskFromAlpha(canonical, alphaThreshold);
  } else {
    estimatedBackground = estimateBorderBackground(canonical);
    visualMask = visualMaskFromBackground(
      canonical,
      estimatedBackground,
      backgroundDistanceThreshold,
    );
  }
  const characterGeometry = measureCharacterMask(visualMask, canonical.width, canonical.height);
  const supportMask = dilateMask(visualMask, canonical.width, canonical.height, supportRadius);

  return {
    mode: hasTransparency ? "source-alpha" : "border-background",
    bounds: characterGeometry.bounds,
    visualMask,
    supportMask,
    foregroundPixelCount: characterGeometry.foregroundPixelCount,
    estimatedBackground,
  };
}

/**
 * Measures the selected character from eight-connected foreground components
 * without changing the full visible mask used by rendering and Cutout.
 */
export function measureCharacterMask(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
): CharacterMaskGeometry {
  assertMaskDimensions(mask, width, height);
  const components = collectMaskComponents(mask, width, height);
  const primary = components.reduce<MaskComponent | undefined>(
    (largest, component) =>
      largest === undefined || component.area > largest.area ? component : largest,
    undefined,
  );
  if (primary === undefined) {
    return { bounds: null, foregroundPixelCount: 0 };
  }

  const minimumSupportArea = primary.area * CHARACTER_SUPPORT_MINIMUM_AREA_FRACTION;
  const proximityRadius =
    Math.max(primary.bounds.width, primary.bounds.height) *
    CHARACTER_SUPPORT_PROXIMITY_RADIUS_FRACTION;
  const selected = components.filter(
    (component) =>
      component === primary ||
      (component.area >= minimumSupportArea &&
        distanceBetweenBounds(component.bounds, primary.bounds) <= proximityRadius),
  );

  return {
    bounds: unionBounds(selected.map((component) => component.bounds)),
    foregroundPixelCount: selected.reduce((sum, component) => sum + component.area, 0),
  };
}

export function maskBounds(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
): ArtworkBounds | null {
  assertMaskDimensions(mask, width, height);

  let minimumX = width;
  let minimumY = height;
  let maximumX = -1;
  let maximumY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] === 0) {
        continue;
      }

      minimumX = Math.min(minimumX, x);
      minimumY = Math.min(minimumY, y);
      maximumX = Math.max(maximumX, x);
      maximumY = Math.max(maximumY, y);
    }
  }

  if (maximumX < 0) {
    return null;
  }

  return {
    x: minimumX,
    y: minimumY,
    width: maximumX - minimumX + 1,
    height: maximumY - minimumY + 1,
  };
}

export function dilateMask(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
  radius = DEFAULT_SUPPORT_RADIUS,
): Uint8ClampedArray {
  assertMaskDimensions(mask, width, height);
  const normalizedRadius = normalizeSupportRadius(radius);
  const result = new Uint8ClampedArray(mask.length);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] === 0) {
        continue;
      }

      const minimumY = Math.max(0, y - normalizedRadius);
      const maximumY = Math.min(height - 1, y + normalizedRadius);
      const minimumX = Math.max(0, x - normalizedRadius);
      const maximumX = Math.min(width - 1, x + normalizedRadius);
      for (let targetY = minimumY; targetY <= maximumY; targetY += 1) {
        for (let targetX = minimumX; targetX <= maximumX; targetX += 1) {
          result[targetY * width + targetX] = 255;
        }
      }
    }
  }

  return result;
}

function hasAnyTransparency(data: Uint8ClampedArray): boolean {
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] < 255) {
      return true;
    }
  }

  return false;
}

function visualMaskFromAlpha(pixels: RgbaPixels, alphaThreshold: number): Uint8ClampedArray {
  const visualMask = new Uint8ClampedArray(pixels.width * pixels.height);
  for (
    let sourceIndex = 3, maskIndex = 0;
    sourceIndex < pixels.data.length;
    sourceIndex += 4, maskIndex += 1
  ) {
    const alpha = pixels.data[sourceIndex];
    visualMask[maskIndex] = alpha >= alphaThreshold ? 255 : 0;
  }
  return visualMask;
}

function visualMaskFromBackground(
  pixels: RgbaPixels,
  background: readonly [number, number, number],
  threshold: number,
): Uint8ClampedArray {
  const visualMask = new Uint8ClampedArray(pixels.width * pixels.height);
  const thresholdSquared = threshold * threshold;
  for (
    let sourceIndex = 0, maskIndex = 0;
    sourceIndex < pixels.data.length;
    sourceIndex += 4, maskIndex += 1
  ) {
    const redDistance = pixels.data[sourceIndex] - background[0];
    const greenDistance = pixels.data[sourceIndex + 1] - background[1];
    const blueDistance = pixels.data[sourceIndex + 2] - background[2];
    const distanceSquared =
      redDistance * redDistance + greenDistance * greenDistance + blueDistance * blueDistance;
    visualMask[maskIndex] = distanceSquared >= thresholdSquared ? 255 : 0;
  }
  return visualMask;
}

function estimateBorderBackground(pixels: RgbaPixels): readonly [number, number, number] {
  const red: number[] = [];
  const green: number[] = [];
  const blue: number[] = [];

  const addPixel = (x: number, y: number): void => {
    const index = (y * pixels.width + x) * 4;
    red.push(pixels.data[index]);
    green.push(pixels.data[index + 1]);
    blue.push(pixels.data[index + 2]);
  };

  for (let x = 0; x < pixels.width; x += 1) {
    addPixel(x, 0);
    if (pixels.height > 1) {
      addPixel(x, pixels.height - 1);
    }
  }
  for (let y = 1; y < pixels.height - 1; y += 1) {
    addPixel(0, y);
    if (pixels.width > 1) {
      addPixel(pixels.width - 1, y);
    }
  }

  return [median(red), median(green), median(blue)];
}

function median(values: number[]): number {
  values.sort((left, right) => left - right);
  return values[Math.floor(values.length / 2)];
}

function collectMaskComponents(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
): readonly MaskComponent[] {
  const visited = new Uint8Array(mask.length);
  const components: MaskComponent[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (visited[start] === 1 || mask[start] === 0) {
      continue;
    }

    const pending = [start];
    visited[start] = 1;
    let area = 0;
    let minimumX = width;
    let minimumY = height;
    let maximumX = -1;
    let maximumY = -1;
    for (let cursor = 0; cursor < pending.length; cursor += 1) {
      const current = pending[cursor];
      if (current === undefined) {
        continue;
      }
      area += 1;
      const x = current % width;
      const y = Math.floor(current / width);
      minimumX = Math.min(minimumX, x);
      minimumY = Math.min(minimumY, y);
      maximumX = Math.max(maximumX, x);
      maximumY = Math.max(maximumY, y);

      for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
        for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
          if (offsetX === 0 && offsetY === 0) {
            continue;
          }
          const neighborX = x + offsetX;
          const neighborY = y + offsetY;
          if (neighborX < 0 || neighborX >= width || neighborY < 0 || neighborY >= height) {
            continue;
          }
          const neighbor = neighborY * width + neighborX;
          if (visited[neighbor] === 0 && mask[neighbor] !== 0) {
            visited[neighbor] = 1;
            pending.push(neighbor);
          }
        }
      }
    }

    components.push({
      area,
      bounds: {
        x: minimumX,
        y: minimumY,
        width: maximumX - minimumX + 1,
        height: maximumY - minimumY + 1,
      },
    });
  }
  return components;
}

function distanceBetweenBounds(left: ArtworkBounds, right: ArtworkBounds): number {
  const horizontalGap = Math.max(
    0,
    left.x - (right.x + right.width),
    right.x - (left.x + left.width),
  );
  const verticalGap = Math.max(
    0,
    left.y - (right.y + right.height),
    right.y - (left.y + left.height),
  );
  return Math.hypot(horizontalGap, verticalGap);
}

function unionBounds(bounds: readonly ArtworkBounds[]): ArtworkBounds | null {
  if (bounds.length === 0) {
    return null;
  }
  const minimumX = Math.min(...bounds.map((value) => value.x));
  const minimumY = Math.min(...bounds.map((value) => value.y));
  const maximumX = Math.max(...bounds.map((value) => value.x + value.width - 1));
  const maximumY = Math.max(...bounds.map((value) => value.y + value.height - 1));
  return {
    x: minimumX,
    y: minimumY,
    width: maximumX - minimumX + 1,
    height: maximumY - minimumY + 1,
  };
}

function assertMaskDimensions(mask: Uint8ClampedArray, width: number, height: number): void {
  if (mask.length !== width * height) {
    throw new RangeError("Mask dimensions do not match its byte length.");
  }
}

function normalizeByteThreshold(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(`${name} must be an integer from 0 through 255.`);
  }
  return value;
}

function normalizeDistanceThreshold(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > Math.sqrt(3 * 255 ** 2)) {
    throw new RangeError("backgroundDistanceThreshold is outside RGB range.");
  }
  return value;
}

function normalizeSupportRadius(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 8) {
    throw new RangeError("supportRadius must be an integer from 0 through 8.");
  }
  return value;
}
