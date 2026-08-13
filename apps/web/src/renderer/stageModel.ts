import {
  assertMotionCompatible,
  type FaceControlRegion,
  JOINT_MOTION_FORMAT_VERSION,
  type JointMotionClip,
  type RigArtifact,
  type VersionedMotionClip,
} from "@doodle-life/rig-format";
import { createRigBodyGroupDepth } from "../puppet/motionLibrary";

export type ArmLayerMode = "automatic" | "behind" | "front";
export type MouthExpression = "neutral" | "happy" | "frown";

export const STAGE_SOURCE_FIT_RATIO = 0.68;
export const MOUTH_VOICE_OPEN_SCALE_FACTOR = 0.65;
export const ARM_LAYER_OVERRIDE_DEPTH = 1_000;
export const UNLISTED_BODY_GROUP_DEPTH = -ARM_LAYER_OVERRIDE_DEPTH - 1;
export const FACE_LAYER_DEPTH_OFFSET = 0.5;
export const MOTION_CROSS_FADE_DURATION_MS = 180;
export const MESH_DEBUG_BODY_GROUP_STYLES = [
  { bodyGroup: "head", label: "Head", color: 0xe14f83, cssColor: "#e14f83" },
  { bodyGroup: "torso", label: "Torso", color: 0x15a17a, cssColor: "#15a17a" },
  { bodyGroup: "left-arm", label: "Left arm", color: 0x2f80ed, cssColor: "#2f80ed" },
  { bodyGroup: "right-arm", label: "Right arm", color: 0xf2994a, cssColor: "#f2994a" },
  { bodyGroup: "left-leg", label: "Left leg", color: 0x9b51e0, cssColor: "#9b51e0" },
  { bodyGroup: "right-leg", label: "Right leg", color: 0xeb5757, cssColor: "#eb5757" },
] as const;
const UNKNOWN_MESH_DEBUG_BODY_GROUP_COLOR = 0x718096;

export function resolveMeshDebugBodyGroupColor(bodyGroup: string): number {
  return (
    MESH_DEBUG_BODY_GROUP_STYLES.find((candidate) => candidate.bodyGroup === bodyGroup)?.color ??
    UNKNOWN_MESH_DEBUG_BODY_GROUP_COLOR
  );
}

export interface StageLayerOverrides {
  readonly leftArm: ArmLayerMode;
  readonly rightArm: ArmLayerMode;
}

export type StageShape = "none" | "star" | "sun";

export interface StageSceneTransform {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly rotationDegrees: number;
}

export interface StageBackdropTransform {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface StageDiagnostics {
  readonly sourceHash: string;
  readonly rigFormatVersion: string;
  readonly motionFormatVersion: string;
  readonly clip: string;
  readonly renderer: string;
  readonly state: "paused" | "playing";
  readonly sourcePixelContract: "originalTexture × visualMask";
  readonly supportMaskRendered: false;
  readonly currentTimeMs: number;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly blinkConfigured: boolean;
  readonly blinkLevel: number;
  readonly blinkCycleDurationMs: number;
  readonly blinkStartsMs: readonly number[];
}

export interface PlaybackClock {
  readonly clipId: string;
  readonly accumulatedMs: number;
  readonly runningSinceMs: number | null;
}

export interface PlaybackClockSample {
  readonly clock: PlaybackClock;
  readonly timeMs: number;
}

export interface VoiceDeformation {
  readonly mode: "body" | "mouth" | "none";
}

export interface BlinkDeformation {
  readonly mode: "eyes" | "none";
  readonly level: number;
}

export interface FacePose {
  readonly x: number;
  readonly y: number;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
}

export interface FaceLayerTransform {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

export interface BodyVoiceTransform {
  readonly scaleX: number;
  readonly scaleY: number;
  readonly yOffset: number;
}

export interface BlinkCycle {
  readonly startsMs: readonly number[];
  readonly durationMs: number;
}

export interface BlinkPlayback {
  readonly sourceHash: string;
  readonly clock: PlaybackClock;
  readonly cycleIndex: number;
  readonly cycleStartedAtMs: number;
  readonly cycle: BlinkCycle;
}

export interface BlinkPlaybackSample {
  readonly playback: BlinkPlayback;
  readonly timeMs: number;
  readonly level: number;
}

export function deformMouthPlane(
  restPositions: Float32Array,
  width: number,
  height: number,
  expression: MouthExpression,
  voiceLevel: number,
): Float32Array {
  const deformed = new Float32Array(restPositions);
  const centerX = width / 2;
  const centerY = height / 2;
  const halfWidth = Math.max(1, width / 2);
  const level = Math.max(0, Math.min(1, voiceLevel));
  const openScale = 1 + level * MOUTH_VOICE_OPEN_SCALE_FACTOR;
  const expressionDirection = expression === "happy" ? 1 : expression === "frown" ? -1 : 0;
  const curveMagnitude = Math.max(1.5, Math.min(10, height * 0.45 + width * 0.06));

  for (let index = 0; index < deformed.length; index += 2) {
    const x = restPositions[index] ?? centerX;
    const y = restPositions[index + 1] ?? centerY;
    const normalizedX = Math.max(-1, Math.min(1, (x - centerX) / halfWidth));
    const curve = expressionDirection * (1 - normalizedX * normalizedX) * curveMagnitude;
    deformed[index] = x;
    deformed[index + 1] = centerY + (y - centerY) * openScale + curve;
  }
  return deformed;
}

export const BLINK_TIMING = {
  minimumGapMs: 2_400,
  maximumGapMs: 5_800,
  closingMs: 80,
  holdMs: 50,
  openingMs: 130,
  blinksPerCycle: 8,
} as const;

export const BLINK_CLOSE_FACTOR = 0.92;

export function resolveBodyVoiceTransform(
  mode: VoiceDeformation["mode"],
  voiceLevel: number,
): BodyVoiceTransform {
  const level = mode === "body" ? Math.max(0, Math.min(1, voiceLevel)) : 0;
  return {
    scaleX: 1 + level * 0.018,
    scaleY: 1 - level * 0.028,
    yOffset: level === 0 ? 0 : -level * 7,
  };
}

export function resolveFacePose(
  rig: RigArtifact,
  region: FaceControlRegion,
  vertexPositions: ArrayLike<number>,
  anchorX: number,
  anchorY: number,
): FacePose {
  const restPositions = rig.mesh.restPositions;
  let count = 0;
  let restCenterX = 0;
  let restCenterY = 0;
  let currentCenterX = 0;
  let currentCenterY = 0;
  for (const index of region.vertexIndices) {
    const coordinateIndex = index * 2;
    const restX = restPositions[coordinateIndex];
    const restY = restPositions[coordinateIndex + 1];
    const currentX = vertexPositions[coordinateIndex];
    const currentY = vertexPositions[coordinateIndex + 1];
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      restX === undefined ||
      restY === undefined ||
      currentX === undefined ||
      currentY === undefined ||
      !Number.isFinite(restX) ||
      !Number.isFinite(restY) ||
      !Number.isFinite(currentX) ||
      !Number.isFinite(currentY)
    ) {
      continue;
    }
    restCenterX += restX;
    restCenterY += restY;
    currentCenterX += currentX;
    currentCenterY += currentY;
    count += 1;
  }
  const safeAnchorX = Number.isFinite(anchorX) ? anchorX : 0;
  const safeAnchorY = Number.isFinite(anchorY) ? anchorY : 0;
  if (count === 0) {
    return {
      x: safeAnchorX,
      y: safeAnchorY,
      a: 1,
      b: 0,
      c: 0,
      d: 1,
    };
  }
  restCenterX /= count;
  restCenterY /= count;
  currentCenterX /= count;
  currentCenterY /= count;

  let restXX = 0;
  let restXY = 0;
  let restYY = 0;
  let currentXRestX = 0;
  let currentXRestY = 0;
  let currentYRestX = 0;
  let currentYRestY = 0;
  let dot = 0;
  let cross = 0;
  let restMagnitude = 0;
  for (const index of region.vertexIndices) {
    const coordinateIndex = index * 2;
    const sourceRestX = restPositions[coordinateIndex];
    const sourceRestY = restPositions[coordinateIndex + 1];
    const sourceCurrentX = vertexPositions[coordinateIndex];
    const sourceCurrentY = vertexPositions[coordinateIndex + 1];
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      sourceRestX === undefined ||
      sourceRestY === undefined ||
      sourceCurrentX === undefined ||
      sourceCurrentY === undefined ||
      !Number.isFinite(sourceRestX) ||
      !Number.isFinite(sourceRestY) ||
      !Number.isFinite(sourceCurrentX) ||
      !Number.isFinite(sourceCurrentY)
    ) {
      continue;
    }
    const restX = sourceRestX - restCenterX;
    const restY = sourceRestY - restCenterY;
    const currentX = sourceCurrentX - currentCenterX;
    const currentY = sourceCurrentY - currentCenterY;
    restXX += restX * restX;
    restXY += restX * restY;
    restYY += restY * restY;
    currentXRestX += currentX * restX;
    currentXRestY += currentX * restY;
    currentYRestX += currentY * restX;
    currentYRestY += currentY * restY;
    dot += restX * currentX + restY * currentY;
    cross += restX * currentY - restY * currentX;
    restMagnitude += restX * restX + restY * restY;
  }
  const rotation = restMagnitude > 1e-6 ? Math.atan2(cross, dot) : 0;
  const scale = restMagnitude > 1e-6 ? Math.hypot(dot, cross) / restMagnitude : 1;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  let a = scale * cosine;
  let b = scale * sine;
  let c = -scale * sine;
  let d = scale * cosine;
  const determinant = restXX * restYY - restXY * restXY;
  const spread = restXX + restYY;
  const determinantTolerance = Math.max(1, spread * spread) * 1e-8;
  if (Math.abs(determinant) > determinantTolerance) {
    const nextA = (currentXRestX * restYY - currentXRestY * restXY) / determinant;
    const nextC = (currentXRestY * restXX - currentXRestX * restXY) / determinant;
    const nextB = (currentYRestX * restYY - currentYRestY * restXY) / determinant;
    const nextD = (currentYRestY * restXX - currentYRestX * restXY) / determinant;
    if ([nextA, nextB, nextC, nextD].every(Number.isFinite)) {
      a = nextA;
      b = nextB;
      c = nextC;
      d = nextD;
    }
  }
  a = Object.is(a, -0) ? 0 : a;
  b = Object.is(b, -0) ? 0 : b;
  c = Object.is(c, -0) ? 0 : c;
  d = Object.is(d, -0) ? 0 : d;
  const offsetX = safeAnchorX - restCenterX;
  const offsetY = safeAnchorY - restCenterY;
  return {
    x: currentCenterX + a * offsetX + c * offsetY,
    y: currentCenterY + b * offsetX + d * offsetY,
    a,
    b,
    c,
    d,
  };
}

export function composeFaceLayerTransform(
  pose: FacePose,
  localScaleX = 1,
  localScaleY = 1,
  output: FaceLayerTransform = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
  localAnchorX = 0,
  localAnchorY = 0,
): FaceLayerTransform {
  const scaleX = Number.isFinite(localScaleX) ? localScaleX : 1;
  const scaleY = Number.isFinite(localScaleY) ? localScaleY : 1;
  output.a = pose.a * scaleX;
  output.b = pose.b * scaleX;
  output.c = pose.c * scaleY;
  output.d = pose.d * scaleY;
  const anchorX = Number.isFinite(localAnchorX) ? localAnchorX : 0;
  const anchorY = Number.isFinite(localAnchorY) ? localAnchorY : 0;
  output.tx = pose.x - output.a * anchorX - output.c * anchorY;
  output.ty = pose.y - output.b * anchorX - output.d * anchorY;
  return output;
}

export interface SkeletonJointBinding {
  readonly jointIndex: number;
  readonly vertexIndices: readonly [number, number, number];
  readonly weights: readonly [number, number, number];
}

export function isJointMotionClip(clip: VersionedMotionClip): clip is JointMotionClip {
  return clip.motionFormatVersion === JOINT_MOTION_FORMAT_VERSION;
}

export function assertStageMotionCompatible(rig: RigArtifact, clip: VersionedMotionClip): void {
  if (!isJointMotionClip(clip)) {
    assertMotionCompatible(clip, rig);
    return;
  }
  const rigJointNames = new Set(rig.skeleton.jointNames);
  if (!clip.jointNames.some((name) => rigJointNames.has(name))) {
    throw new RangeError("Joint motion clip must share at least one joint with the target rig.");
  }
  for (const contact of clip.footContacts) {
    if (!rigJointNames.has(contact.jointName)) {
      throw new RangeError(`Foot contact ${contact.jointName} is missing from the target rig.`);
    }
  }
}

export interface TriangleGroup {
  readonly name: string;
  readonly indices: Uint32Array;
}

export function createPlaybackClock(clipId: string): PlaybackClock {
  return { clipId, accumulatedMs: 0, runningSinceMs: null };
}

export function samplePlaybackClock(
  clock: PlaybackClock,
  clipId: string,
  playing: boolean,
  nowMs: number,
): PlaybackClockSample {
  if (!Number.isFinite(nowMs)) {
    throw new TypeError("Playback clock time must be finite.");
  }

  if (clock.clipId !== clipId) {
    const reset = {
      clipId,
      accumulatedMs: 0,
      runningSinceMs: playing ? nowMs : null,
    };
    return { clock: reset, timeMs: 0 };
  }

  if (playing) {
    if (clock.runningSinceMs === null) {
      const started = { ...clock, runningSinceMs: nowMs };
      return { clock: started, timeMs: clock.accumulatedMs };
    }
    return {
      clock,
      timeMs: clock.accumulatedMs + Math.max(0, nowMs - clock.runningSinceMs),
    };
  }

  if (clock.runningSinceMs === null) {
    return { clock, timeMs: clock.accumulatedMs };
  }
  const accumulatedMs = clock.accumulatedMs + Math.max(0, nowMs - clock.runningSinceMs);
  return {
    clock: { ...clock, accumulatedMs, runningSinceMs: null },
    timeMs: accumulatedMs,
  };
}

export function blendMotionTransition(
  fromVertexPositions: ArrayLike<number>,
  targetVertexPositions: Float32Array,
  fromRootTranslation: ArrayLike<number>,
  targetRootTranslation: ArrayLike<number>,
  elapsedMs: number,
  outputRootTranslation: Float32Array,
): number {
  if (fromVertexPositions.length !== targetVertexPositions.length) {
    throw new RangeError("Motion transition vertex buffers must have matching lengths.");
  }
  if (fromRootTranslation.length < 2 || targetRootTranslation.length < 2) {
    throw new RangeError("Motion transition root translations must contain x and y values.");
  }
  if (outputRootTranslation.length < 2) {
    throw new RangeError("Motion transition output root translation must contain x and y values.");
  }
  const progress = smoothStep(elapsedMs / MOTION_CROSS_FADE_DURATION_MS);
  for (let index = 0; index < targetVertexPositions.length; index += 1) {
    const from = fromVertexPositions[index] ?? 0;
    const target = targetVertexPositions[index] ?? 0;
    targetVertexPositions[index] = from + (target - from) * progress;
  }
  for (let index = 0; index < 2; index += 1) {
    const from = fromRootTranslation[index] ?? 0;
    const target = targetRootTranslation[index] ?? 0;
    outputRootTranslation[index] = from + (target - from) * progress;
  }
  return progress;
}

export function blendJointMotionTransition(
  fromRotations: Float32Array,
  targetRotations: Float32Array,
  fromRootTranslation: Float32Array,
  targetRootTranslation: Float32Array,
  elapsedMs: number,
  outputRootTranslation: Float32Array,
): number {
  if (fromRotations.length !== targetRotations.length) {
    throw new RangeError("Motion transition joint buffers must have matching lengths.");
  }
  if (
    fromRootTranslation.length !== 2 ||
    targetRootTranslation.length !== 2 ||
    outputRootTranslation.length !== 2
  ) {
    throw new RangeError("Motion transition root translations must contain x and y values.");
  }
  const progress = smoothStep(elapsedMs / MOTION_CROSS_FADE_DURATION_MS);
  for (let index = 0; index < targetRotations.length; index += 1) {
    const from = fromRotations[index] ?? 0;
    const target = targetRotations[index] ?? 0;
    targetRotations[index] = from + shortestAngleDelta(from, target) * progress;
  }
  for (let index = 0; index < 2; index += 1) {
    const from = fromRootTranslation[index] ?? 0;
    const target = targetRootTranslation[index] ?? 0;
    outputRootTranslation[index] = from + (target - from) * progress;
  }
  return progress;
}

function shortestAngleDelta(from: number, target: number): number {
  const fullTurn = Math.PI * 2;
  return ((((target - from + Math.PI) % fullTurn) + fullTurn) % fullTurn) - Math.PI;
}

export function applyVoiceDeformation(rig: RigArtifact, voiceLevel: number): VoiceDeformation {
  const level = Math.max(0, Math.min(1, voiceLevel));
  if (level === 0) {
    return { mode: "none" };
  }

  const mouth = rig.faceControlRegions?.find((region) => region.name === "mouth");
  if (mouth === undefined || mouth.vertexIndices.length === 0) {
    return { mode: "body" };
  }

  const validIndices = mouth.vertexIndices.filter(
    (index) =>
      Number.isInteger(index) && index >= 0 && index * 2 + 1 < rig.mesh.restPositions.length,
  );
  if (validIndices.length === 0) {
    return { mode: "body" };
  }
  return { mode: "mouth" };
}

function blinkDurationMs(): number {
  return BLINK_TIMING.closingMs + BLINK_TIMING.holdMs + BLINK_TIMING.openingMs;
}

function sourceSeed(sourceHash: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < sourceHash.length; index += 1) {
    hash ^= sourceHash.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

function seededUnit(seed: number, index: number): number {
  let value = seed ^ Math.imul(index + 1, -1_640_531_527);
  value = Math.imul(value ^ (value >>> 16), -2_048_142_035);
  value = Math.imul(value ^ (value >>> 13), -1_028_477_389);
  return ((value ^ (value >>> 16)) >>> 0) / 4_294_967_296;
}

export function createBlinkCycle(sourceHash: string, cycleIndex = 0): BlinkCycle {
  if (!Number.isInteger(cycleIndex) || cycleIndex < 0) {
    throw new RangeError("Blink cycle index must be a non-negative integer.");
  }
  const seed = sourceSeed(sourceHash) ^ Math.imul(cycleIndex, -1_640_531_527);
  const startsMs: number[] = [];
  const duration = blinkDurationMs();
  let cursorMs = 0;
  for (let blinkIndex = 0; blinkIndex < BLINK_TIMING.blinksPerCycle; blinkIndex += 1) {
    const gapMs = Math.round(
      BLINK_TIMING.minimumGapMs +
        seededUnit(seed, blinkIndex) * (BLINK_TIMING.maximumGapMs - BLINK_TIMING.minimumGapMs),
    );
    cursorMs += gapMs;
    startsMs.push(cursorMs);
    cursorMs += duration;
  }
  return { startsMs, durationMs: cursorMs };
}

function smoothStep(progress: number): number {
  const clamped = Math.max(0, Math.min(1, progress));
  return clamped * clamped * (3 - 2 * clamped);
}

export function sampleBlinkLevel(cycle: BlinkCycle, timeMs: number): number {
  if (!Number.isFinite(timeMs) || timeMs < 0 || timeMs >= cycle.durationMs) {
    return 0;
  }
  const totalBlinkMs = blinkDurationMs();
  for (const startMs of cycle.startsMs) {
    const elapsedMs = timeMs - startMs;
    if (elapsedMs < 0 || elapsedMs >= totalBlinkMs) {
      continue;
    }
    if (elapsedMs < BLINK_TIMING.closingMs) {
      return smoothStep(elapsedMs / BLINK_TIMING.closingMs);
    }
    const openingStartMs = BLINK_TIMING.closingMs + BLINK_TIMING.holdMs;
    if (elapsedMs < openingStartMs) {
      return 1;
    }
    return 1 - smoothStep((elapsedMs - openingStartMs) / BLINK_TIMING.openingMs);
  }
  return 0;
}

export function createBlinkPlayback(sourceHash: string): BlinkPlayback {
  return {
    sourceHash,
    clock: createPlaybackClock(sourceHash),
    cycleIndex: 0,
    cycleStartedAtMs: 0,
    cycle: createBlinkCycle(sourceHash),
  };
}

export function sampleBlinkPlayback(
  playback: BlinkPlayback,
  sourceHash: string,
  playing: boolean,
  nowMs: number,
  deterministicTimeMs?: number,
): BlinkPlaybackSample {
  let current = playback.sourceHash === sourceHash ? playback : createBlinkPlayback(sourceHash);
  const clockSample = samplePlaybackClock(current.clock, sourceHash, playing, nowMs);
  const timeMs = deterministicTimeMs ?? clockSample.timeMs;
  if (!Number.isFinite(timeMs) || timeMs < 0) {
    throw new RangeError("Blink playback time must be a non-negative finite number.");
  }
  if (timeMs < current.cycleStartedAtMs) {
    current = createBlinkPlayback(sourceHash);
  }
  let cycleIndex = current.cycleIndex;
  let cycleStartedAtMs = current.cycleStartedAtMs;
  let cycle = current.cycle;
  while (timeMs >= cycleStartedAtMs + cycle.durationMs) {
    cycleStartedAtMs += cycle.durationMs;
    cycleIndex += 1;
    cycle = createBlinkCycle(sourceHash, cycleIndex);
  }
  const next = {
    sourceHash,
    clock: clockSample.clock,
    cycleIndex,
    cycleStartedAtMs,
    cycle,
  };
  return {
    playback: next,
    timeMs,
    level: sampleBlinkLevel(cycle, timeMs - cycleStartedAtMs),
  };
}

export function applyBlinkDeformation(rig: RigArtifact, blinkLevel: number): BlinkDeformation {
  const level = Math.max(0, Math.min(1, blinkLevel));
  if (level === 0) {
    return { mode: "none", level: 0 };
  }

  const eyeRegions =
    rig.faceControlRegions?.filter(
      (region) => region.name === "left-eye" || region.name === "right-eye",
    ) ?? [];
  const mouthIndices = new Set(
    rig.faceControlRegions?.find((region) => region.name === "mouth")?.vertexIndices ?? [],
  );
  const hasBlinkRegion = eyeRegions.some((region) =>
    region.vertexIndices.some(
      (index) =>
        Number.isInteger(index) &&
        index >= 0 &&
        index * 2 + 1 < rig.mesh.restPositions.length &&
        !mouthIndices.has(index),
    ),
  );
  return hasBlinkRegion ? { mode: "eyes", level } : { mode: "none", level: 0 };
}

function barycentricWeights(
  pointX: number,
  pointY: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): readonly [number, number, number] | null {
  const denominator = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(denominator) < 1e-8) {
    return null;
  }
  const a = ((by - cy) * (pointX - cx) + (cx - bx) * (pointY - cy)) / denominator;
  const b = ((cy - ay) * (pointX - cx) + (ax - cx) * (pointY - cy)) / denominator;
  return [a, b, 1 - a - b];
}

export function bindSkeletonToMesh(rig: RigArtifact): readonly SkeletonJointBinding[] {
  const rest = rig.mesh.restPositions;
  const triangles = rig.mesh.triangleIndices;
  const vertexCount = rest.length / 2;
  return rig.skeleton.jointNames.map((_, jointIndex) => {
    const jointX = rig.skeleton.restPositions[jointIndex * 2] ?? 0;
    const jointY = rig.skeleton.restPositions[jointIndex * 2 + 1] ?? 0;
    let nearestVertex = 0;
    let nearestDistanceSquared = Number.POSITIVE_INFINITY;
    for (let vertexIndex = 0; vertexIndex < vertexCount; vertexIndex += 1) {
      const dx = (rest[vertexIndex * 2] ?? 0) - jointX;
      const dy = (rest[vertexIndex * 2 + 1] ?? 0) - jointY;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared < nearestDistanceSquared) {
        nearestDistanceSquared = distanceSquared;
        nearestVertex = vertexIndex;
      }
    }
    if (nearestDistanceSquared < 1e-8) {
      return {
        jointIndex,
        vertexIndices: [nearestVertex, nearestVertex, nearestVertex],
        weights: [1, 0, 0],
      };
    }

    let bestBinding: SkeletonJointBinding | null = null;
    let bestInteriorMargin = Number.NEGATIVE_INFINITY;
    for (let offset = 0; offset < triangles.length; offset += 3) {
      const a = triangles[offset];
      const b = triangles[offset + 1];
      const c = triangles[offset + 2];
      if (a === undefined || b === undefined || c === undefined) {
        continue;
      }
      const weights = barycentricWeights(
        jointX,
        jointY,
        rest[a * 2] ?? 0,
        rest[a * 2 + 1] ?? 0,
        rest[b * 2] ?? 0,
        rest[b * 2 + 1] ?? 0,
        rest[c * 2] ?? 0,
        rest[c * 2 + 1] ?? 0,
      );
      if (weights === null) {
        continue;
      }
      const interiorMargin = Math.min(...weights);
      if (interiorMargin >= -1e-6 && interiorMargin > bestInteriorMargin) {
        bestBinding = { jointIndex, vertexIndices: [a, b, c], weights };
        bestInteriorMargin = interiorMargin;
      }
    }
    return (
      bestBinding ?? {
        jointIndex,
        vertexIndices: [nearestVertex, nearestVertex, nearestVertex],
        weights: [1, 0, 0],
      }
    );
  });
}

export function resolveSkeletonJointPositions(
  bindings: readonly SkeletonJointBinding[],
  vertexPositions: ArrayLike<number>,
): readonly number[] {
  return bindings.flatMap((binding) => {
    const [a, b, c] = binding.vertexIndices;
    const [wa, wb, wc] = binding.weights;
    const coordinates = [a, b, c].flatMap((vertexIndex) => {
      const x = vertexPositions[vertexIndex * 2];
      const y = vertexPositions[vertexIndex * 2 + 1];
      if (x === undefined || y === undefined) {
        throw new RangeError(`Skeleton binding references missing mesh vertex ${vertexIndex}.`);
      }
      return [x, y];
    });
    return [
      (coordinates[0] ?? 0) * wa + (coordinates[2] ?? 0) * wb + (coordinates[4] ?? 0) * wc,
      (coordinates[1] ?? 0) * wa + (coordinates[3] ?? 0) * wb + (coordinates[5] ?? 0) * wc,
    ];
  });
}

export function resolveSkeletonDebugJointPositions(
  visible: boolean,
  bindings: readonly SkeletonJointBinding[],
  vertexPositions: ArrayLike<number>,
): readonly number[] | undefined {
  return visible ? resolveSkeletonJointPositions(bindings, vertexPositions) : undefined;
}

export function groupRigTriangles(rig: RigArtifact): readonly TriangleGroup[] {
  const grouped = new Map<string, number[]>();
  for (
    let triangleIndex = 0;
    triangleIndex < rig.mesh.bodyGroupPerTriangle.length;
    triangleIndex += 1
  ) {
    const group = rig.mesh.bodyGroupPerTriangle[triangleIndex];
    if (group === undefined) {
      continue;
    }
    const groupIndices = grouped.get(group) ?? [];
    const offset = triangleIndex * 3;
    const a = rig.mesh.triangleIndices[offset];
    const b = rig.mesh.triangleIndices[offset + 1];
    const c = rig.mesh.triangleIndices[offset + 2];
    if (a !== undefined && b !== undefined && c !== undefined) {
      groupIndices.push(a, b, c);
      grouped.set(group, groupIndices);
    }
  }

  return Array.from(grouped, ([name, indices]) => ({ name, indices: new Uint32Array(indices) }));
}

export type BodyGroupDepthLookup = ReadonlyMap<string, number>;

export function createBodyGroupDepthLookup(
  clip: VersionedMotionClip,
  rig?: RigArtifact,
): BodyGroupDepthLookup {
  const entries = rig === undefined ? clip.bodyGroupDepth : createRigBodyGroupDepth(rig);
  return new Map(entries.map((entry) => [entry.bodyGroup, entry.depth]));
}

export function resolveBodyGroupDepth(
  depthByBodyGroup: BodyGroupDepthLookup,
  group: string,
  overrides: StageLayerOverrides,
): number {
  if (group === "left-arm" && overrides.leftArm !== "automatic") {
    return overrides.leftArm === "front" ? ARM_LAYER_OVERRIDE_DEPTH : -ARM_LAYER_OVERRIDE_DEPTH;
  }
  if (group === "right-arm" && overrides.rightArm !== "automatic") {
    return overrides.rightArm === "front" ? ARM_LAYER_OVERRIDE_DEPTH : -ARM_LAYER_OVERRIDE_DEPTH;
  }
  return depthByBodyGroup.get(group) ?? UNLISTED_BODY_GROUP_DEPTH;
}

export function resolveFaceLayerDepth(
  depthByBodyGroup: BodyGroupDepthLookup,
  overrides: StageLayerOverrides,
): number {
  const presentFaceGroups = ["head", "left-arm", "right-arm"].filter((group) =>
    depthByBodyGroup.has(group),
  );
  const frontmostDepth = presentFaceGroups.reduce(
    (depth, group) => Math.max(depth, resolveBodyGroupDepth(depthByBodyGroup, group, overrides)),
    UNLISTED_BODY_GROUP_DEPTH,
  );
  return frontmostDepth + FACE_LAYER_DEPTH_OFFSET;
}

export interface WritableVertexPositionBuffer {
  readonly data: {
    set(values: ArrayLike<number>): void;
  };
  update(): void;
}

export function uploadSampledVertexPositions(
  buffer: WritableVertexPositionBuffer,
  vertexPositions: ArrayLike<number>,
): void {
  buffer.data.set(vertexPositions);
  buffer.update();
}

export function createStageDiagnostics(
  rig: RigArtifact,
  clip: VersionedMotionClip,
  renderer: string,
  playing: boolean,
  currentTimeMs: number,
  blinkLevel = 0,
  blinkCycle = createBlinkCycle(rig.sourceHash),
): StageDiagnostics {
  return {
    sourceHash: rig.sourceHash,
    rigFormatVersion: rig.rigFormatVersion,
    motionFormatVersion: clip.motionFormatVersion,
    clip: clip.id,
    renderer,
    state: playing ? "playing" : "paused",
    sourcePixelContract: "originalTexture × visualMask",
    supportMaskRendered: false,
    currentTimeMs: Math.round(currentTimeMs),
    vertexCount: rig.mesh.restPositions.length / 2,
    triangleCount: rig.mesh.triangleIndices.length / 3,
    blinkConfigured:
      rig.faceControlRegions?.some(
        (region) =>
          (region.name === "left-eye" || region.name === "right-eye") &&
          region.vertexIndices.length > 0,
      ) ?? false,
    blinkLevel,
    blinkCycleDurationMs: blinkCycle.durationMs,
    blinkStartsMs: blinkCycle.startsMs,
  };
}
