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
  type SyntheticEvaluationRun,
} from "./contracts";
import { computeIntegrityQualityMetrics } from "./metrics";

export * from "./contracts";
export * from "./fixtures";
export * from "./metrics";

const SYNTHETIC_DISCLAIMER =
  "Synthetic hand-authored fixtures and placeholder runtime inputs only; this report is not real model or device performance.";

function round(value: number): number {
  return Number(value.toFixed(6));
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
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
