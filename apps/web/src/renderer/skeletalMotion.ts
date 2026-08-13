import { parseRigArtifact, type RigArtifact } from "@doodle-life/rig-format";

const MAX_SKIN_INFLUENCES = 4;

const BODY_GROUP_JOINTS: Readonly<Record<string, readonly string[]>> = {
  head: ["head", "torso"],
  torso: ["pelvis", "torso", "head", "left-shoulder", "right-shoulder", "left-hip", "right-hip"],
  "left-arm": ["left-shoulder", "left-elbow", "left-hand"],
  "right-arm": ["right-shoulder", "right-elbow", "right-hand"],
  "left-leg": ["left-hip", "left-knee", "left-foot"],
  "right-leg": ["right-hip", "right-knee", "right-foot"],
};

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
}

interface WeightedJoint {
  readonly jointIndex: number;
  readonly distance: number;
}

export function createSkeletalRuntime(rig: RigArtifact): SkeletalRuntime {
  const validatedRig = parseRigArtifact(rig);
  const jointCount = validatedRig.skeleton.jointNames.length;
  const vertexCount = validatedRig.mesh.restPositions.length / 2;
  const restVertexPositions = new Float32Array(validatedRig.mesh.restPositions);
  const bodyGroups = bodyGroupsByVertex(validatedRig, vertexCount);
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
    const candidates = candidateJointIndexes(
      validatedRig,
      bodyGroups[vertexIndex] ?? new Set(),
      jointIndexes,
    );
    const weighted = candidates
      .map(
        (jointIndex): WeightedJoint => ({
          jointIndex,
          distance: distancesByJoint[jointIndex]?.[vertexIndex] ?? Number.POSITIVE_INFINITY,
        }),
      )
      .filter(({ distance }) => Number.isFinite(distance))
      .sort((left, right) => left.distance - right.distance || left.jointIndex - right.jointIndex)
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
      const weight = 1 / (1 + influence.distance / distanceScale) ** 2;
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

function candidateJointIndexes(
  rig: RigArtifact,
  groups: ReadonlySet<string>,
  jointIndexes: ReadonlyMap<string, number>,
): readonly number[] {
  const candidates = new Set<number>();
  for (const group of groups) {
    for (const jointName of BODY_GROUP_JOINTS[group] ?? []) {
      const jointIndex = jointIndexes.get(jointName);
      if (jointIndex !== undefined && rig.skeleton.enabledFlags[jointIndex]) {
        candidates.add(jointIndex);
      }
    }
  }
  if (candidates.size === 0) {
    rig.skeleton.enabledFlags.forEach((enabled, index) => {
      if (enabled) {
        candidates.add(index);
      }
    });
  }
  return [...candidates];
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
  return { jointIndex: nearest, distance: nearestDistance };
}

function meanPositiveDistance(influences: readonly WeightedJoint[]): number {
  const positive = influences.filter(({ distance }) => distance > 1e-6);
  return positive.length === 0
    ? 1
    : positive.reduce((sum, { distance }) => sum + distance, 0) / positive.length;
}

function assertRuntimeBuffer(buffer: Float32Array, length: number, name: string): void {
  if (!(buffer instanceof Float32Array) || buffer.length !== length) {
    throw new TypeError(`${name} must be a Float32Array with ${length} entries`);
  }
}
