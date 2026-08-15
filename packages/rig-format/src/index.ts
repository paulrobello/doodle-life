export const RIG_FORMAT_VERSION = "1.0.0" as const;
export const MOTION_FORMAT_VERSION = "1.0.0" as const;
export const JOINT_MOTION_FORMAT_VERSION = "2.0.0" as const;
export const SOURCE_ONLY_RENDER_FORMULA = "originalTexture × visualMask" as const;

export type SourceHash = `sha256:${string}`;
export type RasterMimeType = "image/jpeg" | "image/png" | "image/webp";
export type ArtifactRole = "original-texture" | "support-mask" | "visual-mask";
export type JointVisibility = "absent" | "inferred" | "occluded" | "visible";
export type RigProvenanceKind =
  | "automatic-analysis"
  | "guardian-corrected"
  | "hand-authored-fixture";
export type MotionProvenanceKind = "curated-motion" | "hand-authored-fixture";

export interface ArtifactReference {
  readonly id: string;
  readonly role: ArtifactRole;
  readonly uri: string;
  readonly contentHash: SourceHash;
  readonly mimeType: RasterMimeType;
  readonly width: number;
  readonly height: number;
  readonly immutable: true;
}

export interface RigProvenance {
  readonly kind: RigProvenanceKind;
  readonly description: string;
}

export interface BodyGroupMembership {
  readonly bodyGroup: string;
  readonly weight: number;
}

export interface MeshContract {
  readonly coordinateSpace: "source-pixels";
  readonly restPositions: readonly number[];
  readonly textureUVs: readonly number[];
  readonly triangleIndices: readonly number[];
  readonly bodyGroupPerTriangle: readonly string[];
  readonly bodyGroupMembershipsPerVertex?: readonly (readonly BodyGroupMembership[])[];
}

export interface SkeletonContract {
  readonly jointNames: readonly string[];
  readonly parentIndices: readonly number[];
  readonly restPositions: readonly number[];
  readonly confidence: readonly number[];
  readonly visibility: readonly JointVisibility[];
  readonly enabledFlags: readonly boolean[];
}

export interface FaceControlRegion {
  readonly name: "left-eye" | "mouth" | "right-eye";
  readonly vertexIndices: readonly number[];
  readonly sourcePixelIndices?: readonly number[];
}

export interface ModelVersions {
  readonly detectorVersion: string | null;
  readonly segmentationVersion: string | null;
  readonly poseVersion: string | null;
}

export type SourceDrawingTool = "box" | "brush" | "circle" | "eraser" | "fill" | "line";

export interface SourceDrawingPoint {
  readonly x: number;
  readonly y: number;
  readonly pressure: number;
}

export interface SourceDrawingStroke {
  readonly id: number;
  readonly order: number;
  readonly tool: SourceDrawingTool;
  readonly color: string;
  readonly size: number;
  readonly points: readonly SourceDrawingPoint[];
}

export interface SourceDrawingMetadata {
  readonly width: number;
  readonly height: number;
  readonly strokes: readonly SourceDrawingStroke[];
  readonly armStrokeOrder?: Readonly<Record<"left-arm" | "right-arm", number>>;
}

export interface RigArtifact {
  readonly rigFormatVersion: typeof RIG_FORMAT_VERSION;
  readonly sourceHash: SourceHash;
  readonly provenance: RigProvenance;
  readonly artifacts: {
    readonly originalTexture: ArtifactReference & { readonly role: "original-texture" };
    readonly visualMask: ArtifactReference & { readonly role: "visual-mask" };
    readonly supportMask: ArtifactReference & { readonly role: "support-mask" };
  };
  readonly mesh: MeshContract;
  readonly skeleton: SkeletonContract;
  readonly faceControlRegions?: readonly FaceControlRegion[];
  readonly sourceDrawing?: SourceDrawingMetadata;
  readonly models: ModelVersions;
}

export interface MotionProjection {
  readonly kind: "orthographic-2d";
  readonly coordinateSpace: "source-pixels";
}

export interface JointMotionProjection {
  readonly kind: "orthographic-2d";
  readonly coordinateSpace: "character-normalized";
}

export interface MotionFrame {
  readonly timeMs: number;
  readonly vertexPositions: readonly number[];
  readonly rootTranslation: readonly [number, number];
}

export interface FootContact {
  readonly jointName: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface BodyGroupDepth {
  readonly bodyGroup: string;
  readonly depth: number;
}

export interface MotionClip {
  readonly motionFormatVersion: typeof MOTION_FORMAT_VERSION;
  readonly id: string;
  readonly name: string;
  readonly provenance: {
    readonly kind: MotionProvenanceKind;
    readonly description: string;
  };
  readonly rigSourceHash: SourceHash;
  readonly vertexCount: number;
  readonly durationMs: number;
  readonly loop: boolean;
  readonly projection: MotionProjection;
  readonly frames: readonly MotionFrame[];
  readonly footContacts: readonly FootContact[];
  readonly bodyGroupDepth: readonly BodyGroupDepth[];
}

export interface JointMotionFrame {
  readonly timeMs: number;
  readonly localRotations: readonly number[];
  readonly rootTranslation: readonly [number, number];
}

export interface JointMotionClip {
  readonly motionFormatVersion: typeof JOINT_MOTION_FORMAT_VERSION;
  readonly id: string;
  readonly name: string;
  readonly provenance: {
    readonly kind: MotionProvenanceKind;
    readonly description: string;
  };
  readonly jointNames: readonly string[];
  readonly durationMs: number;
  readonly loop: boolean;
  readonly projection: JointMotionProjection;
  readonly frames: readonly JointMotionFrame[];
  readonly footContacts: readonly FootContact[];
  readonly bodyGroupDepth: readonly BodyGroupDepth[];
}

export type VersionedMotionClip = MotionClip | JointMotionClip;

export interface MotionSample<Positions extends ArrayLike<number> = readonly number[]> {
  readonly sourceTimeMs: number;
  readonly vertexPositions: Positions;
  readonly rootTranslation: readonly [number, number];
  readonly activeFootJoints: readonly string[];
  readonly projection: MotionProjection;
  readonly bodyGroupDepth: readonly BodyGroupDepth[];
}

export interface JointMotionSample<Rotations extends ArrayLike<number> = readonly number[]> {
  readonly sourceTimeMs: number;
  readonly localRotations: Rotations;
  readonly rootTranslation: ArrayLike<number>;
  readonly activeFootJoints: readonly string[];
  readonly projection: JointMotionProjection;
  readonly bodyGroupDepth: readonly BodyGroupDepth[];
}

export interface SourceOnlyRenderBinding {
  readonly formula: typeof SOURCE_ONLY_RENDER_FORMULA;
  readonly sourceHash: SourceHash;
  readonly originalTexture: ArtifactReference & { readonly role: "original-texture" };
  readonly visualMask: ArtifactReference & { readonly role: "visual-mask" };
}

export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

export type ValidationResult<T> =
  | { readonly success: true; readonly value: T }
  | { readonly success: false; readonly issues: readonly ValidationIssue[] };

export class ContractValidationError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(contractName: string, issues: readonly ValidationIssue[]) {
    const summary = issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
    super(`${contractName} is invalid: ${summary}`);
    this.name = "ContractValidationError";
    this.issues = issues;
  }
}

const SHA_256_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const ARTIFACT_ROLES: ReadonlySet<ArtifactRole> = new Set([
  "original-texture",
  "support-mask",
  "visual-mask",
]);
const RASTER_MIME_TYPES: ReadonlySet<RasterMimeType> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const JOINT_VISIBILITIES: ReadonlySet<JointVisibility> = new Set([
  "absent",
  "inferred",
  "occluded",
  "visible",
]);
const RIG_PROVENANCE_KINDS: ReadonlySet<RigProvenanceKind> = new Set([
  "automatic-analysis",
  "guardian-corrected",
  "hand-authored-fixture",
]);
const MOTION_PROVENANCE_KINDS: ReadonlySet<MotionProvenanceKind> = new Set([
  "curated-motion",
  "hand-authored-fixture",
]);
const FACE_CONTROL_NAMES: ReadonlySet<FaceControlRegion["name"]> = new Set([
  "left-eye",
  "mouth",
  "right-eye",
]);
const SOURCE_DRAWING_TOOLS: ReadonlySet<SourceDrawingTool> = new Set([
  "box",
  "brush",
  "circle",
  "eraser",
  "fill",
  "line",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function addIssue(issues: ValidationIssue[], path: string, message: string): void {
  issues.push({ path, message });
}

function validateNonEmptyString(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    addIssue(issues, path, "must be a non-empty string");
    return false;
  }
  return true;
}

function validateSourceHash(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): value is SourceHash {
  if (typeof value !== "string" || !SHA_256_PATTERN.test(value)) {
    addIssue(issues, path, "must use the sha256:<64 lowercase hex characters> form");
    return false;
  }
  return true;
}

function validateFiniteNumberArray(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): value is number[] {
  if (!Array.isArray(value)) {
    addIssue(issues, path, "must be an array");
    return false;
  }
  let valid = true;
  value.forEach((entry: unknown, index: number) => {
    if (typeof entry !== "number" || !Number.isFinite(entry)) {
      addIssue(issues, `${path}[${index}]`, "must be a finite number");
      valid = false;
    }
  });
  return valid;
}

function validateArtifactReference(
  value: unknown,
  expectedRole: ArtifactRole,
  path: string,
  issues: ValidationIssue[],
): value is ArtifactReference {
  if (!isRecord(value)) {
    addIssue(issues, path, "must be an object");
    return false;
  }

  validateNonEmptyString(value.id, `${path}.id`, issues);
  validateNonEmptyString(value.uri, `${path}.uri`, issues);
  validateSourceHash(value.contentHash, `${path}.contentHash`, issues);

  if (!ARTIFACT_ROLES.has(value.role as ArtifactRole) || value.role !== expectedRole) {
    addIssue(issues, `${path}.role`, `must be ${expectedRole}`);
  }
  if (!RASTER_MIME_TYPES.has(value.mimeType as RasterMimeType)) {
    addIssue(issues, `${path}.mimeType`, "must be image/png, image/jpeg, or image/webp");
  }
  for (const dimension of ["width", "height"] as const) {
    const dimensionValue = value[dimension];
    if (!Number.isInteger(dimensionValue) || (dimensionValue as number) <= 0) {
      addIssue(issues, `${path}.${dimension}`, "must be a positive integer");
    }
  }
  if (value.immutable !== true) {
    addIssue(issues, `${path}.immutable`, "must be true");
  }

  return issues.every((issue) => !issue.path.startsWith(path));
}

function validateMesh(value: unknown, path: string, issues: ValidationIssue[]): number | null {
  if (!isRecord(value)) {
    addIssue(issues, path, "must be an object");
    return null;
  }
  if (value.coordinateSpace !== "source-pixels") {
    addIssue(issues, `${path}.coordinateSpace`, "must be source-pixels");
  }

  const restPositions = value.restPositions;
  const textureUVs = value.textureUVs;
  const triangleIndices = value.triangleIndices;
  const restValid = validateFiniteNumberArray(restPositions, `${path}.restPositions`, issues);
  const uvValid = validateFiniteNumberArray(textureUVs, `${path}.textureUVs`, issues);
  const trianglesValid = validateFiniteNumberArray(
    triangleIndices,
    `${path}.triangleIndices`,
    issues,
  );

  if (!Array.isArray(value.bodyGroupPerTriangle)) {
    addIssue(issues, `${path}.bodyGroupPerTriangle`, "must be an array");
  } else {
    value.bodyGroupPerTriangle.forEach((bodyGroup: unknown, index: number) => {
      validateNonEmptyString(bodyGroup, `${path}.bodyGroupPerTriangle[${index}]`, issues);
    });
  }

  if (!restValid) {
    return null;
  }
  if (restPositions.length < 6 || restPositions.length % 2 !== 0) {
    addIssue(issues, `${path}.restPositions`, "must contain at least three x/y vertex pairs");
    return null;
  }

  const vertexCount = restPositions.length / 2;
  if (uvValid) {
    if (textureUVs.length !== restPositions.length) {
      addIssue(issues, `${path}.textureUVs`, "must contain one u/v pair per vertex");
    }
    textureUVs.forEach((coordinate: number, index: number) => {
      if (coordinate < 0 || coordinate > 1) {
        addIssue(issues, `${path}.textureUVs[${index}]`, "must be in the inclusive range 0..1");
      }
    });
  }

  if (trianglesValid) {
    if (triangleIndices.length === 0 || triangleIndices.length % 3 !== 0) {
      addIssue(issues, `${path}.triangleIndices`, "must contain complete index triples");
    }
    triangleIndices.forEach((indexValue: number, index: number) => {
      if (!Number.isInteger(indexValue) || indexValue < 0 || indexValue >= vertexCount) {
        addIssue(
          issues,
          `${path}.triangleIndices[${index}]`,
          `must be an integer vertex index in 0..${vertexCount - 1}`,
        );
      }
    });
    for (let index = 0; index < triangleIndices.length; index += 3) {
      const a = triangleIndices[index];
      const b = triangleIndices[index + 1];
      const c = triangleIndices[index + 2];
      if (a === b || b === c || a === c) {
        addIssue(issues, `${path}.triangleIndices[${index / 3}]`, "must not be degenerate");
      }
    }
    if (
      Array.isArray(value.bodyGroupPerTriangle) &&
      value.bodyGroupPerTriangle.length !== triangleIndices.length / 3
    ) {
      addIssue(
        issues,
        `${path}.bodyGroupPerTriangle`,
        "must contain exactly one body group per triangle",
      );
    }
  }

  validateBodyGroupMemberships(value.bodyGroupMembershipsPerVertex, vertexCount, path, issues);

  return vertexCount;
}

function validateBodyGroupMemberships(
  value: unknown,
  vertexCount: number,
  meshPath: string,
  issues: ValidationIssue[],
): void {
  if (value === undefined) {
    return;
  }
  const path = `${meshPath}.bodyGroupMembershipsPerVertex`;
  if (!Array.isArray(value) || value.length !== vertexCount) {
    addIssue(issues, path, `must contain exactly ${vertexCount} vertex membership arrays`);
    return;
  }
  value.forEach((memberships: unknown, vertexIndex: number) => {
    const vertexPath = `${path}[${vertexIndex}]`;
    if (!Array.isArray(memberships) || memberships.length === 0) {
      addIssue(issues, vertexPath, "must be a non-empty array");
      return;
    }
    const groups = new Set<string>();
    let total = 0;
    memberships.forEach((membership: unknown, membershipIndex: number) => {
      const membershipPath = `${vertexPath}[${membershipIndex}]`;
      if (!isRecord(membership)) {
        addIssue(issues, membershipPath, "must be an object");
        return;
      }
      if (validateNonEmptyString(membership.bodyGroup, `${membershipPath}.bodyGroup`, issues)) {
        if (groups.has(membership.bodyGroup)) {
          addIssue(issues, `${membershipPath}.bodyGroup`, "must be unique per vertex");
        }
        groups.add(membership.bodyGroup);
      }
      if (
        typeof membership.weight !== "number" ||
        !Number.isFinite(membership.weight) ||
        membership.weight <= 0 ||
        membership.weight > 1
      ) {
        addIssue(issues, `${membershipPath}.weight`, "must be finite and in the range (0, 1]");
      } else {
        total += membership.weight;
      }
    });
    if (Math.abs(total - 1) > 1e-6) {
      addIssue(issues, vertexPath, "weights must sum to 1");
    }
  });
}

function validateSkeleton(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isRecord(value)) {
    addIssue(issues, path, "must be an object");
    return;
  }

  const jointNames = value.jointNames;
  if (!Array.isArray(jointNames) || jointNames.length === 0) {
    addIssue(issues, `${path}.jointNames`, "must be a non-empty array");
    return;
  }
  jointNames.forEach((name: unknown, index: number) => {
    validateNonEmptyString(name, `${path}.jointNames[${index}]`, issues);
  });
  if (new Set(jointNames).size !== jointNames.length) {
    addIssue(issues, `${path}.jointNames`, "must contain unique names");
  }

  const jointCount = jointNames.length;
  const parallelArrays: ReadonlyArray<readonly [string, unknown, number]> = [
    ["parentIndices", value.parentIndices, jointCount],
    ["restPositions", value.restPositions, jointCount * 2],
    ["confidence", value.confidence, jointCount],
    ["visibility", value.visibility, jointCount],
    ["enabledFlags", value.enabledFlags, jointCount],
  ];
  parallelArrays.forEach(([name, array, expectedLength]) => {
    if (!Array.isArray(array) || array.length !== expectedLength) {
      addIssue(issues, `${path}.${name}`, `must contain exactly ${expectedLength} entries`);
    }
  });

  if (validateFiniteNumberArray(value.restPositions, `${path}.restPositions`, issues)) {
    // Shape is checked above; values only need to remain finite here.
  }
  if (validateFiniteNumberArray(value.confidence, `${path}.confidence`, issues)) {
    value.confidence.forEach((confidence: number, index: number) => {
      if (confidence < 0 || confidence > 1) {
        addIssue(issues, `${path}.confidence[${index}]`, "must be in the inclusive range 0..1");
      }
    });
  }
  if (Array.isArray(value.parentIndices)) {
    value.parentIndices.forEach((parentIndex: unknown, index: number) => {
      const isRoot = index === 0 && parentIndex === -1;
      const isTopologicalParent =
        typeof parentIndex === "number" &&
        Number.isInteger(parentIndex) &&
        parentIndex >= 0 &&
        parentIndex < index;
      if (!isRoot && !isTopologicalParent) {
        addIssue(
          issues,
          `${path}.parentIndices[${index}]`,
          index === 0
            ? "root parent must be -1"
            : `must refer to an earlier joint in 0..${index - 1}`,
        );
      }
    });
  }
  if (Array.isArray(value.visibility)) {
    value.visibility.forEach((visibility: unknown, index: number) => {
      if (!JOINT_VISIBILITIES.has(visibility as JointVisibility)) {
        addIssue(
          issues,
          `${path}.visibility[${index}]`,
          "must be visible, inferred, occluded, or absent",
        );
      }
      if (
        visibility === "absent" &&
        Array.isArray(value.enabledFlags) &&
        value.enabledFlags[index] === true
      ) {
        addIssue(issues, `${path}.enabledFlags[${index}]`, "an absent joint cannot be enabled");
      }
    });
  }
  if (Array.isArray(value.enabledFlags)) {
    value.enabledFlags.forEach((enabled: unknown, index: number) => {
      if (typeof enabled !== "boolean") {
        addIssue(issues, `${path}.enabledFlags[${index}]`, "must be a boolean");
      }
    });
  }
}

function validateFaceControlRegions(
  value: unknown,
  vertexCount: number,
  sourcePixelCount: number | null,
  path: string,
  issues: ValidationIssue[],
): void {
  if (!Array.isArray(value)) {
    addIssue(issues, path, "must be an array when present");
    return;
  }

  const seenNames = new Set<string>();
  value.forEach((region: unknown, regionIndex: number) => {
    const regionPath = `${path}[${regionIndex}]`;
    if (!isRecord(region)) {
      addIssue(issues, regionPath, "must be an object");
      return;
    }
    if (!FACE_CONTROL_NAMES.has(region.name as FaceControlRegion["name"])) {
      addIssue(issues, `${regionPath}.name`, "must be left-eye, right-eye, or mouth");
    } else if (seenNames.has(region.name as string)) {
      addIssue(issues, `${regionPath}.name`, "must be unique");
    } else {
      seenNames.add(region.name as string);
    }

    if (!Array.isArray(region.vertexIndices) || region.vertexIndices.length === 0) {
      addIssue(issues, `${regionPath}.vertexIndices`, "must be a non-empty array");
      return;
    }
    const seenVertices = new Set<number>();
    region.vertexIndices.forEach((vertexIndex: unknown, index: number) => {
      if (
        typeof vertexIndex !== "number" ||
        !Number.isInteger(vertexIndex) ||
        vertexIndex < 0 ||
        vertexIndex >= vertexCount
      ) {
        addIssue(
          issues,
          `${regionPath}.vertexIndices[${index}]`,
          `must be an integer vertex index in 0..${vertexCount - 1}`,
        );
      } else if (seenVertices.has(vertexIndex)) {
        addIssue(
          issues,
          `${regionPath}.vertexIndices[${index}]`,
          "must be unique within the region",
        );
      } else {
        seenVertices.add(vertexIndex);
      }
    });

    if (region.sourcePixelIndices === undefined) {
      return;
    }
    if (!Array.isArray(region.sourcePixelIndices) || region.sourcePixelIndices.length === 0) {
      addIssue(
        issues,
        `${regionPath}.sourcePixelIndices`,
        "must be a non-empty array when present",
      );
      return;
    }
    const seenPixels = new Set<number>();
    region.sourcePixelIndices.forEach((pixelIndex: unknown, index: number) => {
      if (
        typeof pixelIndex !== "number" ||
        !Number.isInteger(pixelIndex) ||
        pixelIndex < 0 ||
        sourcePixelCount === null ||
        pixelIndex >= sourcePixelCount
      ) {
        addIssue(
          issues,
          `${regionPath}.sourcePixelIndices[${index}]`,
          sourcePixelCount === null
            ? "requires valid original-texture dimensions"
            : `must be an integer source pixel index in 0..${sourcePixelCount - 1}`,
        );
      } else if (seenPixels.has(pixelIndex)) {
        addIssue(
          issues,
          `${regionPath}.sourcePixelIndices[${index}]`,
          "must be unique within the region",
        );
      } else {
        seenPixels.add(pixelIndex);
      }
    });
  });
}

function validateModelVersions(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isRecord(value)) {
    addIssue(issues, path, "must be an object");
    return;
  }
  for (const field of ["detectorVersion", "segmentationVersion", "poseVersion"] as const) {
    const version = value[field];
    if (version !== null) {
      validateNonEmptyString(version, `${path}.${field}`, issues);
    }
  }
}

function validateSourceDrawing(
  value: unknown,
  sourceWidth: number | null,
  sourceHeight: number | null,
  path: string,
  issues: ValidationIssue[],
): void {
  if (!isRecord(value)) {
    addIssue(issues, path, "must be an object when present");
    return;
  }
  for (const [name, expected] of [
    ["width", sourceWidth],
    ["height", sourceHeight],
  ] as const) {
    const dimension = value[name];
    if (!Number.isInteger(dimension) || (dimension as number) <= 0) {
      addIssue(issues, `${path}.${name}`, "must be a positive integer");
    } else if (expected !== null && dimension !== expected) {
      addIssue(issues, `${path}.${name}`, "must match the original texture");
    }
  }
  if (!Array.isArray(value.strokes) || value.strokes.length === 0) {
    addIssue(issues, `${path}.strokes`, "must be a non-empty array");
    return;
  }
  const seenIds = new Set<number>();
  value.strokes.forEach((stroke: unknown, order: number) => {
    const strokePath = `${path}.strokes[${order}]`;
    if (!isRecord(stroke)) {
      addIssue(issues, strokePath, "must be an object");
      return;
    }
    if (!Number.isInteger(stroke.id) || (stroke.id as number) < 0) {
      addIssue(issues, `${strokePath}.id`, "must be a non-negative integer");
    } else if (seenIds.has(stroke.id as number)) {
      addIssue(issues, `${strokePath}.id`, "must be unique");
    } else {
      seenIds.add(stroke.id as number);
    }
    if (stroke.order !== order) {
      addIssue(issues, `${strokePath}.order`, `must equal its zero-based order ${order}`);
    }
    if (!SOURCE_DRAWING_TOOLS.has(stroke.tool as SourceDrawingTool)) {
      addIssue(issues, `${strokePath}.tool`, "has an unsupported drawing tool");
    }
    validateNonEmptyString(stroke.color, `${strokePath}.color`, issues);
    if (typeof stroke.size !== "number" || !Number.isFinite(stroke.size) || stroke.size <= 0) {
      addIssue(issues, `${strokePath}.size`, "must be a finite positive number");
    }
    if (!Array.isArray(stroke.points) || stroke.points.length === 0) {
      addIssue(issues, `${strokePath}.points`, "must be a non-empty array");
      return;
    }
    stroke.points.forEach((point: unknown, pointIndex: number) => {
      const pointPath = `${strokePath}.points[${pointIndex}]`;
      if (!isRecord(point)) {
        addIssue(issues, pointPath, "must be an object");
        return;
      }
      for (const [coordinate, maximum] of [
        ["x", value.width],
        ["y", value.height],
      ] as const) {
        const coordinateValue = point[coordinate];
        if (
          typeof coordinateValue !== "number" ||
          !Number.isFinite(coordinateValue) ||
          coordinateValue < 0 ||
          typeof maximum !== "number" ||
          coordinateValue > maximum
        ) {
          addIssue(issues, `${pointPath}.${coordinate}`, "must be inside the drawing bounds");
        }
      }
      if (
        typeof point.pressure !== "number" ||
        !Number.isFinite(point.pressure) ||
        point.pressure < 0 ||
        point.pressure > 1
      ) {
        addIssue(issues, `${pointPath}.pressure`, "must be in the inclusive range 0..1");
      }
    });
  });
  if (value.armStrokeOrder !== undefined) {
    if (!isRecord(value.armStrokeOrder)) {
      addIssue(issues, `${path}.armStrokeOrder`, "must be an object when present");
    } else {
      for (const group of ["left-arm", "right-arm"] as const) {
        const order = value.armStrokeOrder[group];
        if (
          !Number.isInteger(order) ||
          (order as number) < 0 ||
          (order as number) >= value.strokes.length
        ) {
          addIssue(
            issues,
            `${path}.armStrokeOrder.${group}`,
            "must refer to a stored stroke order",
          );
        }
      }
    }
  }
}

export function validateRigArtifact(value: unknown): ValidationResult<RigArtifact> {
  const issues: ValidationIssue[] = [];
  let sourcePixelCount: number | null = null;
  let sourceWidth: number | null = null;
  let sourceHeight: number | null = null;
  if (!isRecord(value)) {
    return { success: false, issues: [{ path: "$", message: "must be an object" }] };
  }

  if (value.rigFormatVersion !== RIG_FORMAT_VERSION) {
    addIssue(issues, "$.rigFormatVersion", `must be ${RIG_FORMAT_VERSION}`);
  }
  const sourceHashValid = validateSourceHash(value.sourceHash, "$.sourceHash", issues);

  if (!isRecord(value.provenance)) {
    addIssue(issues, "$.provenance", "must be an object");
  } else {
    if (!RIG_PROVENANCE_KINDS.has(value.provenance.kind as RigProvenanceKind)) {
      addIssue(issues, "$.provenance.kind", "has an unsupported provenance kind");
    }
    validateNonEmptyString(value.provenance.description, "$.provenance.description", issues);
  }

  if (!isRecord(value.artifacts)) {
    addIssue(issues, "$.artifacts", "must be an object");
  } else {
    const originalTexture = value.artifacts.originalTexture;
    const visualMask = value.artifacts.visualMask;
    const supportMask = value.artifacts.supportMask;
    const originalValid = validateArtifactReference(
      originalTexture,
      "original-texture",
      "$.artifacts.originalTexture",
      issues,
    );
    if (originalValid) {
      sourcePixelCount = originalTexture.width * originalTexture.height;
      sourceWidth = originalTexture.width;
      sourceHeight = originalTexture.height;
    }
    const visualValid = validateArtifactReference(
      visualMask,
      "visual-mask",
      "$.artifacts.visualMask",
      issues,
    );
    const supportValid = validateArtifactReference(
      supportMask,
      "support-mask",
      "$.artifacts.supportMask",
      issues,
    );

    if (originalValid && sourceHashValid && originalTexture.contentHash !== value.sourceHash) {
      addIssue(issues, "$.artifacts.originalTexture.contentHash", "must equal the rig sourceHash");
    }
    if (originalValid && visualValid && supportValid) {
      const assets = [originalTexture, visualMask, supportMask];
      if (new Set(assets.map((asset) => asset.id)).size !== assets.length) {
        addIssue(issues, "$.artifacts", "asset ids must be unique");
      }
      for (const mask of [visualMask, supportMask]) {
        if (mask.width !== originalTexture.width || mask.height !== originalTexture.height) {
          addIssue(
            issues,
            mask.role === "visual-mask" ? "$.artifacts.visualMask" : "$.artifacts.supportMask",
            "dimensions must match the original texture",
          );
        }
      }
    }
  }

  const vertexCount = validateMesh(value.mesh, "$.mesh", issues);
  validateSkeleton(value.skeleton, "$.skeleton", issues);
  if (value.faceControlRegions !== undefined && vertexCount !== null) {
    validateFaceControlRegions(
      value.faceControlRegions,
      vertexCount,
      sourcePixelCount,
      "$.faceControlRegions",
      issues,
    );
  }
  if (value.sourceDrawing !== undefined) {
    validateSourceDrawing(
      value.sourceDrawing,
      sourceWidth,
      sourceHeight,
      "$.sourceDrawing",
      issues,
    );
  }
  validateModelVersions(value.models, "$.models", issues);

  return issues.length === 0
    ? { success: true, value: value as unknown as RigArtifact }
    : { success: false, issues };
}

export function parseRigArtifact(value: unknown): RigArtifact {
  const result = validateRigArtifact(value);
  if (!result.success) {
    throw new ContractValidationError("Rig artifact", result.issues);
  }
  return result.value;
}

function validateMotionFrame(
  value: unknown,
  frameIndex: number,
  vertexCount: number,
  issues: ValidationIssue[],
): value is MotionFrame {
  const path = `$.frames[${frameIndex}]`;
  if (!isRecord(value)) {
    addIssue(issues, path, "must be an object");
    return false;
  }
  if (typeof value.timeMs !== "number" || !Number.isFinite(value.timeMs) || value.timeMs < 0) {
    addIssue(issues, `${path}.timeMs`, "must be a finite non-negative number");
  }
  if (validateFiniteNumberArray(value.vertexPositions, `${path}.vertexPositions`, issues)) {
    if (value.vertexPositions.length !== vertexCount * 2) {
      addIssue(
        issues,
        `${path}.vertexPositions`,
        `must contain exactly ${vertexCount * 2} coordinates`,
      );
    }
  }
  if (
    !validateFiniteNumberArray(value.rootTranslation, `${path}.rootTranslation`, issues) ||
    value.rootTranslation.length !== 2
  ) {
    addIssue(issues, `${path}.rootTranslation`, "must contain exactly one x/y pair");
  }
  return issues.every((issue) => !issue.path.startsWith(path));
}

export function validateMotionClip(value: unknown): ValidationResult<MotionClip> {
  const issues: ValidationIssue[] = [];
  if (!isRecord(value)) {
    return { success: false, issues: [{ path: "$", message: "must be an object" }] };
  }

  if (value.motionFormatVersion !== MOTION_FORMAT_VERSION) {
    addIssue(issues, "$.motionFormatVersion", `must be ${MOTION_FORMAT_VERSION}`);
  }
  validateNonEmptyString(value.id, "$.id", issues);
  validateNonEmptyString(value.name, "$.name", issues);
  validateSourceHash(value.rigSourceHash, "$.rigSourceHash", issues);

  if (!isRecord(value.provenance)) {
    addIssue(issues, "$.provenance", "must be an object");
  } else {
    if (!MOTION_PROVENANCE_KINDS.has(value.provenance.kind as MotionProvenanceKind)) {
      addIssue(issues, "$.provenance.kind", "has an unsupported provenance kind");
    }
    validateNonEmptyString(value.provenance.description, "$.provenance.description", issues);
  }

  const vertexCount = value.vertexCount;
  if (typeof vertexCount !== "number" || !Number.isInteger(vertexCount) || vertexCount < 3) {
    addIssue(issues, "$.vertexCount", "must be an integer of at least 3");
  }
  const durationMs = value.durationMs;
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    addIssue(issues, "$.durationMs", "must be a finite positive number");
  }
  if (typeof value.loop !== "boolean") {
    addIssue(issues, "$.loop", "must be a boolean");
  }
  if (
    !isRecord(value.projection) ||
    value.projection.kind !== "orthographic-2d" ||
    value.projection.coordinateSpace !== "source-pixels"
  ) {
    addIssue(
      issues,
      "$.projection",
      "must use orthographic-2d projection in source-pixels coordinates",
    );
  }

  if (!Array.isArray(value.frames) || value.frames.length < 2) {
    addIssue(issues, "$.frames", "must contain at least two frames");
  } else if (typeof vertexCount === "number" && Number.isInteger(vertexCount) && vertexCount >= 3) {
    value.frames.forEach((frame: unknown, index: number) => {
      validateMotionFrame(frame, index, vertexCount, issues);
    });
    const validFrameRecords = value.frames.every(
      (frame: unknown): frame is Record<string, unknown> => isRecord(frame),
    );
    if (validFrameRecords) {
      const firstTime = value.frames[0]?.timeMs;
      const lastTime = value.frames[value.frames.length - 1]?.timeMs;
      if (firstTime !== 0) {
        addIssue(issues, "$.frames[0].timeMs", "must be 0");
      }
      if (typeof durationMs === "number" && lastTime !== durationMs) {
        addIssue(issues, `$.frames[${value.frames.length - 1}].timeMs`, "must equal durationMs");
      }
      for (let index = 1; index < value.frames.length; index += 1) {
        const previousTime = value.frames[index - 1]?.timeMs;
        const currentTime = value.frames[index]?.timeMs;
        if (
          typeof previousTime === "number" &&
          typeof currentTime === "number" &&
          currentTime <= previousTime
        ) {
          addIssue(issues, `$.frames[${index}].timeMs`, "must be strictly increasing");
        }
      }
    }
  }

  validateMotionMetadata(value, durationMs, issues);

  return issues.length === 0
    ? { success: true, value: value as unknown as MotionClip }
    : { success: false, issues };
}

export function parseMotionClip(value: unknown): MotionClip {
  const result = validateMotionClip(value);
  if (!result.success) {
    throw new ContractValidationError("Motion clip", result.issues);
  }
  return result.value;
}

function validateJointMotionFrame(
  value: unknown,
  frameIndex: number,
  jointCount: number,
  issues: ValidationIssue[],
): value is JointMotionFrame {
  const path = `$.frames[${frameIndex}]`;
  if (!isRecord(value)) {
    addIssue(issues, path, "must be an object");
    return false;
  }
  if (typeof value.timeMs !== "number" || !Number.isFinite(value.timeMs) || value.timeMs < 0) {
    addIssue(issues, `${path}.timeMs`, "must be a finite non-negative number");
  }
  if (validateFiniteNumberArray(value.localRotations, `${path}.localRotations`, issues)) {
    if (value.localRotations.length !== jointCount) {
      addIssue(issues, `${path}.localRotations`, `must contain exactly ${jointCount} joint angles`);
    }
  }
  if (
    !validateFiniteNumberArray(value.rootTranslation, `${path}.rootTranslation`, issues) ||
    value.rootTranslation.length !== 2
  ) {
    addIssue(issues, `${path}.rootTranslation`, "must contain exactly one x/y pair");
  }
  return issues.every((issue) => !issue.path.startsWith(path));
}

export function validateJointMotionClip(value: unknown): ValidationResult<JointMotionClip> {
  const issues: ValidationIssue[] = [];
  if (!isRecord(value)) {
    return { success: false, issues: [{ path: "$", message: "must be an object" }] };
  }

  if (value.motionFormatVersion !== JOINT_MOTION_FORMAT_VERSION) {
    addIssue(issues, "$.motionFormatVersion", `must be ${JOINT_MOTION_FORMAT_VERSION}`);
  }
  validateNonEmptyString(value.id, "$.id", issues);
  validateNonEmptyString(value.name, "$.name", issues);
  if (!isRecord(value.provenance)) {
    addIssue(issues, "$.provenance", "must be an object");
  } else {
    if (!MOTION_PROVENANCE_KINDS.has(value.provenance.kind as MotionProvenanceKind)) {
      addIssue(issues, "$.provenance.kind", "has an unsupported provenance kind");
    }
    validateNonEmptyString(value.provenance.description, "$.provenance.description", issues);
  }

  const jointNames = value.jointNames;
  if (!Array.isArray(jointNames) || jointNames.length === 0) {
    addIssue(issues, "$.jointNames", "must be a non-empty array");
  } else {
    jointNames.forEach((name: unknown, index: number) => {
      validateNonEmptyString(name, `$.jointNames[${index}]`, issues);
    });
    if (new Set(jointNames).size !== jointNames.length) {
      addIssue(issues, "$.jointNames", "must contain unique names");
    }
  }

  const durationMs = value.durationMs;
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    addIssue(issues, "$.durationMs", "must be a finite positive number");
  }
  if (typeof value.loop !== "boolean") {
    addIssue(issues, "$.loop", "must be a boolean");
  }
  if (
    !isRecord(value.projection) ||
    value.projection.kind !== "orthographic-2d" ||
    value.projection.coordinateSpace !== "character-normalized"
  ) {
    addIssue(
      issues,
      "$.projection",
      "must use orthographic-2d projection in character-normalized coordinates",
    );
  }

  if (!Array.isArray(value.frames) || value.frames.length < 2) {
    addIssue(issues, "$.frames", "must contain at least two frames");
  } else if (Array.isArray(jointNames) && jointNames.length > 0) {
    value.frames.forEach((frame: unknown, index: number) => {
      validateJointMotionFrame(frame, index, jointNames.length, issues);
    });
    const validFrames = value.frames.every((frame: unknown): frame is Record<string, unknown> =>
      isRecord(frame),
    );
    if (validFrames) {
      if (value.frames[0]?.timeMs !== 0) {
        addIssue(issues, "$.frames[0].timeMs", "must be 0");
      }
      const lastIndex = value.frames.length - 1;
      if (typeof durationMs === "number" && value.frames[lastIndex]?.timeMs !== durationMs) {
        addIssue(issues, `$.frames[${lastIndex}].timeMs`, "must equal durationMs");
      }
      for (let index = 1; index < value.frames.length; index += 1) {
        const previousTime = value.frames[index - 1]?.timeMs;
        const currentTime = value.frames[index]?.timeMs;
        if (
          typeof previousTime === "number" &&
          typeof currentTime === "number" &&
          currentTime <= previousTime
        ) {
          addIssue(issues, `$.frames[${index}].timeMs`, "must be strictly increasing");
        }
      }
    }
  }

  validateMotionMetadata(value, durationMs, issues);
  return issues.length === 0
    ? { success: true, value: value as unknown as JointMotionClip }
    : { success: false, issues };
}

function validateMotionMetadata(
  value: Record<string, unknown>,
  durationMs: unknown,
  issues: ValidationIssue[],
): void {
  if (!Array.isArray(value.footContacts)) {
    addIssue(issues, "$.footContacts", "must be an array");
  } else {
    value.footContacts.forEach((contact: unknown, index: number) => {
      const path = `$.footContacts[${index}]`;
      if (!isRecord(contact)) {
        addIssue(issues, path, "must be an object");
        return;
      }
      validateNonEmptyString(contact.jointName, `${path}.jointName`, issues);
      for (const field of ["startMs", "endMs"] as const) {
        const time = contact[field];
        if (typeof time !== "number" || !Number.isFinite(time) || time < 0) {
          addIssue(issues, `${path}.${field}`, "must be a finite non-negative number");
        }
      }
      if (
        typeof contact.startMs === "number" &&
        typeof contact.endMs === "number" &&
        (contact.endMs <= contact.startMs ||
          (typeof durationMs === "number" && contact.endMs > durationMs))
      ) {
        addIssue(issues, path, "must describe a non-empty interval within the clip duration");
      }
    });
  }

  if (!Array.isArray(value.bodyGroupDepth) || value.bodyGroupDepth.length === 0) {
    addIssue(issues, "$.bodyGroupDepth", "must be a non-empty array");
    return;
  }
  const seenGroups = new Set<string>();
  value.bodyGroupDepth.forEach((entry: unknown, index: number) => {
    const path = `$.bodyGroupDepth[${index}]`;
    if (!isRecord(entry)) {
      addIssue(issues, path, "must be an object");
      return;
    }
    if (validateNonEmptyString(entry.bodyGroup, `${path}.bodyGroup`, issues)) {
      if (seenGroups.has(entry.bodyGroup)) {
        addIssue(issues, `${path}.bodyGroup`, "must be unique");
      }
      seenGroups.add(entry.bodyGroup);
    }
    if (typeof entry.depth !== "number" || !Number.isInteger(entry.depth)) {
      addIssue(issues, `${path}.depth`, "must be an integer");
    }
  });
}

export function parseJointMotionClip(value: unknown): JointMotionClip {
  const result = validateJointMotionClip(value);
  if (!result.success) {
    throw new ContractValidationError("Joint motion clip", result.issues);
  }
  return result.value;
}

export function parseVersionedMotionClip(value: unknown): VersionedMotionClip {
  return isRecord(value) && value.motionFormatVersion === JOINT_MOTION_FORMAT_VERSION
    ? parseJointMotionClip(value)
    : parseMotionClip(value);
}

export function validateMotionCompatibility(
  clip: MotionClip,
  rig: RigArtifact,
): ValidationResult<MotionClip> {
  const issues: ValidationIssue[] = [];
  const rigVertexCount = rig.mesh.restPositions.length / 2;
  if (clip.rigSourceHash !== rig.sourceHash) {
    addIssue(issues, "$.rigSourceHash", "must match the rig sourceHash");
  }
  if (clip.vertexCount !== rigVertexCount) {
    addIssue(issues, "$.vertexCount", `must match the rig vertex count ${rigVertexCount}`);
  }

  const jointNames = new Set(rig.skeleton.jointNames);
  clip.footContacts.forEach((contact: FootContact, index: number) => {
    if (!jointNames.has(contact.jointName)) {
      addIssue(issues, `$.footContacts[${index}].jointName`, "must name a joint in the target rig");
    }
  });

  const rigGroups = new Set(rig.mesh.bodyGroupPerTriangle);
  const clipGroups = new Set(clip.bodyGroupDepth.map((entry) => entry.bodyGroup));
  rigGroups.forEach((bodyGroup) => {
    if (!clipGroups.has(bodyGroup)) {
      addIssue(issues, "$.bodyGroupDepth", `must include the rig body group ${bodyGroup}`);
    }
  });
  clipGroups.forEach((bodyGroup) => {
    if (!rigGroups.has(bodyGroup)) {
      addIssue(issues, "$.bodyGroupDepth", `contains unknown body group ${bodyGroup}`);
    }
  });

  return issues.length === 0 ? { success: true, value: clip } : { success: false, issues };
}

export function assertMotionCompatible(clip: MotionClip, rig: RigArtifact): void {
  const result = validateMotionCompatibility(clip, rig);
  if (!result.success) {
    throw new ContractValidationError("Motion clip compatibility", result.issues);
  }
}

export function normalizeMotionTime(
  clip: Pick<VersionedMotionClip, "durationMs" | "loop">,
  elapsedMs: number,
): number {
  if (!Number.isFinite(elapsedMs)) {
    throw new TypeError("elapsedMs must be finite");
  }
  if (!clip.loop) {
    return Math.min(Math.max(elapsedMs, 0), clip.durationMs);
  }
  return ((elapsedMs % clip.durationMs) + clip.durationMs) % clip.durationMs;
}

function interpolateNumber(left: number, right: number, progress: number): number {
  return left + (right - left) * progress;
}

export function sampleMotionClip(clip: MotionClip, elapsedMs: number): MotionSample;
export function sampleMotionClip(
  clip: MotionClip,
  elapsedMs: number,
  vertexPositions: Float32Array,
): MotionSample<Float32Array>;
export function sampleMotionClip(
  clip: MotionClip,
  elapsedMs: number,
  vertexPositions?: Float32Array,
): MotionSample<ArrayLike<number>> {
  const sourceTimeMs = normalizeMotionTime(clip, elapsedMs);
  let lowerSearchIndex = 0;
  let upperSearchIndex = clip.frames.length - 1;
  while (lowerSearchIndex < upperSearchIndex) {
    const middleIndex = lowerSearchIndex + Math.floor((upperSearchIndex - lowerSearchIndex) / 2);
    const middleFrame = clip.frames[middleIndex];
    if (middleFrame !== undefined && middleFrame.timeMs < sourceTimeMs) {
      lowerSearchIndex = middleIndex + 1;
    } else {
      upperSearchIndex = middleIndex;
    }
  }
  const upperIndex = lowerSearchIndex;
  const lowerIndex = Math.max(0, upperIndex - 1);
  const lowerFrame = clip.frames[lowerIndex];
  const upperFrame = clip.frames[upperIndex];
  if (lowerFrame === undefined || upperFrame === undefined) {
    throw new ContractValidationError("Motion clip", [
      { path: "$.frames", message: "must be parsed before sampling" },
    ]);
  }

  const spanMs = upperFrame.timeMs - lowerFrame.timeMs;
  const progress = spanMs === 0 ? 0 : (sourceTimeMs - lowerFrame.timeMs) / spanMs;
  if (
    vertexPositions !== undefined &&
    (!(vertexPositions instanceof Float32Array) ||
      vertexPositions.length !== lowerFrame.vertexPositions.length)
  ) {
    throw new TypeError(
      `vertexPositions must be a Float32Array with ${lowerFrame.vertexPositions.length} entries`,
    );
  }
  const sampledVertexPositions =
    vertexPositions ?? new Array<number>(lowerFrame.vertexPositions.length);
  for (const [index, coordinate] of lowerFrame.vertexPositions.entries()) {
    const upperCoordinate = upperFrame.vertexPositions[index];
    if (upperCoordinate === undefined) {
      throw new ContractValidationError("Motion clip", [
        { path: `$.frames[${upperIndex}].vertexPositions[${index}]`, message: "is missing" },
      ]);
    }
    sampledVertexPositions[index] = interpolateNumber(coordinate, upperCoordinate, progress);
  }
  const rootTranslation: [number, number] = [
    interpolateNumber(lowerFrame.rootTranslation[0], upperFrame.rootTranslation[0], progress),
    interpolateNumber(lowerFrame.rootTranslation[1], upperFrame.rootTranslation[1], progress),
  ];
  const activeFootJoints = clip.footContacts
    .filter((contact) => contact.startMs <= sourceTimeMs && sourceTimeMs < contact.endMs)
    .map((contact) => contact.jointName);

  return {
    sourceTimeMs,
    vertexPositions: sampledVertexPositions,
    rootTranslation,
    activeFootJoints,
    projection: clip.projection,
    bodyGroupDepth: clip.bodyGroupDepth,
  };
}

function shortestAngleDelta(left: number, right: number): number {
  const fullTurn = Math.PI * 2;
  return ((((right - left + Math.PI) % fullTurn) + fullTurn) % fullTurn) - Math.PI;
}

export function sampleJointMotionClip(
  clip: JointMotionClip,
  elapsedMs: number,
  localRotations: Float32Array,
  rootTranslation: Float32Array,
): JointMotionSample<Float32Array> {
  if (
    !(localRotations instanceof Float32Array) ||
    localRotations.length !== clip.jointNames.length
  ) {
    throw new TypeError(
      `localRotations must be a Float32Array with ${clip.jointNames.length} entries`,
    );
  }
  if (!(rootTranslation instanceof Float32Array) || rootTranslation.length !== 2) {
    throw new TypeError("rootTranslation must be a Float32Array with 2 entries");
  }
  const sourceTimeMs = normalizeMotionTime(clip, elapsedMs);
  let lowerSearchIndex = 0;
  let upperSearchIndex = clip.frames.length - 1;
  while (lowerSearchIndex < upperSearchIndex) {
    const middleIndex = lowerSearchIndex + Math.floor((upperSearchIndex - lowerSearchIndex) / 2);
    const middleFrame = clip.frames[middleIndex];
    if (middleFrame !== undefined && middleFrame.timeMs < sourceTimeMs) {
      lowerSearchIndex = middleIndex + 1;
    } else {
      upperSearchIndex = middleIndex;
    }
  }
  const upperIndex = lowerSearchIndex;
  const lowerIndex = Math.max(0, upperIndex - 1);
  const lowerFrame = clip.frames[lowerIndex];
  const upperFrame = clip.frames[upperIndex];
  if (lowerFrame === undefined || upperFrame === undefined) {
    throw new ContractValidationError("Joint motion clip", [
      { path: "$.frames", message: "must be parsed before sampling" },
    ]);
  }
  const spanMs = upperFrame.timeMs - lowerFrame.timeMs;
  const progress = spanMs === 0 ? 0 : (sourceTimeMs - lowerFrame.timeMs) / spanMs;
  for (let index = 0; index < localRotations.length; index += 1) {
    const lowerRotation = lowerFrame.localRotations[index];
    const upperRotation = upperFrame.localRotations[index];
    if (lowerRotation === undefined || upperRotation === undefined) {
      throw new ContractValidationError("Joint motion clip", [
        { path: `$.frames[${upperIndex}].localRotations[${index}]`, message: "is missing" },
      ]);
    }
    localRotations[index] =
      lowerRotation + shortestAngleDelta(lowerRotation, upperRotation) * progress;
  }
  rootTranslation[0] = interpolateNumber(
    lowerFrame.rootTranslation[0],
    upperFrame.rootTranslation[0],
    progress,
  );
  rootTranslation[1] = interpolateNumber(
    lowerFrame.rootTranslation[1],
    upperFrame.rootTranslation[1],
    progress,
  );
  const activeFootJoints = clip.footContacts
    .filter((contact) => contact.startMs <= sourceTimeMs && sourceTimeMs < contact.endMs)
    .map((contact) => contact.jointName);
  return {
    sourceTimeMs,
    localRotations,
    rootTranslation,
    activeFootJoints,
    projection: clip.projection,
    bodyGroupDepth: clip.bodyGroupDepth,
  };
}

export function createSourceOnlyRenderBinding(rig: RigArtifact): SourceOnlyRenderBinding {
  if (rig.artifacts.originalTexture.contentHash !== rig.sourceHash) {
    throw new ContractValidationError("Source-only render binding", [
      {
        path: "$.artifacts.originalTexture.contentHash",
        message: "must equal the immutable source hash",
      },
    ]);
  }

  return Object.freeze({
    formula: SOURCE_ONLY_RENDER_FORMULA,
    sourceHash: rig.sourceHash,
    originalTexture: Object.freeze({ ...rig.artifacts.originalTexture }),
    visualMask: Object.freeze({ ...rig.artifacts.visualMask }),
  });
}

export function assertObservedSourceHash(rig: RigArtifact, observedHash: string): void {
  if (observedHash !== rig.sourceHash) {
    throw new ContractValidationError("Original texture integrity", [
      { path: "$.sourceHash", message: `expected ${rig.sourceHash}, observed ${observedHash}` },
    ]);
  }
}

export function deepFreezeContract<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.values(value).forEach((child: unknown) => {
    deepFreezeContract(child);
  });
  return Object.freeze(value);
}
