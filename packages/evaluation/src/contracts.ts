export const EVALUATION_REPORT_VERSION = "1.0.0" as const;

export const FIXTURE_CATEGORIES = [
  "thin-limbs",
  "hollow-figures",
  "intentional-holes",
  "disconnected-marks",
  "limb-overlap",
] as const;

export type FixtureCategory = (typeof FIXTURE_CATEGORIES)[number];
export type BinaryValue = 0 | 1;
export type DeviceClass = "desktop" | "phone" | "tablet";
export type ExecutionBackend = "cpu" | "wasm" | "webgpu";
export type PerformanceInputKind = "measured" | "synthetic-placeholder";

export interface BinaryMask {
  readonly width: number;
  readonly height: number;
  readonly data: readonly BinaryValue[];
}

export interface EvaluationFixture {
  readonly id: string;
  readonly label: string;
  readonly category: FixtureCategory;
  readonly provenance: {
    readonly kind: "synthetic-hand-authored";
    readonly description: string;
    readonly modelOutput: false;
  };
  readonly referenceMask: BinaryMask;
}

export interface DeviceProfile {
  readonly id: string;
  readonly label: string;
  readonly deviceClass: DeviceClass;
  readonly executionBackend: ExecutionBackend;
  readonly performanceInputKind: PerformanceInputKind;
}

export interface RuntimeMeasurementInput {
  readonly kind: PerformanceInputKind;
  readonly latencyMs: number;
  readonly peakMemoryMiB: number;
}

export interface EvaluationObservation {
  readonly fixtureId: string;
  readonly deviceProfileId: string;
  readonly candidateKind: "synthetic-hand-authored";
  readonly predictedMask: BinaryMask;
  readonly displayedMask: BinaryMask;
  readonly sourceTraceableMask: BinaryMask;
  readonly acceptedWithoutCorrection: boolean;
  readonly performance: RuntimeMeasurementInput;
}

export interface IntegrityQualityMetrics {
  readonly foregroundRecall: number;
  readonly intersectionOverUnion: number;
  readonly holePreservation: number;
  readonly disconnectedComponentPreservation: number;
  readonly displayedPixelSourceTraceability: number;
}

export interface EvaluatedSample {
  readonly fixtureId: string;
  readonly fixtureLabel: string;
  readonly category: FixtureCategory;
  readonly deviceProfileId: string;
  readonly acceptedWithoutCorrection: boolean;
  readonly metrics: IntegrityQualityMetrics;
  readonly performance: RuntimeMeasurementInput;
}

export interface AggregateMetrics extends IntegrityQualityMetrics {
  readonly sampleCount: number;
  readonly noCorrectionAcceptanceRate: number;
  readonly meanLatencyMs: number;
  readonly maxPeakMemoryMiB: number;
}

export interface CategoryAggregate {
  readonly category: FixtureCategory;
  readonly metrics: AggregateMetrics;
}

export interface DeviceProfileAggregate {
  readonly deviceProfile: DeviceProfile;
  readonly metrics: AggregateMetrics;
}

export interface SyntheticEvaluationRun {
  readonly label: string;
  readonly provenance: "synthetic-hand-authored";
  readonly modelPerformanceClaim: false;
  readonly fixtures: readonly EvaluationFixture[];
  readonly deviceProfiles: readonly DeviceProfile[];
  readonly observations: readonly EvaluationObservation[];
}

export interface EvaluationReport {
  readonly reportVersion: typeof EVALUATION_REPORT_VERSION;
  readonly reportKind: "synthetic-baseline";
  readonly label: string;
  readonly provenance: "synthetic-hand-authored";
  readonly modelPerformanceClaim: false;
  readonly disclaimer: string;
  readonly fixtureCount: number;
  readonly deviceProfileCount: number;
  readonly metrics: AggregateMetrics;
  readonly byCategory: readonly CategoryAggregate[];
  readonly byDeviceProfile: readonly DeviceProfileAggregate[];
  readonly samples: readonly EvaluatedSample[];
}
