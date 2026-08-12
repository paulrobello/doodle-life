import { assertMotionCompatible, type MotionClip, type RigArtifact } from "@doodle-life/rig-format";

export type ArmLayerMode = "automatic" | "behind" | "front";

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
  readonly vertexPositions: readonly number[];
  readonly mode: "body" | "mouth" | "none";
}

export function assertStageMotionCompatible(rig: RigArtifact, clip: MotionClip): void {
  assertMotionCompatible(clip, rig);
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

export function applyVoiceDeformation(
  rig: RigArtifact,
  vertexPositions: readonly number[],
  voiceLevel: number,
): VoiceDeformation {
  const level = Math.max(0, Math.min(1, voiceLevel));
  if (level === 0) {
    return { vertexPositions, mode: "none" };
  }

  const mouth = rig.faceControlRegions?.find((region) => region.name === "mouth");
  if (mouth === undefined || mouth.vertexIndices.length === 0) {
    return { vertexPositions, mode: "body" };
  }

  const validIndices = mouth.vertexIndices.filter(
    (index) => Number.isInteger(index) && index >= 0 && index * 2 + 1 < vertexPositions.length,
  );
  if (validIndices.length === 0) {
    return { vertexPositions, mode: "body" };
  }
  const centerY =
    validIndices.reduce((sum, index) => sum + (vertexPositions[index * 2 + 1] ?? 0), 0) /
    validIndices.length;
  const verticalScale = 1 + level * 0.14;
  const deformed = [...vertexPositions];
  for (const index of validIndices) {
    const yOffset = (vertexPositions[index * 2 + 1] ?? centerY) - centerY;
    deformed[index * 2 + 1] = centerY + yOffset * verticalScale;
  }
  return { vertexPositions: deformed, mode: "mouth" };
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

export function resolveBodyGroupDepth(
  clip: MotionClip,
  group: string,
  overrides: StageLayerOverrides,
): number {
  if (group === "left-arm" && overrides.leftArm !== "automatic") {
    return overrides.leftArm === "front" ? 1_000 : -1_000;
  }
  if (group === "right-arm" && overrides.rightArm !== "automatic") {
    return overrides.rightArm === "front" ? 1_000 : -1_000;
  }
  return clip.bodyGroupDepth.find((entry) => entry.bodyGroup === group)?.depth ?? 0;
}

export function createStageDiagnostics(
  rig: RigArtifact,
  clip: MotionClip,
  renderer: string,
  playing: boolean,
  currentTimeMs: number,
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
  };
}
