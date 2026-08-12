import type { BinaryMask, BinaryValue, IntegrityQualityMetrics } from "./contracts";

export function createBinaryMask(
  width: number,
  height: number,
  data: readonly number[],
): BinaryMask {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new TypeError("Binary mask width and height must be positive integers");
  }

  if (data.length !== width * height) {
    throw new TypeError(`Binary mask data length ${data.length} does not match ${width}x${height}`);
  }

  if (data.some((value) => value !== 0 && value !== 1)) {
    throw new TypeError("Binary mask data may contain only 0 and 1");
  }

  return Object.freeze({
    width,
    height,
    data: Object.freeze([...data] as BinaryValue[]),
  });
}

function validateMask(mask: BinaryMask): void {
  createBinaryMask(mask.width, mask.height, mask.data);
}

function assertMatchingDimensions(reference: BinaryMask, name: string, mask: BinaryMask): void {
  if (reference.width !== mask.width || reference.height !== mask.height) {
    throw new TypeError(
      `${name} dimensions ${mask.width}x${mask.height} do not match ` +
        `${reference.width}x${reference.height}`,
    );
  }
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 1 : numerator / denominator;
}

function collectComponents(mask: BinaryMask, target: BinaryValue): readonly (readonly number[])[] {
  const visited = new Uint8Array(mask.data.length);
  const components: number[][] = [];

  for (let start = 0; start < mask.data.length; start += 1) {
    if (visited[start] === 1 || mask.data[start] !== target) {
      continue;
    }

    const component: number[] = [];
    const pending: number[] = [start];
    visited[start] = 1;

    while (pending.length > 0) {
      const current = pending.pop();
      if (current === undefined) {
        continue;
      }

      component.push(current);
      const x = current % mask.width;
      const y = Math.floor(current / mask.width);
      const neighbors = [
        x > 0 ? current - 1 : -1,
        x + 1 < mask.width ? current + 1 : -1,
        y > 0 ? current - mask.width : -1,
        y + 1 < mask.height ? current + mask.width : -1,
      ];

      for (const neighbor of neighbors) {
        if (neighbor >= 0 && visited[neighbor] === 0 && mask.data[neighbor] === target) {
          visited[neighbor] = 1;
          pending.push(neighbor);
        }
      }
    }

    components.push(component);
  }

  return components;
}

function isBorderPixel(mask: BinaryMask, index: number): boolean {
  const x = index % mask.width;
  const y = Math.floor(index / mask.width);
  return x === 0 || y === 0 || x === mask.width - 1 || y === mask.height - 1;
}

export function computeIntegrityQualityMetrics(
  referenceMask: BinaryMask,
  predictedMask: BinaryMask,
  displayedMask: BinaryMask,
  sourceTraceableMask: BinaryMask,
): IntegrityQualityMetrics {
  validateMask(referenceMask);
  validateMask(predictedMask);
  validateMask(displayedMask);
  validateMask(sourceTraceableMask);
  assertMatchingDimensions(referenceMask, "predictedMask", predictedMask);
  assertMatchingDimensions(referenceMask, "displayedMask", displayedMask);
  assertMatchingDimensions(referenceMask, "sourceTraceableMask", sourceTraceableMask);

  let referenceForeground = 0;
  let intersection = 0;
  let union = 0;
  let displayedPixels = 0;
  let traceableDisplayedPixels = 0;

  for (let index = 0; index < referenceMask.data.length; index += 1) {
    const reference = referenceMask.data[index] === 1;
    const predicted = predictedMask.data[index] === 1;
    const displayed = displayedMask.data[index] === 1;

    if (reference) referenceForeground += 1;
    if (reference && predicted) intersection += 1;
    if (reference || predicted) union += 1;
    if (displayed) displayedPixels += 1;
    if (displayed && sourceTraceableMask.data[index] === 1) traceableDisplayedPixels += 1;
  }

  const holeComponents = collectComponents(referenceMask, 0).filter(
    (component) => !component.some((index) => isBorderPixel(referenceMask, index)),
  );
  const holePixels = holeComponents.flat();
  const preservedHolePixels = holePixels.filter((index) => predictedMask.data[index] === 0).length;

  const foregroundComponents = collectComponents(referenceMask, 1);
  const componentPreservation = foregroundComponents.map((component) => {
    const preservedPixels = component.filter((index) => predictedMask.data[index] === 1).length;
    return ratio(preservedPixels, component.length);
  });

  return {
    foregroundRecall: ratio(intersection, referenceForeground),
    intersectionOverUnion: ratio(intersection, union),
    holePreservation: ratio(preservedHolePixels, holePixels.length),
    disconnectedComponentPreservation: ratio(
      componentPreservation.reduce((sum, value) => sum + value, 0),
      componentPreservation.length,
    ),
    displayedPixelSourceTraceability: ratio(traceableDisplayedPixels, displayedPixels),
  };
}
