import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import sharp from "sharp";

import corpusJson from "../../../tests/fixtures/real-doodles/corpus.json" with { type: "json" };

import {
  FACE_FEATURE_LABELS,
  type FaceFeatureLabel,
  type RealCorpusManifest,
  type RealCorpusObservation,
  type RealCorpusReport,
  type RealDoodleArtifact,
} from "./contracts";
import { buildRealCorpusReport } from "./index";

const SHA_256_PATTERN = /^[0-9a-f]{64}$/u;
const CORPUS_SPLITS = new Set(["calibration", "held-out"]);
const FACE_LABELS = new Set<string>(FACE_FEATURE_LABELS);
const CORE_MODULE_PATH = "../../../apps/web/src/artwork/core.ts";
const ANALYSIS_MODULE_PATH = "../../../apps/web/src/artwork/analysis.ts";
const AUTOMATIC_RIG_MODULE_PATH = "../../../apps/web/src/puppet/automaticRig.ts";

function findRepositoryRoot(): string {
  let candidate = process.cwd();
  while (!existsSync(resolve(candidate, "tests/fixtures/real-doodles/corpus.json"))) {
    const parent = dirname(candidate);
    if (parent === candidate) {
      throw new TypeError("Could not locate the Doodle Life repository root");
    }
    candidate = parent;
  }
  return candidate;
}

const REPOSITORY_ROOT = findRepositoryRoot();

interface CanonicalArtworkInput {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

interface CanonicalArtwork extends CanonicalArtworkInput {
  readonly sourceHash: string;
}

interface LocalArtworkAnalysis {
  readonly visualMask: Uint8ClampedArray;
  readonly supportMask: Uint8ClampedArray;
}

interface AutomaticRigResult {
  readonly sourceHash: string;
  readonly artifacts: {
    readonly originalTexture: {
      readonly contentHash: string;
      readonly width: number;
      readonly height: number;
      readonly immutable: boolean;
    };
    readonly visualMask: { readonly width: number; readonly height: number };
    readonly supportMask: { readonly width: number; readonly height: number };
  };
  readonly mesh: {
    readonly restPositions: readonly number[];
    readonly textureUVs: readonly number[];
    readonly triangleIndices: readonly number[];
    readonly bodyGroupPerTriangle: readonly string[];
    readonly bodyGroupMembershipsPerVertex?: readonly (readonly {
      readonly bodyGroup: string;
      readonly weight: number;
    }[])[];
  };
  readonly skeleton: {
    readonly jointNames: readonly string[];
    readonly restPositions: readonly number[];
    readonly visibility: readonly string[];
    readonly enabledFlags: readonly boolean[];
  };
  readonly faceControlRegions?: readonly {
    readonly name: string;
    readonly vertexIndices: readonly number[];
  }[];
}

interface LocalPipelineModules {
  readonly createCanonicalArtwork: (input: CanonicalArtworkInput) => Promise<CanonicalArtwork>;
  readonly analyzeArtworkLocally: (artwork: CanonicalArtwork) => LocalArtworkAnalysis;
  readonly createAutomaticRig: (
    artwork: CanonicalArtwork,
    analysis: LocalArtworkAnalysis,
  ) => Promise<AutomaticRigResult>;
}

export interface RealCorpusRigIntegrity {
  readonly artifactId: string;
  readonly width: number;
  readonly height: number;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

async function importLocalModule(specifier: string): Promise<unknown> {
  return import(specifier);
}

let localPipelineModules: Promise<LocalPipelineModules> | undefined;

function loadLocalPipelineModules(): Promise<LocalPipelineModules> {
  localPipelineModules ??= Promise.all([
    importLocalModule(CORE_MODULE_PATH),
    importLocalModule(ANALYSIS_MODULE_PATH),
    importLocalModule(AUTOMATIC_RIG_MODULE_PATH),
  ]).then(([core, analysis, automaticRig]) => {
    const modules = {
      ...(core as object),
      ...(analysis as object),
      ...(automaticRig as object),
    } as Partial<LocalPipelineModules>;
    if (
      typeof modules.createCanonicalArtwork !== "function" ||
      typeof modules.analyzeArtworkLocally !== "function" ||
      typeof modules.createAutomaticRig !== "function"
    ) {
      throw new TypeError("The local artwork-analysis pipeline exports are unavailable");
    }
    return modules as LocalPipelineModules;
  });
  return localPipelineModules;
}

function assertRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
}

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertPositiveInteger(value: unknown, label: string): asserts value is number {
  if (!Number.isInteger(value) || (value as number) <= 0) {
    throw new TypeError(`${label} must be a positive integer`);
  }
}

function validateArtifact(artifact: unknown, ids: Set<string>): void {
  assertRecord(artifact, "Corpus artifact");
  assertNonEmptyString(artifact.id, "Corpus artifact id");
  if (ids.has(artifact.id)) {
    throw new TypeError(`Duplicate corpus artifact id: ${artifact.id}`);
  }
  ids.add(artifact.id);
  assertNonEmptyString(artifact.creatorGroupId, `Creator group for ${artifact.id}`);
  if (!CORPUS_SPLITS.has(String(artifact.split))) {
    throw new TypeError(`Unsupported corpus split for ${artifact.id}: ${String(artifact.split)}`);
  }
  assertRecord(artifact.image, `Image metadata for ${artifact.id}`);
  assertPositiveInteger(artifact.image.width, `Image width for ${artifact.id}`);
  assertPositiveInteger(artifact.image.height, `Image height for ${artifact.id}`);
  assertNonEmptyString(artifact.image.relativePath, `Image path for ${artifact.id}`);
  if (typeof artifact.image.sha256 !== "string" || !SHA_256_PATTERN.test(artifact.image.sha256)) {
    throw new TypeError(`Image SHA-256 for ${artifact.id} must be 64 lowercase hex characters`);
  }
  assertRecord(artifact.reference, `Reference annotation for ${artifact.id}`);
  assertRecord(artifact.reference.characterBounds, `Character bounds for ${artifact.id}`);
  assertPositiveInteger(
    artifact.reference.characterBounds.height,
    `Character height for ${artifact.id}`,
  );
  if (!Array.isArray(artifact.reference.joints) || artifact.reference.joints.length === 0) {
    throw new TypeError(`Reference joints for ${artifact.id} must be a non-empty array`);
  }
  const jointNames = new Set<string>();
  for (const joint of artifact.reference.joints) {
    assertRecord(joint, `Reference joint for ${artifact.id}`);
    assertNonEmptyString(joint.name, `Reference joint name for ${artifact.id}`);
    if (jointNames.has(joint.name)) {
      throw new TypeError(`Duplicate reference joint ${joint.name} for ${artifact.id}`);
    }
    jointNames.add(joint.name);
    if (
      typeof joint.x !== "number" ||
      !Number.isFinite(joint.x) ||
      joint.x < 0 ||
      joint.x >= artifact.image.width ||
      typeof joint.y !== "number" ||
      !Number.isFinite(joint.y) ||
      joint.y < 0 ||
      joint.y >= artifact.image.height
    ) {
      throw new TypeError(`Reference joint ${joint.name} lies outside ${artifact.id}`);
    }
  }
  if (!Array.isArray(artifact.reference.faceLabels)) {
    throw new TypeError(`Face labels for ${artifact.id} must be an array`);
  }
  const faceLabels = new Set<string>();
  for (const label of artifact.reference.faceLabels) {
    if (typeof label !== "string" || !FACE_LABELS.has(label) || faceLabels.has(label)) {
      throw new TypeError(`Invalid or duplicate face label for ${artifact.id}: ${String(label)}`);
    }
    faceLabels.add(label);
  }
}

export function validateRealCorpusManifest(value: unknown): RealCorpusManifest {
  assertRecord(value, "Real corpus manifest");
  if (value.corpusVersion !== "1.0.0") {
    throw new TypeError(`Unsupported real corpus version: ${String(value.corpusVersion)}`);
  }
  if (!Array.isArray(value.artifacts) || value.artifacts.length === 0) {
    throw new TypeError("Real corpus artifacts must be a non-empty array");
  }
  const ids = new Set<string>();
  for (const artifact of value.artifacts) {
    validateArtifact(artifact, ids);
  }
  return value as unknown as RealCorpusManifest;
}

export const REAL_DOODLE_CORPUS = validateRealCorpusManifest(corpusJson);

export function corpusArtifactPath(artifact: RealDoodleArtifact): string {
  return resolve(REPOSITORY_ROOT, artifact.image.relativePath);
}

export async function verifyRealCorpusArtifacts(
  artifacts: readonly RealDoodleArtifact[] = REAL_DOODLE_CORPUS.artifacts,
): Promise<void> {
  for (const artifact of artifacts) {
    const path = corpusArtifactPath(artifact);
    const bytes = await readFile(path);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (sha256 !== artifact.image.sha256) {
      throw new TypeError(`SHA-256 mismatch for ${artifact.id}: ${sha256}`);
    }
    const metadata = await sharp(bytes).metadata();
    if (metadata.width !== artifact.image.width || metadata.height !== artifact.image.height) {
      throw new TypeError(
        `Dimensions for ${artifact.id} are ${metadata.width}x${metadata.height}, expected ` +
          `${artifact.image.width}x${artifact.image.height}`,
      );
    }
  }
}

function isFaceFeatureLabel(value: string): value is FaceFeatureLabel {
  return FACE_LABELS.has(value);
}

async function evaluateArtifact(artifact: RealDoodleArtifact): Promise<RealCorpusObservation> {
  const { rig } = await createRealArtifactRig(artifact);
  const joints = rig.skeleton.jointNames.flatMap((name, index) => {
    if (rig.skeleton.enabledFlags[index] !== true) {
      return [];
    }
    const x = rig.skeleton.restPositions[index * 2];
    const y = rig.skeleton.restPositions[index * 2 + 1];
    if (x === undefined || y === undefined) {
      return [];
    }
    return [
      {
        name,
        x,
        y,
        source:
          rig.skeleton.visibility[index] === "inferred"
            ? ("template-fallback" as const)
            : ("measured" as const),
      },
    ];
  });
  const faceLabels = (rig.faceControlRegions ?? [])
    .map((region) => region.name)
    .filter(isFaceFeatureLabel);
  return { artifactId: artifact.id, prediction: { joints, faceLabels } };
}

async function createRealArtifactRig(artifact: RealDoodleArtifact): Promise<{
  readonly artwork: CanonicalArtwork;
  readonly analysis: LocalArtworkAnalysis;
  readonly rig: AutomaticRigResult;
}> {
  const { analyzeArtworkLocally, createAutomaticRig, createCanonicalArtwork } =
    await loadLocalPipelineModules();
  const { data, info } = await sharp(corpusArtifactPath(artifact))
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const artwork = await createCanonicalArtwork({
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data),
  });
  const analysis = analyzeArtworkLocally(artwork);
  return { artwork, analysis, rig: await createAutomaticRig(artwork, analysis) };
}

export async function verifyRealCorpusRigIntegrity(): Promise<readonly RealCorpusRigIntegrity[]> {
  return Promise.all(
    REAL_DOODLE_CORPUS.artifacts.map(async (artifact): Promise<RealCorpusRigIntegrity> => {
      const { artwork, analysis, rig } = await createRealArtifactRig(artifact);
      assertNativeArtifacts(artifact, artwork, rig);
      assertMeshIntegrity(artifact.id, artwork, analysis, rig);
      return {
        artifactId: artifact.id,
        width: artwork.width,
        height: artwork.height,
        vertexCount: rig.mesh.restPositions.length / 2,
        triangleCount: rig.mesh.triangleIndices.length / 3,
      };
    }),
  );
}

function assertNativeArtifacts(
  artifact: RealDoodleArtifact,
  artwork: CanonicalArtwork,
  rig: AutomaticRigResult,
): void {
  if (artwork.width !== artifact.image.width || artwork.height !== artifact.image.height) {
    throw new TypeError(`Rig input dimensions changed for ${artifact.id}`);
  }
  const expectedHash = `sha256:${artwork.sourceHash}`;
  if (
    rig.sourceHash !== expectedHash ||
    rig.artifacts.originalTexture.contentHash !== expectedHash ||
    rig.artifacts.originalTexture.immutable !== true
  ) {
    throw new TypeError(`Original texture identity changed for ${artifact.id}`);
  }
  for (const artifactReference of Object.values(rig.artifacts)) {
    if (artifactReference.width !== artwork.width || artifactReference.height !== artwork.height) {
      throw new TypeError(`Rig artifact dimensions changed for ${artifact.id}`);
    }
  }
}

function assertMeshIntegrity(
  artifactId: string,
  artwork: CanonicalArtwork,
  analysis: LocalArtworkAnalysis,
  rig: AutomaticRigResult,
): void {
  const vertexCount = rig.mesh.restPositions.length / 2;
  const triangleCount = rig.mesh.triangleIndices.length / 3;
  if (
    vertexCount < 3 ||
    rig.mesh.textureUVs.length !== rig.mesh.restPositions.length ||
    !rig.mesh.textureUVs.every((coordinate) => coordinate >= 0 && coordinate <= 1) ||
    !Number.isInteger(triangleCount) ||
    triangleCount < 1 ||
    rig.mesh.bodyGroupPerTriangle.length !== triangleCount ||
    rig.mesh.bodyGroupMembershipsPerVertex?.length !== vertexCount
  ) {
    throw new TypeError(`Invalid support mesh shape for ${artifactId}`);
  }
  for (const memberships of rig.mesh.bodyGroupMembershipsPerVertex ?? []) {
    const total = memberships.reduce((sum, membership) => sum + membership.weight, 0);
    if (memberships.length === 0 || Math.abs(total - 1) > 1e-6) {
      throw new TypeError(`Invalid body-group memberships for ${artifactId}`);
    }
  }
  for (let offset = 0; offset < rig.mesh.triangleIndices.length; offset += 3) {
    const indices = rig.mesh.triangleIndices.slice(offset, offset + 3);
    const points = indices.map(
      (vertexIndex) =>
        [
          rig.mesh.restPositions[vertexIndex * 2] ?? Number.NaN,
          rig.mesh.restPositions[vertexIndex * 2 + 1] ?? Number.NaN,
        ] as const,
    );
    const [a, b, c] = points;
    if (a === undefined || b === undefined || c === undefined) {
      throw new TypeError(`Incomplete support triangle for ${artifactId}`);
    }
    const signedArea = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const centerX = Math.min(artwork.width - 1, Math.max(0, Math.floor((a[0] + b[0] + c[0]) / 3)));
    const centerY = Math.min(artwork.height - 1, Math.max(0, Math.floor((a[1] + b[1] + c[1]) / 3)));
    if (signedArea <= 0 || (analysis.supportMask[centerY * artwork.width + centerX] ?? 0) === 0) {
      throw new TypeError(`Support triangle leaves the mask for ${artifactId}`);
    }
  }
  for (const region of rig.faceControlRegions ?? []) {
    if (
      region.vertexIndices.length === 0 ||
      region.vertexIndices.some((vertexIndex) => vertexIndex < 0 || vertexIndex >= vertexCount)
    ) {
      throw new TypeError(`Invalid face-region vertex for ${artifactId}`);
    }
  }
}

export async function runRealCorpusEvaluation(): Promise<RealCorpusReport> {
  await verifyRealCorpusArtifacts();
  const observations = await Promise.all(REAL_DOODLE_CORPUS.artifacts.map(evaluateArtifact));
  return buildRealCorpusReport({
    label: "Doodle Life licensed real-doodle evaluation",
    candidateLabel: "deterministic-local-heuristic",
    pckThreshold: 0.1,
    artifacts: REAL_DOODLE_CORPUS.artifacts,
    observations,
  });
}
