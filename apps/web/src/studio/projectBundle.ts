import { parseRigArtifact, type RigArtifact, type SourceHash } from "@doodle-life/rig-format";

import type { LocalProjectRecord } from "../local/persistence";

export const PROJECT_BUNDLE_VERSION = 1 as const;
export const PROJECT_BUNDLE_MIME_TYPE = "application/vnd.doodle-life.project+json" as const;

const PROJECT_BUNDLE_KIND = "doodle-life-project" as const;
const PNG_MIME_TYPE = "image/png" as const;
const SOURCE_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

type JsonPrimitive = boolean | null | number | string;
type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type ProjectBundleInput = ArrayBuffer | string | Uint8Array;

export interface ShareableProject<TScene = unknown>
  extends LocalProjectRecord<RigArtifact, TScene> {
  readonly sourceHash: SourceHash;
}

interface BinaryAssetPayload {
  readonly mediaType: string;
  readonly bytes: readonly number[];
}

interface ProjectBundleV1 {
  readonly kind: typeof PROJECT_BUNDLE_KIND;
  readonly version: typeof PROJECT_BUNDLE_VERSION;
  readonly project: {
    readonly id: string;
    readonly name: string;
    readonly sourceHash: SourceHash;
    readonly originalArtwork: BinaryAssetPayload & { readonly mediaType: typeof PNG_MIME_TYPE };
    readonly acceptedRig: RigArtifact;
    readonly selectedMotion: string;
    readonly scene: JsonValue;
    readonly voiceRecording?: BinaryAssetPayload;
    readonly createdAt: number;
    readonly updatedAt: number;
  };
}

export class ProjectBundleValidationError extends Error {
  readonly path: string;

  constructor(path: string, message: string) {
    super(`Invalid project bundle at ${path}: ${message}`);
    this.name = "ProjectBundleValidationError";
    this.path = path;
  }
}

function canonicalize(value: unknown, path: string, ancestors = new WeakSet<object>()): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new ProjectBundleValidationError(path, "numbers must be finite");
    }
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return Array.from(new Uint8Array(value));
  }
  if (ArrayBuffer.isView(value)) {
    const entries: readonly (bigint | number)[] =
      value instanceof DataView
        ? Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
        : Array.from(value as unknown as ArrayLike<bigint | number>);
    return entries.map((entry, index) => canonicalize(entry, `${path}[${index}]`, ancestors));
  }
  if (typeof value !== "object") {
    throw new ProjectBundleValidationError(path, `unsupported ${typeof value} value`);
  }
  if (ancestors.has(value)) {
    throw new ProjectBundleValidationError(path, "must not contain a cycle");
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return Array.from({ length: value.length }, (_, index) =>
        canonicalize(value[index], `${path}[${index}]`, ancestors),
      );
    }

    const prototype = Object.getPrototypeOf(value) as unknown;
    if (prototype !== Object.prototype && prototype !== null) {
      throw new ProjectBundleValidationError(path, "must contain only JSON objects and arrays");
    }

    const source = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(source)
        .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
        .map((key) => [key, canonicalize(source[key], `${path}.${key}`, ancestors)]),
    );
  } finally {
    ancestors.delete(value);
  }
}

function expectRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ProjectBundleValidationError(path, "must be an object");
  }
  return value as Record<string, unknown>;
}

function expectString(value: unknown, path: string, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && value.length === 0)) {
    throw new ProjectBundleValidationError(path, "must be a string");
  }
  return value;
}

function expectTimestamp(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new ProjectBundleValidationError(path, "must be a non-negative finite number");
  }
  return value;
}

function expectSourceHash(value: unknown, path: string): SourceHash {
  if (typeof value !== "string" || !SOURCE_HASH_PATTERN.test(value)) {
    throw new ProjectBundleValidationError(
      path,
      "must use the sha256:<64 lowercase hex characters> form",
    );
  }
  return value as SourceHash;
}

function parseBytes(value: unknown, path: string): Uint8Array<ArrayBuffer> {
  if (!Array.isArray(value)) {
    throw new ProjectBundleValidationError(path, "must be an array of bytes");
  }
  if (
    value.some(
      (entry) => typeof entry !== "number" || !Number.isInteger(entry) || entry < 0 || entry > 255,
    )
  ) {
    throw new ProjectBundleValidationError(path, "must contain only integer bytes from 0 to 255");
  }
  return new Uint8Array(value as number[]);
}

function assertPng(bytes: Uint8Array, path: string): void {
  if (PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    throw new ProjectBundleValidationError(path, "must begin with the PNG signature");
  }
}

async function assetPayload(blob: Blob, path: string): Promise<BinaryAssetPayload> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (path.endsWith("originalArtwork")) {
    if (blob.type !== PNG_MIME_TYPE) {
      throw new ProjectBundleValidationError(`${path}.mediaType`, `must be ${PNG_MIME_TYPE}`);
    }
    assertPng(bytes, `${path}.bytes`);
  }
  return { mediaType: blob.type, bytes: Array.from(bytes) };
}

function decodeBundleInput(input: ProjectBundleInput): string {
  if (typeof input === "string") {
    return input;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    throw new ProjectBundleValidationError("$", "must be valid UTF-8");
  }
}

export async function serializeProjectBundle<TScene>(
  project: ShareableProject<TScene>,
): Promise<Uint8Array> {
  const sourceHash = expectSourceHash(project.sourceHash, "$.project.sourceHash");
  const canonicalRig = canonicalize(project.acceptedRig, "$.project.acceptedRig");
  let acceptedRig: RigArtifact;
  try {
    acceptedRig = parseRigArtifact(canonicalRig);
  } catch (error) {
    throw new ProjectBundleValidationError(
      "$.project.acceptedRig",
      error instanceof Error ? error.message : "must satisfy the rig contract",
    );
  }
  if (acceptedRig.sourceHash !== sourceHash) {
    throw new ProjectBundleValidationError(
      "$.project.sourceHash",
      "must equal acceptedRig.sourceHash",
    );
  }

  const originalArtwork = await assetPayload(project.originalArtwork, "$.project.originalArtwork");
  const scene = canonicalize(project.scene, "$.project.scene");
  const voiceRecording =
    project.voiceRecording === undefined
      ? undefined
      : await assetPayload(project.voiceRecording, "$.project.voiceRecording");
  const bundle: ProjectBundleV1 = {
    kind: PROJECT_BUNDLE_KIND,
    version: PROJECT_BUNDLE_VERSION,
    project: {
      id: expectString(project.id, "$.project.id"),
      name: expectString(project.name, "$.project.name", true),
      sourceHash,
      originalArtwork: { ...originalArtwork, mediaType: PNG_MIME_TYPE },
      acceptedRig,
      selectedMotion: expectString(project.selectedMotion, "$.project.selectedMotion"),
      scene,
      ...(voiceRecording === undefined ? {} : { voiceRecording }),
      createdAt: expectTimestamp(project.createdAt, "$.project.createdAt"),
      updatedAt: expectTimestamp(project.updatedAt, "$.project.updatedAt"),
    },
  };

  const stableJson = JSON.stringify(canonicalize(bundle, "$"));
  return new TextEncoder().encode(`${stableJson}\n`);
}

export function parseProjectBundle(input: ProjectBundleInput): ShareableProject<unknown>;
export function parseProjectBundle<TScene>(
  input: ProjectBundleInput,
  parseScene: (value: unknown) => TScene,
): ShareableProject<TScene>;
export function parseProjectBundle<TScene>(
  input: ProjectBundleInput,
  parseScene?: (value: unknown) => TScene,
): ShareableProject<TScene | unknown> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(decodeBundleInput(input)) as unknown;
  } catch (error) {
    if (error instanceof ProjectBundleValidationError) {
      throw error;
    }
    throw new ProjectBundleValidationError("$", "must be valid JSON");
  }

  const bundle = expectRecord(decoded, "$");
  if (bundle.kind !== PROJECT_BUNDLE_KIND) {
    throw new ProjectBundleValidationError("$.kind", `must be ${PROJECT_BUNDLE_KIND}`);
  }
  if (bundle.version !== PROJECT_BUNDLE_VERSION) {
    throw new ProjectBundleValidationError("$.version", `must be ${PROJECT_BUNDLE_VERSION}`);
  }

  const project = expectRecord(bundle.project, "$.project");
  const sourceHash = expectSourceHash(project.sourceHash, "$.project.sourceHash");
  let acceptedRig: RigArtifact;
  try {
    acceptedRig = parseRigArtifact(project.acceptedRig);
  } catch (error) {
    throw new ProjectBundleValidationError(
      "$.project.acceptedRig",
      error instanceof Error ? error.message : "must satisfy the rig contract",
    );
  }
  if (acceptedRig.sourceHash !== sourceHash) {
    throw new ProjectBundleValidationError(
      "$.project.sourceHash",
      "must equal acceptedRig.sourceHash",
    );
  }

  const originalArtwork = expectRecord(project.originalArtwork, "$.project.originalArtwork");
  if (originalArtwork.mediaType !== PNG_MIME_TYPE) {
    throw new ProjectBundleValidationError(
      "$.project.originalArtwork.mediaType",
      `must be ${PNG_MIME_TYPE}`,
    );
  }
  const originalBytes = parseBytes(originalArtwork.bytes, "$.project.originalArtwork.bytes");
  assertPng(originalBytes, "$.project.originalArtwork.bytes");

  let voiceRecording: Blob | undefined;
  if (project.voiceRecording !== undefined) {
    const voice = expectRecord(project.voiceRecording, "$.project.voiceRecording");
    voiceRecording = new Blob([parseBytes(voice.bytes, "$.project.voiceRecording.bytes")], {
      type: expectString(voice.mediaType, "$.project.voiceRecording.mediaType", true),
    });
  }

  let scene: TScene | unknown = project.scene;
  if (parseScene !== undefined) {
    try {
      scene = parseScene(project.scene);
    } catch (error) {
      throw new ProjectBundleValidationError(
        "$.project.scene",
        error instanceof Error ? error.message : "was rejected by the scene parser",
      );
    }
  }

  return {
    id: expectString(project.id, "$.project.id"),
    name: expectString(project.name, "$.project.name", true),
    sourceHash,
    originalArtwork: new Blob([originalBytes], { type: PNG_MIME_TYPE }),
    acceptedRig,
    selectedMotion: expectString(project.selectedMotion, "$.project.selectedMotion"),
    scene,
    ...(voiceRecording === undefined ? {} : { voiceRecording }),
    createdAt: expectTimestamp(project.createdAt, "$.project.createdAt"),
    updatedAt: expectTimestamp(project.updatedAt, "$.project.updatedAt"),
  };
}
