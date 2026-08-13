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
export type CorpusSplit = "calibration" | "held-out";
export type JointPredictionSource = "measured" | "template-fallback";

export const FACE_FEATURE_LABELS = ["left-eye", "right-eye", "mouth"] as const;
export type FaceFeatureLabel = (typeof FACE_FEATURE_LABELS)[number];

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

export interface JointAnnotation {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

export interface JointPrediction extends JointAnnotation {
  readonly source: JointPredictionSource;
}

export interface StructuralReference {
  readonly characterBounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly joints: readonly JointAnnotation[];
  readonly faceLabels: readonly FaceFeatureLabel[];
}

export interface StructuralPrediction {
  readonly joints: readonly JointPrediction[];
  readonly faceLabels: readonly FaceFeatureLabel[];
}

export interface StructuralQualityMetrics {
  readonly pckThreshold: number;
  readonly correctJointCount: number;
  readonly referenceJointCount: number;
  readonly jointPck: number;
  readonly faceTruePositiveCount: number;
  readonly facePredictionCount: number;
  readonly faceReferenceCount: number;
  readonly facePrecision: number;
  readonly faceRecall: number;
}

export interface TemplateFallbackRate {
  readonly jointName: string;
  readonly fallbackCount: number;
  readonly predictionCount: number;
  readonly templateFallbackRate: number;
}

export interface RealDoodleArtifact {
  readonly id: string;
  readonly label: string;
  readonly category: FixtureCategory;
  readonly creatorGroupId: string;
  readonly split: CorpusSplit;
  readonly image: {
    readonly relativePath: string;
    readonly mediaType: "image/jpeg" | "image/png";
    readonly width: number;
    readonly height: number;
    readonly sha256: string;
  };
  readonly provenance: {
    readonly kind: "licensed-real-artwork";
    readonly sourcePageUrl: string;
    readonly downloadUrl: string;
    readonly author: string;
    readonly licenseName: string;
    readonly licenseUrl: string;
    readonly originalFileSha1: string;
    readonly artifactTreatment: "original-file" | "commons-thumbnail";
  };
  readonly annotation: {
    readonly method: "manual-visual-inspection";
    readonly annotatedAt: string;
  };
  readonly reference: StructuralReference;
}

export interface RealCorpusManifest {
  readonly corpusVersion: "1.0.0";
  readonly artifacts: readonly RealDoodleArtifact[];
}

export interface RealCorpusObservation {
  readonly artifactId: string;
  readonly prediction: StructuralPrediction;
}

export interface RealCorpusRun {
  readonly label: string;
  readonly candidateLabel: string;
  readonly pckThreshold: number;
  readonly artifacts: readonly RealDoodleArtifact[];
  readonly observations: readonly RealCorpusObservation[];
}

export interface StructuralAggregateMetrics extends StructuralQualityMetrics {
  readonly sampleCount: number;
  readonly templateFallbackRates: readonly TemplateFallbackRate[];
}

export interface RealCorpusSample {
  readonly artifactId: string;
  readonly artifactLabel: string;
  readonly creatorGroupId: string;
  readonly split: CorpusSplit;
  readonly metrics: StructuralQualityMetrics;
  readonly prediction: StructuralPrediction;
}

export interface RealCorpusReport {
  readonly reportVersion: typeof EVALUATION_REPORT_VERSION;
  readonly reportKind: "real-corpus";
  readonly label: string;
  readonly candidateLabel: string;
  readonly provenance: "licensed-real-artwork";
  readonly modelPerformanceClaim: false;
  readonly disclaimer: string;
  readonly artifactCount: number;
  readonly creatorGroupCount: number;
  readonly metrics: StructuralAggregateMetrics;
  readonly bySplit: readonly {
    readonly split: CorpusSplit;
    readonly metrics: StructuralAggregateMetrics;
  }[];
  readonly samples: readonly RealCorpusSample[];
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
