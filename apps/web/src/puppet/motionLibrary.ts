import {
  assertMotionCompatible,
  deepFreezeContract,
  type FootContact,
  MOTION_FORMAT_VERSION,
  type MotionClip,
  type MotionFrame,
  parseMotionClip,
  parseRigArtifact,
  type RigArtifact,
} from "@doodle-life/rig-format";

export const CURATED_MOTION_IDS = [
  "idle",
  "walk",
  "run",
  "wave",
  "jump",
  "happy-dance",
  "surprise",
  "bow",
  "sway",
  "rest",
] as const;

export type CuratedMotionId = (typeof CURATED_MOTION_IDS)[number];

export type CuratedMotionLibrary = readonly [
  MotionClip,
  MotionClip,
  MotionClip,
  MotionClip,
  MotionClip,
  MotionClip,
  MotionClip,
  MotionClip,
  MotionClip,
  MotionClip,
];

interface MotionSpecification {
  readonly name: string;
  readonly durationMs: number;
  readonly loop: boolean;
}

interface NormalizedPose {
  readonly globalX?: number;
  readonly globalY?: number;
  readonly lean?: number;
  readonly scaleX?: number;
  readonly scaleY?: number;
  readonly rootX?: number;
  readonly rootY?: number;
  readonly groupOffsets?: Readonly<Record<string, readonly [number, number]>>;
}

const SPECIFICATIONS: Readonly<Record<CuratedMotionId, MotionSpecification>> = {
  idle: { name: "Idle", durationMs: 2000, loop: true },
  walk: { name: "Walk", durationMs: 1200, loop: true },
  run: { name: "Run", durationMs: 800, loop: true },
  wave: { name: "Wave", durationMs: 1600, loop: true },
  jump: { name: "Jump", durationMs: 1200, loop: false },
  "happy-dance": { name: "Happy dance", durationMs: 1600, loop: true },
  surprise: { name: "Surprise", durationMs: 1000, loop: false },
  bow: { name: "Bow", durationMs: 1400, loop: false },
  sway: { name: "Sway", durationMs: 2400, loop: true },
  rest: { name: "Rest", durationMs: 2800, loop: true },
};

const FRAME_PHASES = [0, 0.25, 0.5, 0.75, 1] as const;
const DEPTH_PRIORITY = ["left-leg", "right-leg", "torso", "head", "left-arm", "right-arm"] as const;

/** Bakes ten deterministic geometry-only motion tracks for one validated rig. */
export function createCuratedMotionLibrary(rig: RigArtifact): CuratedMotionLibrary {
  const validatedRig = parseRigArtifact(rig);
  return deepFreezeContract([
    createMotionClip("idle", validatedRig),
    createMotionClip("walk", validatedRig),
    createMotionClip("run", validatedRig),
    createMotionClip("wave", validatedRig),
    createMotionClip("jump", validatedRig),
    createMotionClip("happy-dance", validatedRig),
    createMotionClip("surprise", validatedRig),
    createMotionClip("bow", validatedRig),
    createMotionClip("sway", validatedRig),
    createMotionClip("rest", validatedRig),
  ]);
}

function createMotionClip(id: CuratedMotionId, rig: RigArtifact): MotionClip {
  const specification = SPECIFICATIONS[id];
  const vertexCount = rig.mesh.restPositions.length / 2;
  const vertexGroups = inferVertexGroups(rig, vertexCount);
  const bounds = meshBounds(rig.mesh.restPositions);
  const frames = FRAME_PHASES.map((phase): MotionFrame => {
    const pose = poseFor(id, phase);
    return {
      timeMs: specification.durationMs * phase,
      vertexPositions:
        phase === 0 ? rig.mesh.restPositions : applyPose(rig, vertexGroups, bounds, pose),
      rootTranslation: [(pose.rootX ?? 0) * bounds.width, (pose.rootY ?? 0) * bounds.height],
    };
  });

  const candidate = parseMotionClip({
    motionFormatVersion: MOTION_FORMAT_VERSION,
    id,
    name: specification.name,
    provenance: {
      kind: "curated-motion",
      description:
        "Curated deterministic geometry-only vertex track baked from this rig's rest mesh and proportions.",
    },
    rigSourceHash: rig.sourceHash,
    vertexCount,
    durationMs: specification.durationMs,
    loop: specification.loop,
    projection: { kind: "orthographic-2d", coordinateSpace: "source-pixels" },
    frames,
    footContacts: createFootContacts(id, specification.durationMs),
    bodyGroupDepth: createBodyGroupDepth(rig),
  } satisfies MotionClip);
  assertMotionCompatible(candidate, rig);
  return deepFreezeContract(candidate);
}

interface MeshBounds {
  readonly minimumX: number;
  readonly minimumY: number;
  readonly maximumX: number;
  readonly maximumY: number;
  readonly width: number;
  readonly height: number;
}

function meshBounds(restPositions: readonly number[]): MeshBounds {
  let minimumX = Number.POSITIVE_INFINITY;
  let minimumY = Number.POSITIVE_INFINITY;
  let maximumX = Number.NEGATIVE_INFINITY;
  let maximumY = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < restPositions.length; index += 2) {
    minimumX = Math.min(minimumX, restPositions[index]);
    minimumY = Math.min(minimumY, restPositions[index + 1]);
    maximumX = Math.max(maximumX, restPositions[index]);
    maximumY = Math.max(maximumY, restPositions[index + 1]);
  }
  return {
    minimumX,
    minimumY,
    maximumX,
    maximumY,
    width: Math.max(1, maximumX - minimumX),
    height: Math.max(1, maximumY - minimumY),
  };
}

function inferVertexGroups(rig: RigArtifact, vertexCount: number): readonly string[] {
  const counts = Array.from({ length: vertexCount }, () => new Map<string, number>());
  for (let triangle = 0; triangle < rig.mesh.bodyGroupPerTriangle.length; triangle += 1) {
    const group = rig.mesh.bodyGroupPerTriangle[triangle];
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = rig.mesh.triangleIndices[triangle * 3 + corner];
      const vertexCounts = counts[vertex];
      vertexCounts.set(group, (vertexCounts.get(group) ?? 0) + 1);
    }
  }
  return counts.map(
    (vertexCounts) =>
      [...vertexCounts.entries()].sort(
        ([leftGroup, leftCount], [rightGroup, rightCount]) =>
          rightCount - leftCount || leftGroup.localeCompare(rightGroup),
      )[0]?.[0] ?? "torso",
  );
}

function applyPose(
  rig: RigArtifact,
  vertexGroups: readonly string[],
  bounds: MeshBounds,
  pose: NormalizedPose,
): readonly number[] {
  const restPositions = rig.mesh.restPositions;
  const centerX = (bounds.minimumX + bounds.maximumX) / 2;
  const centerY = (bounds.minimumY + bounds.maximumY) / 2;
  const positions: number[] = [];
  for (let index = 0; index < restPositions.length; index += 2) {
    const restX = restPositions[index];
    const restY = restPositions[index + 1];
    const normalizedY = (restY - centerY) / bounds.height;
    const group = vertexGroups[index / 2] ?? "torso";
    const groupOffset = pose.groupOffsets?.[group] ?? [0, 0];
    const groupWeight = groupDeformationWeight(rig, group, restX, restY);
    positions.push(
      centerX +
        (restX - centerX) * (1 + (pose.scaleX ?? 0)) +
        (pose.globalX ?? 0) * bounds.width +
        (pose.lean ?? 0) * normalizedY * bounds.width +
        groupOffset[0] * bounds.width * groupWeight,
      centerY +
        (restY - centerY) * (1 + (pose.scaleY ?? 0)) +
        (pose.globalY ?? 0) * bounds.height +
        groupOffset[1] * bounds.height * groupWeight,
    );
  }
  return positions;
}

const GROUP_JOINT_SPANS: Readonly<
  Record<string, readonly [proximalJoint: string, distalJoint: string]>
> = {
  head: ["torso", "head"],
  "left-arm": ["left-shoulder", "left-hand"],
  "right-arm": ["right-shoulder", "right-hand"],
  "left-leg": ["left-hip", "left-foot"],
  "right-leg": ["right-hip", "right-foot"],
};

function groupDeformationWeight(
  rig: RigArtifact,
  group: string,
  vertexX: number,
  vertexY: number,
): number {
  const span = GROUP_JOINT_SPANS[group];
  if (span === undefined) {
    return 1;
  }
  const proximal = jointPosition(rig, span[0]);
  const distal = jointPosition(rig, span[1]);
  if (proximal === null || distal === null) {
    return 1;
  }
  const spanX = distal[0] - proximal[0];
  const spanY = distal[1] - proximal[1];
  const spanLengthSquared = spanX * spanX + spanY * spanY;
  if (spanLengthSquared < 1e-8) {
    return 1;
  }
  const projectedProgress =
    ((vertexX - proximal[0]) * spanX + (vertexY - proximal[1]) * spanY) / spanLengthSquared;
  const progress = Math.max(0, Math.min(1, projectedProgress));
  return progress * progress * (3 - 2 * progress);
}

function jointPosition(rig: RigArtifact, name: string): readonly [number, number] | null {
  const index = rig.skeleton.jointNames.indexOf(name);
  if (index < 0 || !rig.skeleton.enabledFlags[index]) {
    return null;
  }
  const x = rig.skeleton.restPositions[index * 2];
  const y = rig.skeleton.restPositions[index * 2 + 1];
  return x === undefined || y === undefined ? null : [x, y];
}

function poseFor(id: CuratedMotionId, phase: number): NormalizedPose {
  const endpoint = phase === 0 || phase === 1;
  const cycle = endpoint ? 0 : Math.sin(phase * Math.PI * 2);
  const pulse = endpoint ? 0 : Math.sin(phase * Math.PI);
  const bounce = endpoint ? 0 : Math.abs(Math.sin(phase * Math.PI * 2));

  switch (id) {
    case "idle":
      return {
        globalY: -0.012 * bounce,
        scaleY: 0.008 * bounce,
        groupOffsets: { head: [0.004 * cycle, -0.006 * bounce] },
      };
    case "walk":
      return {
        globalY: -0.024 * pulse,
        lean: 0.025 * cycle,
        rootX: 0.22 * phase,
        groupOffsets: {
          "left-arm": [0.045 * cycle, 0.025 * cycle],
          "right-arm": [-0.045 * cycle, -0.025 * cycle],
          "left-leg": [0.035 * cycle, -0.02 * Math.max(0, cycle)],
          "right-leg": [-0.035 * cycle, 0.02 * Math.min(0, cycle)],
        },
      };
    case "run":
      return {
        globalY: -0.045 * pulse,
        lean: 0.07 * pulse,
        rootX: 0.42 * phase,
        groupOffsets: {
          "left-arm": [0.085 * cycle, 0.04 * cycle],
          "right-arm": [-0.085 * cycle, -0.04 * cycle],
          "left-leg": [0.075 * cycle, -0.04 * Math.max(0, cycle)],
          "right-leg": [-0.075 * cycle, 0.04 * Math.min(0, cycle)],
        },
      };
    case "wave":
      return {
        lean: -0.02 * pulse,
        groupOffsets: {
          head: [-0.012 * pulse, -0.01 * pulse],
          "right-arm": [0.07 * cycle, -0.2 * pulse],
          "left-arm": [-0.015 * pulse, 0],
        },
      };
    case "jump":
      return {
        scaleY: -0.035 * pulse,
        rootY: -0.24 * pulse,
        groupOffsets: {
          "left-arm": [-0.04 * pulse, -0.13 * pulse],
          "right-arm": [0.04 * pulse, -0.13 * pulse],
          "left-leg": [0.035 * pulse, -0.08 * pulse],
          "right-leg": [-0.035 * pulse, -0.08 * pulse],
        },
      };
    case "happy-dance":
      return {
        globalX: 0.035 * cycle,
        globalY: -0.035 * pulse,
        lean: -0.05 * cycle,
        rootX: 0.04 * cycle,
        groupOffsets: {
          head: [0.02 * cycle, -0.025 * pulse],
          "left-arm": [-0.08 * cycle, -0.16 * pulse],
          "right-arm": [0.08 * cycle, -0.16 * pulse],
          "left-leg": [-0.045 * cycle, -0.035 * Math.max(0, cycle)],
          "right-leg": [0.045 * cycle, 0.035 * Math.min(0, cycle)],
        },
      };
    case "surprise":
      return {
        scaleX: 0.05 * pulse,
        scaleY: 0.08 * pulse,
        groupOffsets: {
          head: [0, -0.04 * pulse],
          "left-arm": [-0.15 * pulse, -0.07 * pulse],
          "right-arm": [0.15 * pulse, -0.07 * pulse],
        },
      };
    case "bow":
      return {
        globalY: 0.03 * pulse,
        lean: 0.2 * pulse,
        scaleY: -0.035 * pulse,
        groupOffsets: {
          head: [0.05 * pulse, 0.1 * pulse],
          torso: [0.025 * pulse, 0.055 * pulse],
          "left-arm": [0.04 * pulse, 0.05 * pulse],
          "right-arm": [0.04 * pulse, 0.05 * pulse],
        },
      };
    case "sway":
      return {
        globalX: 0.055 * cycle,
        lean: -0.075 * cycle,
        groupOffsets: {
          head: [0.018 * cycle, -0.01 * pulse],
          "left-arm": [-0.025 * cycle, 0.015 * cycle],
          "right-arm": [-0.025 * cycle, -0.015 * cycle],
        },
      };
    case "rest":
      return {
        globalY: 0.014 * pulse,
        scaleX: 0.006 * pulse,
        scaleY: -0.012 * pulse,
        groupOffsets: {
          head: [0.005 * cycle, 0.008 * pulse],
          "left-arm": [0.006 * pulse, 0.012 * pulse],
          "right-arm": [-0.006 * pulse, 0.012 * pulse],
        },
      };
  }
}

function createFootContacts(id: CuratedMotionId, durationMs: number): readonly FootContact[] {
  if (id === "walk" || id === "run" || id === "happy-dance") {
    return [
      { jointName: "left-foot", startMs: 0, endMs: durationMs / 2 },
      { jointName: "right-foot", startMs: durationMs / 2, endMs: durationMs },
    ];
  }
  if (id === "jump") {
    return [
      { jointName: "left-foot", startMs: 0, endMs: durationMs * 0.2 },
      { jointName: "right-foot", startMs: 0, endMs: durationMs * 0.2 },
      { jointName: "left-foot", startMs: durationMs * 0.8, endMs: durationMs },
      { jointName: "right-foot", startMs: durationMs * 0.8, endMs: durationMs },
    ];
  }
  return [
    { jointName: "left-foot", startMs: 0, endMs: durationMs },
    { jointName: "right-foot", startMs: 0, endMs: durationMs },
  ];
}

function createBodyGroupDepth(rig: RigArtifact) {
  const groups = [...new Set(rig.mesh.bodyGroupPerTriangle)];
  groups.sort((left, right) => {
    const leftPriority = DEPTH_PRIORITY.indexOf(left as (typeof DEPTH_PRIORITY)[number]);
    const rightPriority = DEPTH_PRIORITY.indexOf(right as (typeof DEPTH_PRIORITY)[number]);
    return (
      (leftPriority < 0 ? DEPTH_PRIORITY.length : leftPriority) -
        (rightPriority < 0 ? DEPTH_PRIORITY.length : rightPriority) || left.localeCompare(right)
    );
  });
  return groups.map((bodyGroup, index) => ({ bodyGroup, depth: (index - 3) * 10 }));
}
