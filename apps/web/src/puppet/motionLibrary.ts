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
  readonly wristRotations?: Readonly<Record<string, number>>;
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
  const bounds = meshBounds(rig.mesh.restPositions);
  const vertexInfluences = inferVertexInfluences(rig, bounds);
  const footContacts = createFootContacts(id, specification.durationMs);
  const frames = FRAME_PHASES.map((phase): MotionFrame => {
    const pose = poseFor(id, phase);
    const timeMs = specification.durationMs * phase;
    return {
      timeMs,
      vertexPositions:
        phase === 0
          ? rig.mesh.restPositions
          : applyPose(rig, vertexInfluences, bounds, pose, activeFootGroups(footContacts, timeMs)),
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
    footContacts,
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

interface VertexInfluence {
  readonly group: string;
  readonly weight: number;
}

function inferVertexInfluences(
  rig: RigArtifact,
  bounds: MeshBounds,
): readonly (readonly VertexInfluence[])[] {
  const blendRadius = Math.max(1, Math.min(bounds.width, bounds.height) / 24);
  const bodyGroupsByVertex = Array.from(
    { length: rig.mesh.restPositions.length / 2 },
    () => new Set<string>(),
  );
  rig.mesh.bodyGroupPerTriangle.forEach((group, triangleIndex) => {
    for (let corner = 0; corner < 3; corner += 1) {
      const vertexIndex = rig.mesh.triangleIndices[triangleIndex * 3 + corner];
      if (vertexIndex !== undefined) {
        bodyGroupsByVertex[vertexIndex]?.add(group);
      }
    }
  });
  const influences: VertexInfluence[][] = [];
  for (let index = 0; index < rig.mesh.restPositions.length; index += 2) {
    const x = rig.mesh.restPositions[index];
    const y = rig.mesh.restPositions[index + 1];
    const ownedGroups = [...(bodyGroupsByVertex[index / 2] ?? [])].sort();
    const distances = (ownedGroups.length === 0 ? ["torso"] : ownedGroups).map((group) => ({
      group,
      distance: projectToJointChain(rig, group, x, y).distance,
    }));
    const minimumDistance = Math.min(...distances.map(({ distance }) => distance));
    const raw = distances
      .map(({ group, distance }) => {
        const normalized = Math.max(0, 1 - (distance - minimumDistance) / blendRadius);
        return { group, weight: normalized * normalized * (3 - 2 * normalized) };
      })
      .filter(({ weight }) => weight > 0);
    const total = raw.reduce((sum, influence) => sum + influence.weight, 0);
    influences.push(
      total <= 0
        ? [{ group: "torso", weight: 1 }]
        : raw.map(({ group, weight }) => ({ group, weight: weight / total })),
    );
  }
  return influences;
}

function applyPose(
  rig: RigArtifact,
  vertexInfluences: readonly (readonly VertexInfluence[])[],
  bounds: MeshBounds,
  pose: NormalizedPose,
  activeContacts: ReadonlySet<string>,
): readonly number[] {
  const restPositions = rig.mesh.restPositions;
  const centerX = (bounds.minimumX + bounds.maximumX) / 2;
  const centerY = (bounds.minimumY + bounds.maximumY) / 2;
  const positions: number[] = [];
  for (let index = 0; index < restPositions.length; index += 2) {
    const restX = restPositions[index];
    const restY = restPositions[index + 1];
    const normalizedY = (restY - centerY) / bounds.height;
    let offsetX = 0;
    let offsetY = 0;
    const influences = vertexInfluences[index / 2] ?? [{ group: "torso", weight: 1 }];
    let footContactWeight = 0;
    for (const influence of influences) {
      const groupOffset = pose.groupOffsets?.[influence.group] ?? [0, 0];
      const deformationWeight = groupDeformationWeight(rig, influence.group, restX, restY);
      offsetX += groupOffset[0] * bounds.width * deformationWeight * influence.weight;
      offsetY += groupOffset[1] * bounds.height * deformationWeight * influence.weight;
      if (activeContacts.has(influence.group)) {
        footContactWeight += deformationWeight * influence.weight;
      }
    }
    footContactWeight = Math.min(1, footContactWeight);
    const dominantInfluence = influences.reduce((dominant, influence) =>
      influence.weight > dominant.weight ? influence : dominant,
    );
    const wristRotation = pose.wristRotations?.[dominantInfluence.group] ?? 0;
    if (wristRotation !== 0) {
      const wristOffset = rotateAroundWrist(
        rig,
        dominantInfluence.group,
        restX,
        restY,
        wristRotation,
      );
      offsetX += wristOffset[0];
      offsetY += wristOffset[1];
    }
    positions.push(
      centerX +
        (restX - centerX) * (1 + (pose.scaleX ?? 0)) +
        (pose.globalX ?? 0) * bounds.width +
        (pose.lean ?? 0) * normalizedY * bounds.width * (1 - footContactWeight) -
        (pose.rootX ?? 0) * bounds.width * footContactWeight +
        offsetX,
      centerY +
        (restY - centerY) * (1 + (pose.scaleY ?? 0)) +
        (pose.globalY ?? 0) * bounds.height +
        -(pose.rootY ?? 0) * bounds.height * footContactWeight +
        offsetY,
    );
  }
  return positions;
}

function activeFootGroups(contacts: readonly FootContact[], timeMs: number): ReadonlySet<string> {
  return new Set(
    contacts
      .filter((contact) => contact.startMs <= timeMs && timeMs < contact.endMs)
      .map((contact) => contact.jointName.replace(/-foot$/u, "-leg")),
  );
}

function rotateAroundWrist(
  rig: RigArtifact,
  group: string,
  vertexX: number,
  vertexY: number,
  radians: number,
): readonly [number, number] {
  if (Math.abs(radians) < 1e-8 || (group !== "left-arm" && group !== "right-arm")) {
    return [0, 0];
  }
  const chain = jointChain(rig, group);
  const elbow = chain.at(-2);
  const wrist = chain.at(-1);
  if (elbow === undefined || wrist === undefined) {
    return [0, 0];
  }
  const forearmX = wrist[0] - elbow[0];
  const forearmY = wrist[1] - elbow[1];
  const forearmLengthSquared = forearmX * forearmX + forearmY * forearmY;
  if (forearmLengthSquared < 1e-8) {
    return [0, 0];
  }
  const wristX = vertexX - wrist[0];
  const wristY = vertexY - wrist[1];
  const forearmProgress =
    ((vertexX - elbow[0]) * forearmX + (vertexY - elbow[1]) * forearmY) / forearmLengthSquared;
  const longitudinalWeight = smoothstep((forearmProgress - 0.68) / 0.24);
  if (longitudinalWeight <= 0) {
    return [0, 0];
  }
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const rotatedX = wristX * cosine - wristY * sine;
  const rotatedY = wristX * sine + wristY * cosine;
  return [(rotatedX - wristX) * longitudinalWeight, (rotatedY - wristY) * longitudinalWeight];
}

function smoothstep(value: number): number {
  const clamped = Math.max(0, Math.min(1, value));
  return clamped * clamped * (3 - 2 * clamped);
}

const GROUP_JOINT_CHAINS: Readonly<Record<string, readonly string[]>> = {
  head: ["torso", "head"],
  torso: ["torso", "pelvis"],
  "left-arm": ["left-shoulder", "left-elbow", "left-hand"],
  "right-arm": ["right-shoulder", "right-elbow", "right-hand"],
  "left-leg": ["left-hip", "left-knee", "left-foot"],
  "right-leg": ["right-hip", "right-knee", "right-foot"],
};

function groupDeformationWeight(
  rig: RigArtifact,
  group: string,
  vertexX: number,
  vertexY: number,
): number {
  if (group === "torso") {
    return 1;
  }
  const projection = projectToJointChain(rig, group, vertexX, vertexY);
  if (!Number.isFinite(projection.distance)) {
    return 1;
  }
  return projection.progress * projection.progress * (3 - 2 * projection.progress);
}

interface JointChainProjection {
  readonly distance: number;
  readonly progress: number;
}

function projectToJointChain(
  rig: RigArtifact,
  group: string,
  vertexX: number,
  vertexY: number,
): JointChainProjection {
  const points = jointChain(rig, group);
  if (points.length === 0) {
    return { distance: Number.POSITIVE_INFINITY, progress: 0 };
  }
  if (points.length === 1) {
    const point = points[0];
    return point === undefined
      ? { distance: Number.POSITIVE_INFINITY, progress: 0 }
      : { distance: Math.hypot(vertexX - point[0], vertexY - point[1]), progress: 1 };
  }
  const lengths = points.slice(0, -1).map((point, index) => {
    const next = points[index + 1];
    return next === undefined ? 0 : Math.hypot(next[0] - point[0], next[1] - point[1]);
  });
  const totalLength = lengths.reduce((sum, length) => sum + length, 0);
  let closestDistanceSquared = Number.POSITIVE_INFINITY;
  let closestProgress = 0;
  let traversed = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const length = lengths[index] ?? 0;
    if (start === undefined || end === undefined || length < 1e-8) {
      continue;
    }
    const spanX = end[0] - start[0];
    const spanY = end[1] - start[1];
    const progress = Math.max(
      0,
      Math.min(
        1,
        ((vertexX - start[0]) * spanX + (vertexY - start[1]) * spanY) / (length * length),
      ),
    );
    const closestX = start[0] + spanX * progress;
    const closestY = start[1] + spanY * progress;
    const distanceSquared = (vertexX - closestX) ** 2 + (vertexY - closestY) ** 2;
    if (distanceSquared < closestDistanceSquared) {
      closestDistanceSquared = distanceSquared;
      closestProgress = totalLength < 1e-8 ? 1 : (traversed + length * progress) / totalLength;
    }
    traversed += length;
  }
  return { distance: Math.sqrt(closestDistanceSquared), progress: closestProgress };
}

function jointChain(rig: RigArtifact, group: string): readonly (readonly [number, number])[] {
  return (GROUP_JOINT_CHAINS[group] ?? [])
    .map((name) => jointPosition(rig, name))
    .filter((point): point is readonly [number, number] => point !== null);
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
        wristRotations: { "right-arm": 0.95 * cycle },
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
