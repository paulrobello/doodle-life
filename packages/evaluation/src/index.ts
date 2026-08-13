import {
  type AggregateMetrics,
  type DeviceProfile,
  EVALUATION_REPORT_VERSION,
  type EvaluatedSample,
  type EvaluationReport,
  FIXTURE_CATEGORIES,
  type FixtureCategory,
  type IntegrityQualityMetrics,
  type RuntimeMeasurementInput,
  type CorpusSplit,
  type RealCorpusReport,
  type RealCorpusRun,
  type RealCorpusSample,
  type StructuralAggregateMetrics,
  type SyntheticEvaluationRun,
} from "./contracts";
import {
  computeIntegrityQualityMetrics,
  computeStructuralQualityMetrics,
  computeTemplateFallbackRates,
} from "./metrics";

export * from "./contracts";
export * from "./fixtures";
export * from "./metrics";

const SYNTHETIC_DISCLAIMER =
  "Synthetic hand-authored fixtures and placeholder runtime inputs only; this report is not real model or device performance.";
const REAL_CORPUS_DISCLAIMER =
  "Licensed real artwork with manual reference annotations evaluated by the deterministic local heuristic; this small corpus is not a release performance claim.";

function round(value: number): number {
  return Number(value.toFixed(6));
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 1 : numerator / denominator;
}

function validatePerformanceInput(
  performance: RuntimeMeasurementInput,
  expectedKind: DeviceProfile["performanceInputKind"],
): void {
  if (performance.kind !== expectedKind) {
    throw new TypeError(
      `Performance input kind ${performance.kind} does not match device profile ${expectedKind}`,
    );
  }
  if (!Number.isFinite(performance.latencyMs) || performance.latencyMs < 0) {
    throw new TypeError("Latency must be a non-negative finite number");
  }
  if (!Number.isFinite(performance.peakMemoryMiB) || performance.peakMemoryMiB < 0) {
    throw new TypeError("Peak memory must be a non-negative finite number");
  }
}

function aggregate(samples: readonly EvaluatedSample[]): AggregateMetrics {
  if (samples.length === 0) {
    throw new TypeError("Cannot aggregate an empty evaluation sample set");
  }

  const metric = (select: (metrics: IntegrityQualityMetrics) => number): number =>
    round(mean(samples.map((sample) => select(sample.metrics))));

  return {
    sampleCount: samples.length,
    foregroundRecall: metric((metrics) => metrics.foregroundRecall),
    intersectionOverUnion: metric((metrics) => metrics.intersectionOverUnion),
    holePreservation: metric((metrics) => metrics.holePreservation),
    disconnectedComponentPreservation: metric(
      (metrics) => metrics.disconnectedComponentPreservation,
    ),
    displayedPixelSourceTraceability: metric((metrics) => metrics.displayedPixelSourceTraceability),
    noCorrectionAcceptanceRate: round(
      mean(samples.map((sample) => (sample.acceptedWithoutCorrection ? 1 : 0))),
    ),
    meanLatencyMs: round(mean(samples.map((sample) => sample.performance.latencyMs))),
    maxPeakMemoryMiB: round(Math.max(...samples.map((sample) => sample.performance.peakMemoryMiB))),
  };
}

function uniqueById<T extends { readonly id: string }>(
  name: string,
  values: readonly T[],
): Map<string, T> {
  const entries = new Map<string, T>();
  for (const value of values) {
    if (entries.has(value.id)) {
      throw new TypeError(`Duplicate ${name} id: ${value.id}`);
    }
    entries.set(value.id, value);
  }
  return entries;
}

export function buildEvaluationReport(run: SyntheticEvaluationRun): EvaluationReport {
  if (run.observations.length === 0) {
    throw new TypeError("An evaluation run must contain at least one observation");
  }

  const fixtures = uniqueById("fixture", run.fixtures);
  const deviceProfiles = uniqueById("device profile", run.deviceProfiles);
  const seenObservations = new Set<string>();

  const samples = run.observations
    .map((observation): EvaluatedSample => {
      const fixture = fixtures.get(observation.fixtureId);
      if (fixture === undefined) {
        throw new TypeError(`Unknown fixture id: ${observation.fixtureId}`);
      }
      const deviceProfile = deviceProfiles.get(observation.deviceProfileId);
      if (deviceProfile === undefined) {
        throw new TypeError(`Unknown device profile id: ${observation.deviceProfileId}`);
      }

      const observationId = `${fixture.id}\u0000${deviceProfile.id}`;
      if (seenObservations.has(observationId)) {
        throw new TypeError(
          `Duplicate observation for fixture ${fixture.id} and device ${deviceProfile.id}`,
        );
      }
      seenObservations.add(observationId);
      validatePerformanceInput(observation.performance, deviceProfile.performanceInputKind);

      return {
        fixtureId: fixture.id,
        fixtureLabel: fixture.label,
        category: fixture.category,
        deviceProfileId: deviceProfile.id,
        acceptedWithoutCorrection: observation.acceptedWithoutCorrection,
        metrics: computeIntegrityQualityMetrics(
          fixture.referenceMask,
          observation.predictedMask,
          observation.displayedMask,
          observation.sourceTraceableMask,
        ),
        performance: observation.performance,
      };
    })
    .sort(
      (left, right) =>
        left.fixtureId.localeCompare(right.fixtureId) ||
        left.deviceProfileId.localeCompare(right.deviceProfileId),
    );

  const byCategory = FIXTURE_CATEGORIES.flatMap((category: FixtureCategory) => {
    const categorySamples = samples.filter((sample) => sample.category === category);
    return categorySamples.length === 0 ? [] : [{ category, metrics: aggregate(categorySamples) }];
  });

  const byDeviceProfile = [...deviceProfiles.values()]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((deviceProfile) => ({
      deviceProfile,
      metrics: aggregate(samples.filter((sample) => sample.deviceProfileId === deviceProfile.id)),
    }));

  return {
    reportVersion: EVALUATION_REPORT_VERSION,
    reportKind: "synthetic-baseline",
    label: run.label,
    provenance: run.provenance,
    modelPerformanceClaim: run.modelPerformanceClaim,
    disclaimer: SYNTHETIC_DISCLAIMER,
    fixtureCount: fixtures.size,
    deviceProfileCount: deviceProfiles.size,
    metrics: aggregate(samples),
    byCategory,
    byDeviceProfile,
    samples,
  };
}

export function serializeEvaluationReport(report: EvaluationReport): string {
  return JSON.stringify(report, null, 2);
}

export function validateCreatorGroupedSplits(run: RealCorpusRun): void {
  const splitByCreator = new Map<string, CorpusSplit>();
  for (const artifact of run.artifacts) {
    const existing = splitByCreator.get(artifact.creatorGroupId);
    if (existing !== undefined && existing !== artifact.split) {
      throw new TypeError(
        `Creator group ${artifact.creatorGroupId} spans ${existing} and ${artifact.split} splits`,
      );
    }
    splitByCreator.set(artifact.creatorGroupId, artifact.split);
  }
}

function aggregateStructural(samples: readonly RealCorpusSample[]): StructuralAggregateMetrics {
  if (samples.length === 0) {
    throw new TypeError("Cannot aggregate an empty structural evaluation sample set");
  }
  const pckThreshold = samples[0]?.metrics.pckThreshold;
  if (
    pckThreshold === undefined ||
    samples.some((sample) => sample.metrics.pckThreshold !== pckThreshold)
  ) {
    throw new TypeError("Structural evaluation samples must use one PCK threshold");
  }
  const sumMetric = (select: (sample: RealCorpusSample) => number): number =>
    samples.reduce((sum, sample) => sum + select(sample), 0);
  const correctJointCount = sumMetric((sample) => sample.metrics.correctJointCount);
  const referenceJointCount = sumMetric((sample) => sample.metrics.referenceJointCount);
  const faceTruePositiveCount = sumMetric((sample) => sample.metrics.faceTruePositiveCount);
  const facePredictionCount = sumMetric((sample) => sample.metrics.facePredictionCount);
  const faceReferenceCount = sumMetric((sample) => sample.metrics.faceReferenceCount);
  return {
    sampleCount: samples.length,
    pckThreshold,
    correctJointCount,
    referenceJointCount,
    jointPck: round(ratio(correctJointCount, referenceJointCount)),
    faceTruePositiveCount,
    facePredictionCount,
    faceReferenceCount,
    facePrecision: round(ratio(faceTruePositiveCount, facePredictionCount)),
    faceRecall: round(ratio(faceTruePositiveCount, faceReferenceCount)),
    templateFallbackRates: computeTemplateFallbackRates(
      samples.map((sample) => sample.prediction),
    ).map((rate) => ({ ...rate, templateFallbackRate: round(rate.templateFallbackRate) })),
  };
}

export function buildRealCorpusReport(run: RealCorpusRun): RealCorpusReport {
  if (run.observations.length === 0) {
    throw new TypeError("A real corpus run must contain at least one observation");
  }
  validateCreatorGroupedSplits(run);
  const artifacts = uniqueById("artifact", run.artifacts);
  const samples = run.observations
    .map((observation): RealCorpusSample => {
      const artifact = artifacts.get(observation.artifactId);
      if (artifact === undefined) {
        throw new TypeError(`Unknown artifact id: ${observation.artifactId}`);
      }
      return {
        artifactId: artifact.id,
        artifactLabel: artifact.label,
        creatorGroupId: artifact.creatorGroupId,
        split: artifact.split,
        metrics: computeStructuralQualityMetrics(
          artifact.reference,
          observation.prediction,
          run.pckThreshold,
        ),
        prediction: observation.prediction,
      };
    })
    .sort((left, right) => left.artifactId.localeCompare(right.artifactId));
  const sampledArtifactIds = new Set(samples.map((sample) => sample.artifactId));
  if (sampledArtifactIds.size !== samples.length) {
    throw new TypeError("A real corpus run may contain only one observation per artifact");
  }
  for (const artifactId of artifacts.keys()) {
    if (!sampledArtifactIds.has(artifactId)) {
      throw new TypeError(`Missing observation for artifact id: ${artifactId}`);
    }
  }
  const splits = ["calibration", "held-out"] as const;
  for (const split of splits) {
    if (!samples.some((sample) => sample.split === split)) {
      throw new TypeError(`A real corpus run must contain a ${split} observation`);
    }
  }
  return {
    reportVersion: EVALUATION_REPORT_VERSION,
    reportKind: "real-corpus",
    label: run.label,
    candidateLabel: run.candidateLabel,
    provenance: "licensed-real-artwork",
    modelPerformanceClaim: false,
    disclaimer: REAL_CORPUS_DISCLAIMER,
    artifactCount: artifacts.size,
    creatorGroupCount: new Set(run.artifacts.map((artifact) => artifact.creatorGroupId)).size,
    metrics: aggregateStructural(samples),
    bySplit: splits.map((split) => ({
      split,
      metrics: aggregateStructural(samples.filter((sample) => sample.split === split)),
    })),
    samples,
  };
}

export function serializeRealCorpusReport(report: RealCorpusReport): string {
  return JSON.stringify(report, null, 2);
}
