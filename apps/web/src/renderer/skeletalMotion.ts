import {
  type BodyGroupMembership,
  type JointMotionClip,
  parseRigArtifact,
  type RigArtifact,
  sampleJointMotionClip,
} from "@doodle-life/rig-format";

export const MAX_SKIN_INFLUENCES = 6;
export const FOOT_CONTACT_TRANSITION_MS = 80;

const BODY_GROUP_JOINTS: Readonly<Record<string, readonly string[]>> = {
  head: ["head", "torso"],
  torso: ["pelvis", "torso", "head"],
  "left-arm": ["left-shoulder", "left-elbow", "left-hand"],
  "right-arm": ["right-shoulder", "right-elbow", "right-hand"],
  "left-leg": ["left-hip", "left-knee", "left-foot"],
  "right-leg": ["right-hip", "right-knee", "right-foot"],
};
const ARM_BODY_GROUPS = new Set(["left-arm", "right-arm"]);

export interface SkeletalRuntime {
  readonly rig: RigArtifact;
  readonly jointCount: number;
  readonly vertexCount: number;
  readonly parentIndices: Int16Array;
  readonly restJointPositions: Float32Array;
  readonly restVertexPositions: Float32Array;
  readonly skinInfluenceCounts: Uint8Array;
  readonly skinJointIndices: Uint16Array;
  readonly skinWeights: Float32Array;
  readonly jointIndexByName: ReadonlyMap<string, number>;
}

export interface TwoBoneIkChain {
  readonly rootJointIndex: number;
  readonly middleJointIndex: number;
  readonly endJointIndex: number;
}

export interface FootLockWorkspace {
  readonly trackToRigJointIndices: Int16Array;
  readonly sampledTrackRotations: Float32Array;
  readonly sampledLocalRotations: Float32Array;
  readonly sampledNormalizedRootTranslation: Float32Array;
  readonly sampledRootTranslation: Float32Array;
  readonly worldJointPositions: Float32Array;
  readonly worldJointRotations: Float32Array;
}

export interface FootLockSample {
  readonly activeFootJoints: readonly string[];
  readonly maximumErrorPixels: number;
}

interface WeightedJoint {
  readonly jointIndex: number;
  readonly distance: number;
  readonly membershipWeight: number;
}

export function createSkeletalRuntime(rig: RigArtifact): SkeletalRuntime {
  const validatedRig = parseRigArtifact(rig);
  const jointCount = validatedRig.skeleton.jointNames.length;
  const vertexCount = validatedRig.mesh.restPositions.length / 2;
  const restVertexPositions = new Float32Array(validatedRig.mesh.restPositions);
  const bodyGroups = bodyGroupsByVertex(validatedRig, vertexCount);
  const bodyGroupMemberships = bodyGroupMembershipsByVertex(validatedRig, bodyGroups);
  const adjacency = meshAdjacency(validatedRig, restVertexPositions, vertexCount);
  const jointIndexes = new Map(
    validatedRig.skeleton.jointNames.map((name, index) => [name, index]),
  );
  const distancesByJoint = validatedRig.skeleton.jointNames.map((name, jointIndex) => {
    const sourceVertex = nearestJointVertex(
      validatedRig,
      jointIndex,
      groupsForJoint(name),
      bodyGroups,
      restVertexPositions,
    );
    return geodesicDistances(adjacency, sourceVertex);
  });
  const skinInfluenceCounts = new Uint8Array(vertexCount);
  const skinJointIndices = new Uint16Array(vertexCount * MAX_SKIN_INFLUENCES);
  const skinWeights = new Float32Array(vertexCount * MAX_SKIN_INFLUENCES);

  for (let vertexIndex = 0; vertexIndex < vertexCount; vertexIndex += 1) {
    const candidates = candidateJoints(
      validatedRig,
      bodyGroupMemberships[vertexIndex] ?? [],
      jointIndexes,
    );
    const weighted = candidates
      .map(
        (candidate): WeightedJoint => ({
          ...candidate,
          distance:
            distancesByJoint[candidate.jointIndex]?.[vertexIndex] ?? Number.POSITIVE_INFINITY,
        }),
      )
      .filter(({ distance }) => Number.isFinite(distance))
      .sort(
        (left, right) =>
          (left.distance + 1) / left.membershipWeight -
            (right.distance + 1) / right.membershipWeight ||
          left.distance - right.distance ||
          left.jointIndex - right.jointIndex,
      )
      .slice(0, MAX_SKIN_INFLUENCES);
    const usable =
      weighted.length > 0
        ? weighted
        : [nearestEnabledJoint(validatedRig, vertexIndex, restVertexPositions)];
    const distanceScale = meanPositiveDistance(usable);
    let total = 0;
    for (let influenceIndex = 0; influenceIndex < usable.length; influenceIndex += 1) {
      const influence = usable[influenceIndex];
      if (influence === undefined) {
        continue;
      }
      const weight = influence.membershipWeight / (1 + influence.distance / distanceScale) ** 2;
      const offset = vertexIndex * MAX_SKIN_INFLUENCES + influenceIndex;
      skinJointIndices[offset] = influence.jointIndex;
      skinWeights[offset] = weight;
      total += weight;
    }
    skinInfluenceCounts[vertexIndex] = usable.length;
    for (let influenceIndex = 0; influenceIndex < usable.length; influenceIndex += 1) {
      const offset = vertexIndex * MAX_SKIN_INFLUENCES + influenceIndex;
      skinWeights[offset] = (skinWeights[offset] ?? 0) / total;
    }
  }

  return {
    rig: validatedRig,
    jointCount,
    vertexCount,
    parentIndices: new Int16Array(validatedRig.skeleton.parentIndices),
    restJointPositions: new Float32Array(validatedRig.skeleton.restPositions),
    restVertexPositions,
    skinInfluenceCounts,
    skinJointIndices,
    skinWeights,
    jointIndexByName: jointIndexes,
  };
}

export function evaluateForwardKinematics(
  runtime: SkeletalRuntime,
  localRotations: Float32Array,
  rootTranslation: Float32Array,
  worldPositions: Float32Array,
  worldRotations: Float32Array,
): void {
  assertRuntimeBuffer(localRotations, runtime.jointCount, "localRotations");
  assertRuntimeBuffer(rootTranslation, 2, "rootTranslation");
  assertRuntimeBuffer(worldPositions, runtime.jointCount * 2, "worldPositions");
  assertRuntimeBuffer(worldRotations, runtime.jointCount, "worldRotations");

  for (let jointIndex = 0; jointIndex < runtime.jointCount; jointIndex += 1) {
    const parentIndex = runtime.parentIndices[jointIndex] ?? -1;
    const restX = runtime.restJointPositions[jointIndex * 2] ?? 0;
    const restY = runtime.restJointPositions[jointIndex * 2 + 1] ?? 0;
    if (parentIndex < 0) {
      worldPositions[jointIndex * 2] = restX + (rootTranslation[0] ?? 0);
      worldPositions[jointIndex * 2 + 1] = restY + (rootTranslation[1] ?? 0);
      worldRotations[jointIndex] = localRotations[jointIndex] ?? 0;
      continue;
    }
    const parentRestX = runtime.restJointPositions[parentIndex * 2] ?? 0;
    const parentRestY = runtime.restJointPositions[parentIndex * 2 + 1] ?? 0;
    const parentRotation = worldRotations[parentIndex] ?? 0;
    const cosine = Math.cos(parentRotation);
    const sine = Math.sin(parentRotation);
    const restOffsetX = restX - parentRestX;
    const restOffsetY = restY - parentRestY;
    worldPositions[jointIndex * 2] =
      (worldPositions[parentIndex * 2] ?? 0) + restOffsetX * cosine - restOffsetY * sine;
    worldPositions[jointIndex * 2 + 1] =
      (worldPositions[parentIndex * 2 + 1] ?? 0) + restOffsetX * sine + restOffsetY * cosine;
    worldRotations[jointIndex] = parentRotation + (localRotations[jointIndex] ?? 0);
  }
}

export function accumulateJointRootMotion(
  clip: JointMotionClip,
  elapsedMs: number,
  sampledRootTranslation: ArrayLike<number>,
  output: Float32Array,
): number {
  if (!Number.isFinite(elapsedMs)) {
    throw new TypeError("Root motion elapsed time must be finite.");
  }
  assertRuntimeBuffer(output, 2, "rootTranslation");
  const completedLoopCount = clip.loop ? Math.floor(Math.max(0, elapsedMs) / clip.durationMs) : 0;
  const first = clip.frames[0]?.rootTranslation ?? [0, 0];
  const last = clip.frames.at(-1)?.rootTranslation ?? first;
  output[0] = (sampledRootTranslation[0] ?? 0) + (last[0] - first[0]) * completedLoopCount;
  output[1] = (sampledRootTranslation[1] ?? 0) + (last[1] - first[1]) * completedLoopCount;
  return completedLoopCount;
}

export function createFootLockWorkspace(
  runtime: SkeletalRuntime,
  clip: JointMotionClip,
): FootLockWorkspace {
  const trackToRigJointIndices = new Int16Array(clip.jointNames.length);
  trackToRigJointIndices.fill(-1);
  clip.jointNames.forEach((name, trackIndex) => {
    trackToRigJointIndices[trackIndex] = runtime.jointIndexByName.get(name) ?? -1;
  });
  return {
    trackToRigJointIndices,
    sampledTrackRotations: new Float32Array(clip.jointNames.length),
    sampledLocalRotations: new Float32Array(runtime.jointCount),
    sampledNormalizedRootTranslation: new Float32Array(2),
    sampledRootTranslation: new Float32Array(2),
    worldJointPositions: new Float32Array(runtime.jointCount * 2),
    worldJointRotations: new Float32Array(runtime.jointCount),
  };
}

export function applyAuthoredFootContacts(
  runtime: SkeletalRuntime,
  clip: JointMotionClip,
  elapsedMs: number,
  sourceTimeMs: number,
  localRotations: Float32Array,
  rootTranslation: Float32Array,
  worldPositions: Float32Array,
  worldRotations: Float32Array,
  rootScaleX: number,
  rootScaleY: number,
  workspace: FootLockWorkspace,
): FootLockSample {
  const activeContacts = clip.footContacts.filter(
    (contact) => contact.startMs <= sourceTimeMs && sourceTimeMs < contact.endMs,
  );
  const activeFootJoints: string[] = [];
  let maximumErrorPixels = 0;
  for (const contact of activeContacts) {
    const chain = footChain(runtime, contact.jointName);
    if (chain === null) {
      continue;
    }
    activeFootJoints.push(contact.jointName);
    const occurrenceStartMs =
      (clip.loop ? Math.floor(Math.max(0, elapsedMs) / clip.durationMs) * clip.durationMs : 0) +
      contact.startMs;
    sampleJointMotionClip(
      clip,
      occurrenceStartMs,
      workspace.sampledTrackRotations,
      workspace.sampledNormalizedRootTranslation,
    );
    accumulateJointRootMotion(
      clip,
      occurrenceStartMs,
      workspace.sampledNormalizedRootTranslation,
      workspace.sampledNormalizedRootTranslation,
    );
    workspace.sampledLocalRotations.fill(0);
    for (
      let trackIndex = 0;
      trackIndex < workspace.trackToRigJointIndices.length;
      trackIndex += 1
    ) {
      const rigJointIndex = workspace.trackToRigJointIndices[trackIndex] ?? -1;
      if (rigJointIndex >= 0) {
        workspace.sampledLocalRotations[rigJointIndex] =
          workspace.sampledTrackRotations[trackIndex] ?? 0;
      }
    }
    workspace.sampledRootTranslation[0] =
      (workspace.sampledNormalizedRootTranslation[0] ?? 0) * rootScaleX;
    workspace.sampledRootTranslation[1] =
      (workspace.sampledNormalizedRootTranslation[1] ?? 0) * rootScaleY;
    evaluateForwardKinematics(
      runtime,
      workspace.sampledLocalRotations,
      workspace.sampledRootTranslation,
      workspace.worldJointPositions,
      workspace.worldJointRotations,
    );
    const targetX = workspace.worldJointPositions[chain.endJointIndex * 2] ?? 0;
    const targetY = workspace.worldJointPositions[chain.endJointIndex * 2 + 1] ?? 0;
    solveTwoBoneIk(
      runtime,
      localRotations,
      worldPositions,
      worldRotations,
      chain,
      targetX,
      targetY,
      footContactStrength(contact.startMs, contact.endMs, sourceTimeMs),
    );
    evaluateForwardKinematics(
      runtime,
      localRotations,
      rootTranslation,
      worldPositions,
      worldRotations,
    );
    maximumErrorPixels = Math.max(
      maximumErrorPixels,
      Math.hypot(
        (worldPositions[chain.endJointIndex * 2] ?? 0) - targetX,
        (worldPositions[chain.endJointIndex * 2 + 1] ?? 0) - targetY,
      ),
    );
  }
  return {
    activeFootJoints,
    maximumErrorPixels,
  };
}

export function solveTwoBoneIk(
  runtime: SkeletalRuntime,
  localRotations: Float32Array,
  worldPositions: Float32Array,
  worldRotations: Float32Array,
  chain: TwoBoneIkChain,
  targetX: number,
  targetY: number,
  strength = 1,
): void {
  assertRuntimeBuffer(localRotations, runtime.jointCount, "localRotations");
  assertRuntimeBuffer(worldPositions, runtime.jointCount * 2, "worldPositions");
  assertRuntimeBuffer(worldRotations, runtime.jointCount, "worldRotations");
  if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) {
    throw new TypeError("Two-bone IK target coordinates must be finite.");
  }
  const { rootJointIndex, middleJointIndex, endJointIndex } = chain;
  if (
    runtime.parentIndices[middleJointIndex] !== rootJointIndex ||
    runtime.parentIndices[endJointIndex] !== middleJointIndex
  ) {
    throw new RangeError("Two-bone IK joints must form a direct parent-child chain.");
  }
  const blend = Math.max(0, Math.min(1, strength));
  if (blend === 0) {
    return;
  }

  const rootX = worldPositions[rootJointIndex * 2] ?? 0;
  const rootY = worldPositions[rootJointIndex * 2 + 1] ?? 0;
  const currentMiddleX = worldPositions[middleJointIndex * 2] ?? 0;
  const currentMiddleY = worldPositions[middleJointIndex * 2 + 1] ?? 0;
  const upperRestX =
    (runtime.restJointPositions[middleJointIndex * 2] ?? 0) -
    (runtime.restJointPositions[rootJointIndex * 2] ?? 0);
  const upperRestY =
    (runtime.restJointPositions[middleJointIndex * 2 + 1] ?? 0) -
    (runtime.restJointPositions[rootJointIndex * 2 + 1] ?? 0);
  const lowerRestX =
    (runtime.restJointPositions[endJointIndex * 2] ?? 0) -
    (runtime.restJointPositions[middleJointIndex * 2] ?? 0);
  const lowerRestY =
    (runtime.restJointPositions[endJointIndex * 2 + 1] ?? 0) -
    (runtime.restJointPositions[middleJointIndex * 2 + 1] ?? 0);
  const upperLength = Math.hypot(upperRestX, upperRestY);
  const lowerLength = Math.hypot(lowerRestX, lowerRestY);
  if (upperLength < 1e-6 || lowerLength < 1e-6) {
    return;
  }

  const targetDeltaX = targetX - rootX;
  const targetDeltaY = targetY - rootY;
  const targetDistance = Math.hypot(targetDeltaX, targetDeltaY);
  const directionX = targetDistance < 1e-6 ? 0 : targetDeltaX / targetDistance;
  const directionY = targetDistance < 1e-6 ? 1 : targetDeltaY / targetDistance;
  const reachableDistance = Math.max(
    Math.abs(upperLength - lowerLength) + 1e-6,
    Math.min(upperLength + lowerLength - 1e-6, targetDistance),
  );
  const projectedX = rootX + directionX * reachableDistance;
  const projectedY = rootY + directionY * reachableDistance;
  const along =
    (upperLength * upperLength -
      lowerLength * lowerLength +
      reachableDistance * reachableDistance) /
    (2 * reachableDistance);
  const height = Math.sqrt(Math.max(0, upperLength * upperLength - along * along));
  const branchCross =
    targetDeltaX * (currentMiddleY - rootY) - targetDeltaY * (currentMiddleX - rootX);
  const branchSign = branchCross < 0 ? -1 : 1;
  const middleX = rootX + directionX * along - directionY * height * branchSign;
  const middleY = rootY + directionY * along + directionX * height * branchSign;
  const upperWorldRotation =
    Math.atan2(middleY - rootY, middleX - rootX) - Math.atan2(upperRestY, upperRestX);
  const lowerWorldRotation =
    Math.atan2(projectedY - middleY, projectedX - middleX) - Math.atan2(lowerRestY, lowerRestX);
  const parentIndex = runtime.parentIndices[rootJointIndex] ?? -1;
  const parentWorldRotation = parentIndex < 0 ? 0 : (worldRotations[parentIndex] ?? 0);
  const targetRootRotation = upperWorldRotation - parentWorldRotation;
  const targetMiddleRotation = lowerWorldRotation - upperWorldRotation;
  localRotations[rootJointIndex] = interpolateAngle(
    localRotations[rootJointIndex] ?? 0,
    targetRootRotation,
    blend,
  );
  localRotations[middleJointIndex] = interpolateAngle(
    localRotations[middleJointIndex] ?? 0,
    targetMiddleRotation,
    blend,
  );
}

export function skinVerticesLinearBlend(
  runtime: SkeletalRuntime,
  worldPositions: Float32Array,
  worldRotations: Float32Array,
  output: Float32Array,
): Float32Array {
  assertRuntimeBuffer(worldPositions, runtime.jointCount * 2, "worldPositions");
  assertRuntimeBuffer(worldRotations, runtime.jointCount, "worldRotations");
  assertRuntimeBuffer(output, runtime.vertexCount * 2, "output");

  for (let vertexIndex = 0; vertexIndex < runtime.vertexCount; vertexIndex += 1) {
    const restX = runtime.restVertexPositions[vertexIndex * 2] ?? 0;
    const restY = runtime.restVertexPositions[vertexIndex * 2 + 1] ?? 0;
    const influenceCount = runtime.skinInfluenceCounts[vertexIndex] ?? 0;
    let skinnedX = 0;
    let skinnedY = 0;
    for (let influenceIndex = 0; influenceIndex < influenceCount; influenceIndex += 1) {
      const offset = vertexIndex * MAX_SKIN_INFLUENCES + influenceIndex;
      const jointIndex = runtime.skinJointIndices[offset] ?? 0;
      const weight = runtime.skinWeights[offset] ?? 0;
      const restJointX = runtime.restJointPositions[jointIndex * 2] ?? 0;
      const restJointY = runtime.restJointPositions[jointIndex * 2 + 1] ?? 0;
      const rotation = worldRotations[jointIndex] ?? 0;
      const cosine = Math.cos(rotation);
      const sine = Math.sin(rotation);
      const relativeX = restX - restJointX;
      const relativeY = restY - restJointY;
      skinnedX +=
        ((worldPositions[jointIndex * 2] ?? 0) + relativeX * cosine - relativeY * sine) * weight;
      skinnedY +=
        ((worldPositions[jointIndex * 2 + 1] ?? 0) + relativeX * sine + relativeY * cosine) *
        weight;
    }
    output[vertexIndex * 2] = skinnedX;
    output[vertexIndex * 2 + 1] = skinnedY;
  }
  return output;
}

function bodyGroupsByVertex(rig: RigArtifact, vertexCount: number): readonly Set<string>[] {
  const result = Array.from({ length: vertexCount }, () => new Set<string>());
  rig.mesh.bodyGroupPerTriangle.forEach((group, triangleIndex) => {
    for (let corner = 0; corner < 3; corner += 1) {
      const vertexIndex = rig.mesh.triangleIndices[triangleIndex * 3 + corner];
      if (vertexIndex !== undefined) {
        result[vertexIndex]?.add(group);
      }
    }
  });
  return result;
}

function bodyGroupMembershipsByVertex(
  rig: RigArtifact,
  bodyGroups: readonly ReadonlySet<string>[],
): readonly (readonly BodyGroupMembership[])[] {
  if (rig.mesh.bodyGroupMembershipsPerVertex !== undefined) {
    return rig.mesh.bodyGroupMembershipsPerVertex.map((memberships, vertexIndex) => {
      const ownedGroups = bodyGroups[vertexIndex] ?? new Set<string>();
      const skinningGroups = new Set(ownedGroups);
      if ([...ownedGroups].some((bodyGroup) => ARM_BODY_GROUPS.has(bodyGroup))) {
        for (const { bodyGroup } of memberships) {
          if (bodyGroup === "head" || bodyGroup === "torso") {
            skinningGroups.add(bodyGroup);
          }
        }
      }
      const anatomicalMemberships = anatomicallyOwnedSkinningMemberships(memberships);
      const ownedMemberships = anatomicalMemberships.filter(({ bodyGroup }) =>
        skinningGroups.has(bodyGroup),
      );
      const usable =
        ownedMemberships.length > 0
          ? ownedMemberships
          : anatomicalMemberships.length > 0
            ? anatomicalMemberships
            : [...ownedGroups].map((bodyGroup) => ({ bodyGroup, weight: 1 }));
      return normalizeMembershipWeights(usable);
    });
  }
  return bodyGroups.map((groups) =>
    normalizeSkinningMemberships([...groups].map((bodyGroup) => ({ bodyGroup, weight: 1 }))),
  );
}

function normalizeSkinningMemberships(
  memberships: readonly BodyGroupMembership[],
): readonly BodyGroupMembership[] {
  return normalizeMembershipWeights(anatomicallyOwnedSkinningMemberships(memberships));
}

function anatomicallyOwnedSkinningMemberships(
  memberships: readonly BodyGroupMembership[],
): readonly BodyGroupMembership[] {
  const armMemberships = memberships
    .filter(({ bodyGroup }) => ARM_BODY_GROUPS.has(bodyGroup))
    .sort((left, right) => right.weight - left.weight);
  const strongestArm = armMemberships[0];
  const secondArm = armMemberships[1];
  const headMembership = memberships.find(({ bodyGroup }) => bodyGroup === "head");
  const hasTorso = memberships.some(({ bodyGroup }) => bodyGroup === "torso");
  if (strongestArm === undefined) {
    return memberships;
  }
  let armScale = 1;
  if (headMembership !== undefined) {
    armScale = hasTorso ? dominanceScale(strongestArm.weight, headMembership.weight) : 0;
  }
  if (hasTorso && secondArm !== undefined) {
    armScale = Math.min(armScale, dominanceScale(strongestArm.weight, secondArm.weight));
  }
  return memberships.flatMap((membership) => {
    if (!ARM_BODY_GROUPS.has(membership.bodyGroup)) {
      return [membership];
    }
    if (
      armScale <= 0 ||
      (hasTorso && secondArm !== undefined && membership.bodyGroup !== strongestArm.bodyGroup)
    ) {
      return [];
    }
    return [{ ...membership, weight: membership.weight * armScale }];
  });
}

function dominanceScale(strongestWeight: number, competingWeight: number): number {
  if (competingWeight <= 0) {
    return 1;
  }
  return Math.max(0, Math.min(1, strongestWeight / competingWeight - 1));
}

function normalizeMembershipWeights(
  memberships: readonly BodyGroupMembership[],
): readonly BodyGroupMembership[] {
  const total = memberships.reduce((sum, { weight }) => sum + weight, 0);
  return memberships.map(({ bodyGroup, weight }) => ({
    bodyGroup,
    weight: weight / total,
  }));
}

function meshAdjacency(
  rig: RigArtifact,
  restPositions: Float32Array,
  vertexCount: number,
): readonly ReadonlyMap<number, number>[] {
  const adjacency = Array.from({ length: vertexCount }, () => new Map<number, number>());
  for (let offset = 0; offset < rig.mesh.triangleIndices.length; offset += 3) {
    const a = rig.mesh.triangleIndices[offset];
    const b = rig.mesh.triangleIndices[offset + 1];
    const c = rig.mesh.triangleIndices[offset + 2];
    if (a === undefined || b === undefined || c === undefined) {
      continue;
    }
    addMeshEdge(adjacency, restPositions, a, b);
    addMeshEdge(adjacency, restPositions, b, c);
    addMeshEdge(adjacency, restPositions, c, a);
  }
  return adjacency;
}

function addMeshEdge(
  adjacency: readonly Map<number, number>[],
  restPositions: Float32Array,
  left: number,
  right: number,
): void {
  const distance = Math.hypot(
    (restPositions[left * 2] ?? 0) - (restPositions[right * 2] ?? 0),
    (restPositions[left * 2 + 1] ?? 0) - (restPositions[right * 2 + 1] ?? 0),
  );
  adjacency[left]?.set(right, Math.min(adjacency[left]?.get(right) ?? Infinity, distance));
  adjacency[right]?.set(left, Math.min(adjacency[right]?.get(left) ?? Infinity, distance));
}

function geodesicDistances(
  adjacency: readonly ReadonlyMap<number, number>[],
  source: number,
): Float64Array {
  const distances = new Float64Array(adjacency.length);
  distances.fill(Number.POSITIVE_INFINITY);
  distances[source] = 0;
  const visited = new Uint8Array(adjacency.length);
  for (let iteration = 0; iteration < adjacency.length; iteration += 1) {
    let closest = -1;
    let closestDistance = Number.POSITIVE_INFINITY;
    for (let vertex = 0; vertex < distances.length; vertex += 1) {
      const distance = distances[vertex] ?? Number.POSITIVE_INFINITY;
      if (visited[vertex] === 0 && distance < closestDistance) {
        closest = vertex;
        closestDistance = distance;
      }
    }
    if (closest < 0) {
      break;
    }
    visited[closest] = 1;
    for (const [neighbor, edgeLength] of adjacency[closest] ?? []) {
      const candidate = closestDistance + edgeLength;
      if (candidate < (distances[neighbor] ?? Number.POSITIVE_INFINITY)) {
        distances[neighbor] = candidate;
      }
    }
  }
  return distances;
}

function groupsForJoint(jointName: string): ReadonlySet<string> {
  return new Set(
    Object.entries(BODY_GROUP_JOINTS)
      .filter(([, names]) => names.includes(jointName))
      .map(([group]) => group),
  );
}

function nearestJointVertex(
  rig: RigArtifact,
  jointIndex: number,
  groups: ReadonlySet<string>,
  bodyGroups: readonly ReadonlySet<string>[],
  restPositions: Float32Array,
): number {
  const jointX = rig.skeleton.restPositions[jointIndex * 2] ?? 0;
  const jointY = rig.skeleton.restPositions[jointIndex * 2 + 1] ?? 0;
  let nearest = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (let vertex = 0; vertex < restPositions.length / 2; vertex += 1) {
    const ownedGroups = bodyGroups[vertex];
    if (groups.size > 0 && ![...(ownedGroups ?? [])].some((group) => groups.has(group))) {
      continue;
    }
    const distance = Math.hypot(
      (restPositions[vertex * 2] ?? 0) - jointX,
      (restPositions[vertex * 2 + 1] ?? 0) - jointY,
    );
    if (distance < nearestDistance) {
      nearest = vertex;
      nearestDistance = distance;
    }
  }
  return nearest;
}

function candidateJoints(
  rig: RigArtifact,
  memberships: readonly BodyGroupMembership[],
  jointIndexes: ReadonlyMap<string, number>,
): readonly Pick<WeightedJoint, "jointIndex" | "membershipWeight">[] {
  const candidates = new Map<number, number>();
  for (const membership of memberships) {
    for (const jointName of BODY_GROUP_JOINTS[membership.bodyGroup] ?? []) {
      const jointIndex = jointIndexes.get(jointName);
      if (jointIndex !== undefined && rig.skeleton.enabledFlags[jointIndex]) {
        candidates.set(jointIndex, Math.max(candidates.get(jointIndex) ?? 0, membership.weight));
      }
    }
  }
  if (candidates.size === 0) {
    rig.skeleton.enabledFlags.forEach((enabled, index) => {
      if (enabled) {
        candidates.set(index, 1);
      }
    });
  }
  return [...candidates].map(([jointIndex, membershipWeight]) => ({
    jointIndex,
    membershipWeight,
  }));
}

function nearestEnabledJoint(
  rig: RigArtifact,
  vertexIndex: number,
  restPositions: Float32Array,
): WeightedJoint {
  const x = restPositions[vertexIndex * 2] ?? 0;
  const y = restPositions[vertexIndex * 2 + 1] ?? 0;
  let nearest = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  rig.skeleton.enabledFlags.forEach((enabled, jointIndex) => {
    if (!enabled) {
      return;
    }
    const distance = Math.hypot(
      (rig.skeleton.restPositions[jointIndex * 2] ?? 0) - x,
      (rig.skeleton.restPositions[jointIndex * 2 + 1] ?? 0) - y,
    );
    if (distance < nearestDistance) {
      nearest = jointIndex;
      nearestDistance = distance;
    }
  });
  return { jointIndex: nearest, distance: nearestDistance, membershipWeight: 1 };
}

function meanPositiveDistance(influences: readonly WeightedJoint[]): number {
  const positive = influences.filter(({ distance }) => distance > 1e-6);
  return positive.length === 0
    ? 1
    : positive.reduce((sum, { distance }) => sum + distance, 0) / positive.length;
}

function interpolateAngle(from: number, to: number, progress: number): number {
  const fullTurn = Math.PI * 2;
  const delta = ((((to - from + Math.PI) % fullTurn) + fullTurn) % fullTurn) - Math.PI;
  return from + delta * progress;
}

function footChain(runtime: SkeletalRuntime, footName: string): TwoBoneIkChain | null {
  const side = footName.match(/^(left|right)-foot$/u)?.[1];
  if (side === undefined) {
    return null;
  }
  const rootJointIndex = runtime.jointIndexByName.get(`${side}-hip`);
  const middleJointIndex = runtime.jointIndexByName.get(`${side}-knee`);
  const endJointIndex = runtime.jointIndexByName.get(footName);
  if (
    rootJointIndex === undefined ||
    middleJointIndex === undefined ||
    endJointIndex === undefined ||
    runtime.parentIndices[middleJointIndex] !== rootJointIndex ||
    runtime.parentIndices[endJointIndex] !== middleJointIndex
  ) {
    return null;
  }
  return { rootJointIndex, middleJointIndex, endJointIndex };
}

function footContactStrength(startMs: number, endMs: number, sourceTimeMs: number): number {
  const edgeDistanceMs = Math.min(sourceTimeMs - startMs, endMs - sourceTimeMs);
  const progress = Math.max(0, Math.min(1, edgeDistanceMs / FOOT_CONTACT_TRANSITION_MS));
  return progress * progress * (3 - 2 * progress);
}

function assertRuntimeBuffer(buffer: Float32Array, length: number, name: string): void {
  if (!(buffer instanceof Float32Array) || buffer.length !== length) {
    throw new TypeError(`${name} must be a Float32Array with ${length} entries`);
  }
}
