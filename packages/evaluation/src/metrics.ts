import {
  FACE_FEATURE_LABELS,
  type BinaryMask,
  type BinaryValue,
  type FaceFeatureLabel,
  type IntegrityQualityMetrics,
  type JointAnnotation,
  type JointPrediction,
  type StructuralPrediction,
  type StructuralQualityMetrics,
  type StructuralReference,
  type TemplateFallbackRate,
} from "./contracts";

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

function uniqueByName<T extends JointAnnotation>(
  label: string,
  values: readonly T[],
): Map<string, T> {
  const byName = new Map<string, T>();
  for (const value of values) {
    if (value.name.length === 0 || !Number.isFinite(value.x) || !Number.isFinite(value.y)) {
      throw new TypeError(`${label} joints require a name and finite coordinates`);
    }
    if (byName.has(value.name)) {
      throw new TypeError(`Duplicate ${label} joint: ${value.name}`);
    }
    byName.set(value.name, value);
  }
  return byName;
}

function uniqueFaceLabels(
  label: string,
  values: readonly FaceFeatureLabel[],
): Set<FaceFeatureLabel> {
  const validLabels = new Set<string>(FACE_FEATURE_LABELS);
  const result = new Set<FaceFeatureLabel>();
  for (const value of values) {
    if (!validLabels.has(value)) {
      throw new TypeError(`Unsupported ${label} face label: ${value}`);
    }
    if (result.has(value)) {
      throw new TypeError(`Duplicate ${label} face label: ${value}`);
    }
    result.add(value);
  }
  return result;
}

export function computeJointPck(
  referenceJoints: readonly JointAnnotation[],
  predictedJoints: readonly JointPrediction[],
  characterHeight: number,
  threshold = 0.1,
): Pick<
  StructuralQualityMetrics,
  "pckThreshold" | "correctJointCount" | "referenceJointCount" | "jointPck"
> {
  if (!Number.isFinite(characterHeight) || characterHeight <= 0) {
    throw new TypeError("Character height must be a positive finite number");
  }
  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new TypeError("PCK threshold must be a non-negative finite number");
  }
  const references = uniqueByName("reference", referenceJoints);
  const predictions = uniqueByName("predicted", predictedJoints);
  const correctJointCount = [...references].filter(([name, reference]) => {
    const prediction = predictions.get(name);
    return (
      prediction !== undefined &&
      Math.hypot(prediction.x - reference.x, prediction.y - reference.y) / characterHeight <=
        threshold
    );
  }).length;
  return {
    pckThreshold: threshold,
    correctJointCount,
    referenceJointCount: references.size,
    jointPck: ratio(correctJointCount, references.size),
  };
}

export function computeFacePrecisionRecall(
  referenceLabels: readonly FaceFeatureLabel[],
  predictedLabels: readonly FaceFeatureLabel[],
): Pick<
  StructuralQualityMetrics,
  | "faceTruePositiveCount"
  | "facePredictionCount"
  | "faceReferenceCount"
  | "facePrecision"
  | "faceRecall"
> {
  const references = uniqueFaceLabels("reference", referenceLabels);
  const predictions = uniqueFaceLabels("predicted", predictedLabels);
  const faceTruePositiveCount = [...predictions].filter((label) => references.has(label)).length;
  return {
    faceTruePositiveCount,
    facePredictionCount: predictions.size,
    faceReferenceCount: references.size,
    facePrecision: ratio(faceTruePositiveCount, predictions.size),
    faceRecall: ratio(faceTruePositiveCount, references.size),
  };
}

export function computeStructuralQualityMetrics(
  reference: StructuralReference,
  prediction: StructuralPrediction,
  pckThreshold = 0.1,
): StructuralQualityMetrics {
  return {
    ...computeJointPck(
      reference.joints,
      prediction.joints,
      reference.characterBounds.height,
      pckThreshold,
    ),
    ...computeFacePrecisionRecall(reference.faceLabels, prediction.faceLabels),
  };
}

export function computeTemplateFallbackRates(
  predictions: readonly StructuralPrediction[],
): readonly TemplateFallbackRate[] {
  const counts = new Map<string, { fallbackCount: number; predictionCount: number }>();
  for (const prediction of predictions) {
    for (const joint of uniqueByName("predicted", prediction.joints).values()) {
      const count = counts.get(joint.name) ?? { fallbackCount: 0, predictionCount: 0 };
      count.predictionCount += 1;
      if (joint.source === "template-fallback") {
        count.fallbackCount += 1;
      }
      counts.set(joint.name, count);
    }
  }
  return [...counts]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([jointName, count]) => ({
      jointName,
      ...count,
      templateFallbackRate: ratio(count.fallbackCount, count.predictionCount),
    }));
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
