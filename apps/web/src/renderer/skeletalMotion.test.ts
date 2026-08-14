import {
  type JointMotionClip,
  type RigArtifact,
  sampleJointMotionClip,
} from "@doodle-life/rig-format";
import { HAND_AUTHORED_FIXTURE_RIG } from "@doodle-life/rig-format/fixture";
import { describe, expect, it } from "vitest";
import { createCuratedJointMotionLibrary } from "../puppet/motionLibrary";
import {
  accumulateJointRootMotion,
  applyAuthoredFootContacts,
  createFootLockWorkspace,
  createSkeletalRuntime,
  evaluateForwardKinematics,
  MAX_SKIN_INFLUENCES,
  skinVerticesLinearBlend,
  solveTwoBoneIk,
} from "./skeletalMotion";
import { createPlaybackClock, samplePlaybackClock } from "./stageModel";

describe("skeletal forward kinematics", () => {
  it("evaluates topological rotations and root translation without changing bone lengths", () => {
    const runtime = createSkeletalRuntime(HAND_AUTHORED_FIXTURE_RIG);
    const rotations = new Float32Array(runtime.jointCount);
    rotations[jointIndex(runtime.rig, "right-shoulder")] = Math.PI / 2;
    rotations[jointIndex(runtime.rig, "right-hand")] = -Math.PI / 3;
    const positions = new Float32Array(runtime.jointCount * 2);
    const worldRotations = new Float32Array(runtime.jointCount);

    evaluateForwardKinematics(
      runtime,
      rotations,
      new Float32Array([11, -7]),
      positions,
      worldRotations,
    );

    expect(Array.from(positions.slice(0, 2))).toEqual([43, 49]);
    for (let index = 1; index < runtime.jointCount; index += 1) {
      const parent = runtime.parentIndices[index] ?? -1;
      expect(boneLength(positions, parent, index)).toBeCloseTo(
        boneLength(runtime.restJointPositions, parent, index),
        5,
      );
    }
  });

  it("locks a two-bone endpoint while preserving lengths and the authored bend branch", () => {
    const runtime = createSkeletalRuntime(HAND_AUTHORED_FIXTURE_RIG);
    const root = jointIndex(runtime.rig, "pelvis");
    const middle = jointIndex(runtime.rig, "left-hip");
    const end = jointIndex(runtime.rig, "left-foot");
    const rotations = new Float32Array(runtime.jointCount);
    const positions = new Float32Array(runtime.jointCount * 2);
    const worldRotations = new Float32Array(runtime.jointCount);
    const rootTranslation = new Float32Array([4, -3]);
    const target = { x: 38, y: 83 };

    evaluateForwardKinematics(runtime, rotations, rootTranslation, positions, worldRotations);
    const authoredBranch = bendBranch(positions, root, middle, target.x, target.y);
    const upperLength = boneLength(positions, root, middle);
    const lowerLength = boneLength(positions, middle, end);

    solveTwoBoneIk(
      runtime,
      rotations,
      positions,
      worldRotations,
      { rootJointIndex: root, middleJointIndex: middle, endJointIndex: end },
      target.x,
      target.y,
    );
    evaluateForwardKinematics(runtime, rotations, rootTranslation, positions, worldRotations);

    expect(
      Math.hypot((positions[end * 2] ?? 0) - target.x, (positions[end * 2 + 1] ?? 0) - target.y),
    ).toBeLessThan(1e-4);
    expect(boneLength(positions, root, middle)).toBeCloseTo(upperLength, 5);
    expect(boneLength(positions, middle, end)).toBeCloseTo(lowerLength, 5);
    expect(bendBranch(positions, root, middle, target.x, target.y)).toBe(authoredBranch);

    const adjacentTarget = { x: target.x + 0.2, y: target.y - 0.1 };
    solveTwoBoneIk(
      runtime,
      rotations,
      positions,
      worldRotations,
      { rootJointIndex: root, middleJointIndex: middle, endJointIndex: end },
      adjacentTarget.x,
      adjacentTarget.y,
    );
    evaluateForwardKinematics(runtime, rotations, rootTranslation, positions, worldRotations);
    expect(bendBranch(positions, root, middle, adjacentTarget.x, adjacentTarget.y)).toBe(
      authoredBranch,
    );
  });

  it("accumulates each completed walk and run loop once across pause, resume, and switching", () => {
    const clips = createCuratedJointMotionLibrary();
    for (const [id, stride] of [
      ["walk", 0.22],
      ["run", 0.42],
    ] as const) {
      const clip = jointClipById(clips, id);
      const authoredRoots = clip.frames.map((frame) => frame.rootTranslation[0]);
      expect(authoredRoots[0]).toBe(0);
      expect(authoredRoots.at(-1)).toBeCloseTo(stride, 10);
      for (let index = 1; index < authoredRoots.length; index += 1) {
        expect(authoredRoots[index]).toBeGreaterThan(authoredRoots[index - 1] ?? Infinity);
      }
      const samples = [
        0,
        clip.durationMs / 2,
        clip.durationMs - 1,
        clip.durationMs,
        clip.durationMs + 1,
        clip.durationMs * 3 + clip.durationMs / 2,
      ].map((timeMs) => sampleAccumulatedRootX(clip, timeMs));
      for (let index = 1; index < samples.length; index += 1) {
        expect(samples[index]).toBeGreaterThan(samples[index - 1] ?? Infinity);
      }
      expect(sampleAccumulatedRootX(clip, clip.durationMs)).toBeCloseTo(stride, 6);
      expect(sampleAccumulatedRootX(clip, clip.durationMs * 3)).toBeCloseTo(stride * 3, 6);
    }

    const walk = jointClipById(clips, "walk");
    let playback = samplePlaybackClock(createPlaybackClock("walk"), "walk", true, 1_000);
    playback = samplePlaybackClock(playback.clock, "walk", true, 3_500);
    const beforePause = sampleAccumulatedRootX(walk, playback.timeMs);
    playback = samplePlaybackClock(playback.clock, "walk", false, 3_500);
    playback = samplePlaybackClock(playback.clock, "walk", false, 9_000);
    expect(sampleAccumulatedRootX(walk, playback.timeMs)).toBeCloseTo(beforePause, 10);
    playback = samplePlaybackClock(playback.clock, "walk", true, 10_000);
    playback = samplePlaybackClock(playback.clock, "walk", true, 10_100);
    expect(sampleAccumulatedRootX(walk, playback.timeMs)).toBeGreaterThan(beforePause);
    playback = samplePlaybackClock(playback.clock, "run", true, 10_200);
    expect(playback.timeMs).toBe(0);
    expect(sampleAccumulatedRootX(jointClipById(clips, "run"), playback.timeMs)).toBe(0);
  });

  it("consumes authored contacts to lock feet with stable lengths and smooth transition edges", () => {
    const rig = fixtureRigWithKnees();
    const runtime = createSkeletalRuntime(rig);
    const clip = jointClipById(createCuratedJointMotionLibrary(), "walk");
    const leftHip = rig.skeleton.jointNames.indexOf("left-hip");
    const leftKnee = rig.skeleton.jointNames.indexOf("left-knee");
    const leftFoot = rig.skeleton.jointNames.indexOf("left-foot");
    const lockedSamples = [160, 260, 500].map((timeMs) => ({
      timeMs,
      ...sampleLockedFoot(runtime, clip, timeMs, leftFoot),
    }));

    for (const sample of lockedSamples) {
      expect(sample.activeFootJoints).toEqual(["left-foot"]);
      expect(sample.maximumErrorPixels, `foot lock error at ${sample.timeMs} ms`).toBeLessThan(
        1e-4,
      );
      expect(boneLength(sample.positions, leftHip, leftKnee)).toBeCloseTo(
        boneLength(runtime.restJointPositions, leftHip, leftKnee),
        5,
      );
      expect(boneLength(sample.positions, leftKnee, leftFoot)).toBeCloseTo(
        boneLength(runtime.restJointPositions, leftKnee, leftFoot),
        5,
      );
    }
    const lockedFootPositions = lockedSamples.map((sample) => [
      sample.positions[leftFoot * 2] ?? 0,
      sample.positions[leftFoot * 2 + 1] ?? 0,
    ]);
    expect(pointDistance(lockedFootPositions[0], lockedFootPositions[1])).toBeLessThan(1e-4);
    expect(pointDistance(lockedFootPositions[1], lockedFootPositions[2])).toBeLessThan(1e-4);

    const transitionSamples = [76, 78, 80, 82, 84].map(
      (timeMs) => sampleLockedFoot(runtime, clip, timeMs, leftFoot).positions,
    );
    const transitionDeltas = transitionSamples
      .slice(1)
      .map((positions, index) =>
        pointDistance(
          [
            transitionSamples[index]?.[leftFoot * 2] ?? 0,
            transitionSamples[index]?.[leftFoot * 2 + 1] ?? 0,
          ],
          [positions[leftFoot * 2] ?? 0, positions[leftFoot * 2 + 1] ?? 0],
        ),
      );
    expect(Math.max(...transitionDeltas)).toBeLessThan(0.5);
  });
});

describe("mesh-geodesic linear blend skinning", () => {
  it("binds every vertex to at most six nonnegative normalized joint weights", () => {
    const runtime = createSkeletalRuntime(HAND_AUTHORED_FIXTURE_RIG);

    for (let vertex = 0; vertex < runtime.vertexCount; vertex += 1) {
      const count = runtime.skinInfluenceCounts[vertex] ?? 0;
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThanOrEqual(MAX_SKIN_INFLUENCES);
      let total = 0;
      for (let influence = 0; influence < count; influence += 1) {
        const weight = runtime.skinWeights[vertex * MAX_SKIN_INFLUENCES + influence] ?? -1;
        expect(weight).toBeGreaterThanOrEqual(0);
        total += weight;
      }
      expect(total).toBeCloseTo(1, 5);
    }
  });

  it("does not give a hand leg influence when the hand rests beside the hip", () => {
    const rig = rigWithRightHandBesideHip();
    const runtime = createSkeletalRuntime(rig);
    const rightHandVertex = 9;
    const weightedJoints = Array.from(
      runtime.skinJointIndices.slice(
        rightHandVertex * MAX_SKIN_INFLUENCES,
        rightHandVertex * MAX_SKIN_INFLUENCES + MAX_SKIN_INFLUENCES,
      ),
    ).map((index) => rig.skeleton.jointNames[index]);

    expect(weightedJoints).toContain("right-hand");
    expect(weightedJoints).not.toEqual(
      expect.arrayContaining(["left-hip", "left-foot", "right-hip", "right-foot"]),
    );
  });

  it("feeds pixel-space soft body memberships into the normalized LBS weights", () => {
    const vertexIndex = 4;
    const torsoWeighted = createSkeletalRuntime(
      rigWithVertexMemberships(vertexIndex, [
        { bodyGroup: "torso", weight: 0.95 },
        { bodyGroup: "left-arm", weight: 0.05 },
      ]),
    );
    const armWeighted = createSkeletalRuntime(
      rigWithVertexMemberships(vertexIndex, [
        { bodyGroup: "torso", weight: 0.05 },
        { bodyGroup: "left-arm", weight: 0.95 },
      ]),
    );

    expect(leftArmInfluence(armWeighted, vertexIndex)).toBeGreaterThan(
      leftArmInfluence(torsoWeighted, vertexIndex),
    );
    expect(normalizedInfluenceTotal(armWeighted, vertexIndex)).toBeCloseTo(1, 5);
    expect(normalizedInfluenceTotal(torsoWeighted, vertexIndex)).toBeCloseTo(1, 5);
  });

  it("limits Wave shoulder rotation to anatomically valid torso-to-one-arm seams", () => {
    const vertexIndex = 5;
    const exclusiveTorso = createSkeletalRuntime(
      rigWithVertexMemberships(vertexIndex, [{ bodyGroup: "torso", weight: 1 }]),
    );
    const mixedSeam = createSkeletalRuntime(
      rigWithVertexMemberships(vertexIndex, [
        { bodyGroup: "torso", weight: 0.6 },
        { bodyGroup: "right-arm", weight: 0.4 },
      ]),
    );
    const directHeadArm = createSkeletalRuntime(
      rigWithConnectedBodyGroup(
        rigWithVertexMemberships(vertexIndex, [
          { bodyGroup: "head", weight: 0.4 },
          { bodyGroup: "right-arm", weight: 0.6 },
        ]),
        "head",
        vertexIndex,
      ),
    );
    const bothArmCenter = createSkeletalRuntime(
      rigWithConnectedBodyGroup(
        rigWithVertexMemberships(vertexIndex, [
          { bodyGroup: "torso", weight: 0.34 },
          { bodyGroup: "left-arm", weight: 0.33 },
          { bodyGroup: "right-arm", weight: 0.33 },
        ]),
        "left-arm",
        vertexIndex,
      ),
    );
    const hiddenHeadAdjacency = createSkeletalRuntime(
      rigWithVertexMemberships(vertexIndex, [
        { bodyGroup: "head", weight: 0.34 },
        { bodyGroup: "torso", weight: 0.33 },
        { bodyGroup: "right-arm", weight: 0.33 },
      ]),
    );
    const hiddenBothArmCenter = createSkeletalRuntime(
      rigWithVertexMemberships(vertexIndex, [
        { bodyGroup: "torso", weight: 0.34 },
        { bodyGroup: "left-arm", weight: 0.33 },
        { bodyGroup: "right-arm", weight: 0.33 },
      ]),
    );
    const armOwnedVertexIndex = 4;
    const armOwnedBothArmCenter = createSkeletalRuntime(
      rigWithOnlyConnectedBodyGroup(
        rigWithVertexMemberships(armOwnedVertexIndex, [
          { bodyGroup: "torso", weight: 0.34 },
          { bodyGroup: "left-arm", weight: 0.33 },
          { bodyGroup: "right-arm", weight: 0.33 },
        ]),
        "right-arm",
        armOwnedVertexIndex,
      ),
    );
    const armOwnedDominantRightSeam = createSkeletalRuntime(
      rigWithOnlyConnectedBodyGroup(
        rigWithVertexMemberships(armOwnedVertexIndex, [
          { bodyGroup: "right-arm", weight: 0.39 },
          { bodyGroup: "torso", weight: 0.38 },
          { bodyGroup: "left-arm", weight: 0.23 },
        ]),
        "right-arm",
        armOwnedVertexIndex,
      ),
    );
    const armOwnedNeckSeam = createSkeletalRuntime(
      rigWithConnectedBodyGroup(
        rigWithOnlyConnectedBodyGroup(
          rigWithVertexMemberships(armOwnedVertexIndex, [
            { bodyGroup: "right-arm", weight: 0.43 },
            { bodyGroup: "torso", weight: 0.34 },
            { bodyGroup: "head", weight: 0.23 },
          ]),
          "right-arm",
          armOwnedVertexIndex,
        ),
        "torso",
        6,
      ),
    );
    const wave = jointClipById(createCuratedJointMotionLibrary(), "wave");
    const rotations = sampleRigLocalRotations(exclusiveTorso, wave, wave.durationMs / 2);
    const rightShoulder = jointIndex(exclusiveTorso.rig, "right-shoulder");
    const rotationsWithoutShoulder = new Float32Array(rotations);
    rotationsWithoutShoulder[rightShoulder] = 0;
    const offset = vertexIndex * 2;
    const shoulderDisplacement = (
      runtime: ReturnType<typeof createSkeletalRuntime>,
      targetVertexIndex = vertexIndex,
    ): number => {
      const waveVertices = skinWithLocalRotations(runtime, rotations);
      const withoutShoulder = skinWithLocalRotations(runtime, rotationsWithoutShoulder);
      const targetOffset = targetVertexIndex * 2;
      return pointDistance(
        waveVertices.subarray(targetOffset, targetOffset + 2),
        withoutShoulder.subarray(targetOffset, targetOffset + 2),
      );
    };

    expect(Math.abs(rotations[rightShoulder] ?? 0)).toBeGreaterThan(0.8);
    for (const [label, excluded] of [
      ["exclusive torso", exclusiveTorso],
      ["direct head-arm adjacency", directHeadArm],
      ["both-arm center", bothArmCenter],
      ["hidden head adjacency", hiddenHeadAdjacency],
      ["hidden both-arm center", hiddenBothArmCenter],
    ] as const) {
      expect(jointInfluence(excluded, vertexIndex, "right-shoulder"), label).toBe(0);
      expect(shoulderDisplacement(excluded), label).toBeLessThan(1e-5);
    }
    expect(jointInfluence(armOwnedBothArmCenter, armOwnedVertexIndex, "right-shoulder")).toBe(0);
    expect(shoulderDisplacement(armOwnedBothArmCenter, armOwnedVertexIndex)).toBeLessThan(1e-5);
    expect(
      jointInfluence(armOwnedDominantRightSeam, armOwnedVertexIndex, "right-shoulder"),
    ).toBeGreaterThan(0);
    expect(shoulderDisplacement(armOwnedDominantRightSeam, armOwnedVertexIndex)).toBeGreaterThan(1);
    expect(jointInfluence(armOwnedNeckSeam, armOwnedVertexIndex, "right-shoulder")).toBeGreaterThan(
      0,
    );
    expect(shoulderDisplacement(armOwnedNeckSeam, armOwnedVertexIndex)).toBeGreaterThan(1);
    expect(armOwnedNeckSeam.skinInfluenceCounts[armOwnedVertexIndex]).toBe(5);
    expect(jointInfluence(bothArmCenter, vertexIndex, "left-shoulder")).toBe(0);
    expect(jointInfluence(mixedSeam, vertexIndex, "right-shoulder")).toBeGreaterThan(0);
    expect(shoulderDisplacement(mixedSeam)).toBeGreaterThan(1);
    const seamWave = skinWithLocalRotations(mixedSeam, rotations);
    expect(
      pointDistance(seamWave.subarray(offset, offset + 2), [
        mixedSeam.restVertexPositions[offset] ?? 0,
        mixedSeam.restVertexPositions[offset + 1] ?? 0,
      ]),
    ).toBeGreaterThan(1);
  });

  it("ignores soft memberships outside a vertex's adjacent triangle groups", () => {
    const headVertex = 0;
    const runtime = createSkeletalRuntime(
      rigWithConnectedHead(
        rigWithVertexMemberships(headVertex, [
          { bodyGroup: "head", weight: 0.05 },
          { bodyGroup: "left-arm", weight: 0.95 },
        ]),
      ),
    );

    expect(bodyGroupInfluence(runtime, headVertex, "left-arm")).toBe(0);
    expect(normalizedInfluenceTotal(runtime, headVertex)).toBeCloseTo(1, 5);
  });

  it("keeps legacy dominant-body-group rigs compatible when memberships are absent", () => {
    const runtime = createSkeletalRuntime(rigWithoutVertexMemberships());

    for (let vertexIndex = 0; vertexIndex < runtime.vertexCount; vertexIndex += 1) {
      expect(normalizedInfluenceTotal(runtime, vertexIndex)).toBeCloseTo(1, 5);
    }
    expect(jointInfluence(runtime, 0, "head")).toBeGreaterThan(0);
    expect(jointInfluence(runtime, 4, "left-shoulder")).toBeGreaterThan(0);
    expect(jointInfluence(runtime, 6, "left-hip")).toBeGreaterThan(0);
  });

  it("reuses caller-owned FK and skinned vertex buffers", () => {
    const runtime = createSkeletalRuntime(HAND_AUTHORED_FIXTURE_RIG);
    const rotations = new Float32Array(runtime.jointCount);
    rotations[jointIndex(runtime.rig, "right-shoulder")] = Math.PI / 4;
    const positions = new Float32Array(runtime.jointCount * 2);
    const worldRotations = new Float32Array(runtime.jointCount);
    const vertices = new Float32Array(runtime.vertexCount * 2);

    evaluateForwardKinematics(runtime, rotations, new Float32Array(2), positions, worldRotations);
    const first = skinVerticesLinearBlend(runtime, positions, worldRotations, vertices);
    const repeated = skinVerticesLinearBlend(runtime, positions, worldRotations, vertices);

    expect(first).toBe(vertices);
    expect(repeated).toBe(vertices);
    expect(Array.from(vertices)).not.toEqual(runtime.rig.mesh.restPositions);
  });
});

function jointIndex(rig: RigArtifact, name: string): number {
  const index = rig.skeleton.jointNames.indexOf(name);
  if (index < 0) {
    throw new Error(`Missing fixture joint ${name}`);
  }
  return index;
}

function boneLength(positions: ArrayLike<number>, parent: number, child: number): number {
  return Math.hypot(
    (positions[child * 2] ?? 0) - (positions[parent * 2] ?? 0),
    (positions[child * 2 + 1] ?? 0) - (positions[parent * 2 + 1] ?? 0),
  );
}

function bendBranch(
  positions: ArrayLike<number>,
  root: number,
  middle: number,
  targetX: number,
  targetY: number,
): number {
  const rootX = positions[root * 2] ?? 0;
  const rootY = positions[root * 2 + 1] ?? 0;
  const middleX = positions[middle * 2] ?? 0;
  const middleY = positions[middle * 2 + 1] ?? 0;
  return Math.sign((targetX - rootX) * (middleY - rootY) - (targetY - rootY) * (middleX - rootX));
}

function rigWithRightHandBesideHip(): RigArtifact {
  const hand = jointIndex(HAND_AUTHORED_FIXTURE_RIG, "right-hand");
  const hip = jointIndex(HAND_AUTHORED_FIXTURE_RIG, "right-hip");
  const restPositions = [...HAND_AUTHORED_FIXTURE_RIG.skeleton.restPositions];
  restPositions[hand * 2] = (restPositions[hip * 2] ?? 0) + 1;
  restPositions[hand * 2 + 1] = (restPositions[hip * 2 + 1] ?? 0) + 1;
  return {
    ...HAND_AUTHORED_FIXTURE_RIG,
    skeleton: { ...HAND_AUTHORED_FIXTURE_RIG.skeleton, restPositions },
  };
}

function rigWithVertexMemberships(
  vertexIndex: number,
  memberships: NonNullable<RigArtifact["mesh"]["bodyGroupMembershipsPerVertex"]>[number],
): RigArtifact {
  const perVertex: Array<typeof memberships> = [
    ...(HAND_AUTHORED_FIXTURE_RIG.mesh.bodyGroupMembershipsPerVertex ?? []),
  ];
  perVertex[vertexIndex] = memberships;
  return {
    ...HAND_AUTHORED_FIXTURE_RIG,
    mesh: {
      ...HAND_AUTHORED_FIXTURE_RIG.mesh,
      bodyGroupMembershipsPerVertex: perVertex,
    },
  };
}

function rigWithoutVertexMemberships(): RigArtifact {
  const mesh = HAND_AUTHORED_FIXTURE_RIG.mesh;
  return {
    ...HAND_AUTHORED_FIXTURE_RIG,
    mesh: {
      coordinateSpace: mesh.coordinateSpace,
      restPositions: mesh.restPositions,
      textureUVs: mesh.textureUVs,
      triangleIndices: mesh.triangleIndices,
      bodyGroupPerTriangle: mesh.bodyGroupPerTriangle,
    },
  };
}

function rigWithConnectedHead(rig: RigArtifact): RigArtifact {
  return rigWithConnectedBodyGroup(rig, "head", 4);
}

function rigWithConnectedBodyGroup(
  rig: RigArtifact,
  bodyGroup: string,
  vertexIndex: number,
): RigArtifact {
  return {
    ...rig,
    mesh: {
      ...rig.mesh,
      triangleIndices: [...rig.mesh.triangleIndices, 2, 3, vertexIndex],
      bodyGroupPerTriangle: [...rig.mesh.bodyGroupPerTriangle, bodyGroup],
    },
  };
}

function rigWithOnlyConnectedBodyGroup(
  rig: RigArtifact,
  bodyGroup: string,
  vertexIndex: number,
): RigArtifact {
  return {
    ...rig,
    mesh: {
      ...rig.mesh,
      bodyGroupPerTriangle: rig.mesh.bodyGroupPerTriangle.map((current, triangleIndex) =>
        rig.mesh.triangleIndices
          .slice(triangleIndex * 3, triangleIndex * 3 + 3)
          .includes(vertexIndex)
          ? bodyGroup
          : current,
      ),
    },
  };
}

function leftArmInfluence(
  runtime: ReturnType<typeof createSkeletalRuntime>,
  vertexIndex: number,
): number {
  const leftArmJoints = new Set(["left-shoulder", "left-hand"]);
  let total = 0;
  const count = runtime.skinInfluenceCounts[vertexIndex] ?? 0;
  for (let influenceIndex = 0; influenceIndex < count; influenceIndex += 1) {
    const offset = vertexIndex * MAX_SKIN_INFLUENCES + influenceIndex;
    const jointName = runtime.rig.skeleton.jointNames[runtime.skinJointIndices[offset] ?? -1];
    if (jointName !== undefined && leftArmJoints.has(jointName)) {
      total += runtime.skinWeights[offset] ?? 0;
    }
  }
  return total;
}

function bodyGroupInfluence(
  runtime: ReturnType<typeof createSkeletalRuntime>,
  vertexIndex: number,
  bodyGroup: "left-arm" | "right-arm",
): number {
  const groupJoints = new Set(
    bodyGroup === "left-arm"
      ? ["left-shoulder", "left-elbow", "left-hand"]
      : ["right-shoulder", "right-elbow", "right-hand"],
  );
  let total = 0;
  const count = runtime.skinInfluenceCounts[vertexIndex] ?? 0;
  for (let influenceIndex = 0; influenceIndex < count; influenceIndex += 1) {
    const offset = vertexIndex * MAX_SKIN_INFLUENCES + influenceIndex;
    const jointName = runtime.rig.skeleton.jointNames[runtime.skinJointIndices[offset] ?? -1];
    if (jointName !== undefined && groupJoints.has(jointName)) {
      total += runtime.skinWeights[offset] ?? 0;
    }
  }
  return total;
}

function jointInfluence(
  runtime: ReturnType<typeof createSkeletalRuntime>,
  vertexIndex: number,
  jointName: string,
): number {
  let total = 0;
  const count = runtime.skinInfluenceCounts[vertexIndex] ?? 0;
  for (let influenceIndex = 0; influenceIndex < count; influenceIndex += 1) {
    const offset = vertexIndex * MAX_SKIN_INFLUENCES + influenceIndex;
    const influenceName = runtime.rig.skeleton.jointNames[runtime.skinJointIndices[offset] ?? -1];
    if (influenceName === jointName) {
      total += runtime.skinWeights[offset] ?? 0;
    }
  }
  return total;
}

function normalizedInfluenceTotal(
  runtime: ReturnType<typeof createSkeletalRuntime>,
  vertexIndex: number,
): number {
  let total = 0;
  const count = runtime.skinInfluenceCounts[vertexIndex] ?? 0;
  for (let influenceIndex = 0; influenceIndex < count; influenceIndex += 1) {
    total += runtime.skinWeights[vertexIndex * MAX_SKIN_INFLUENCES + influenceIndex] ?? 0;
  }
  return total;
}

function jointClipById(clips: readonly JointMotionClip[], id: string): JointMotionClip {
  const clip = clips.find((candidate) => candidate.id === id);
  if (clip === undefined) {
    throw new Error(`Missing ${id} joint clip`);
  }
  return clip;
}

function sampleAccumulatedRootX(clip: JointMotionClip, timeMs: number): number {
  const rotations = new Float32Array(clip.jointNames.length);
  const sampledRoot = new Float32Array(2);
  const accumulatedRoot = new Float32Array(2);
  sampleJointMotionClip(clip, timeMs, rotations, sampledRoot);
  accumulateJointRootMotion(clip, timeMs, sampledRoot, accumulatedRoot);
  return accumulatedRoot[0] ?? 0;
}

function sampleRigLocalRotations(
  runtime: ReturnType<typeof createSkeletalRuntime>,
  clip: JointMotionClip,
  timeMs: number,
): Float32Array {
  const sampledTrackRotations = new Float32Array(clip.jointNames.length);
  sampleJointMotionClip(clip, timeMs, sampledTrackRotations, new Float32Array(2));
  const localRotations = new Float32Array(runtime.jointCount);
  clip.jointNames.forEach((name, trackIndex) => {
    const rigIndex = runtime.jointIndexByName.get(name);
    if (rigIndex !== undefined) {
      localRotations[rigIndex] = sampledTrackRotations[trackIndex] ?? 0;
    }
  });
  return localRotations;
}

function skinWithLocalRotations(
  runtime: ReturnType<typeof createSkeletalRuntime>,
  localRotations: Float32Array,
): Float32Array {
  const positions = new Float32Array(runtime.jointCount * 2);
  const worldRotations = new Float32Array(runtime.jointCount);
  evaluateForwardKinematics(
    runtime,
    localRotations,
    new Float32Array(2),
    positions,
    worldRotations,
  );
  return skinVerticesLinearBlend(
    runtime,
    positions,
    worldRotations,
    new Float32Array(runtime.vertexCount * 2),
  );
}

function sampleLockedFoot(
  runtime: ReturnType<typeof createSkeletalRuntime>,
  clip: JointMotionClip,
  timeMs: number,
  footJointIndex: number,
): {
  readonly activeFootJoints: readonly string[];
  readonly maximumErrorPixels: number;
  readonly positions: Float32Array;
} {
  const sampledTrackRotations = new Float32Array(clip.jointNames.length);
  const localRotations = new Float32Array(runtime.jointCount);
  const normalizedRoot = new Float32Array(2);
  const root = new Float32Array(2);
  const sample = sampleJointMotionClip(clip, timeMs, sampledTrackRotations, normalizedRoot);
  accumulateJointRootMotion(clip, timeMs, normalizedRoot, normalizedRoot);
  clip.jointNames.forEach((name, trackIndex) => {
    const rigIndex = runtime.jointIndexByName.get(name);
    if (rigIndex !== undefined) {
      localRotations[rigIndex] = sampledTrackRotations[trackIndex] ?? 0;
    }
  });
  const [rootScaleX, rootScaleY] = boundsSize(runtime.rig.mesh.restPositions);
  root[0] = (normalizedRoot[0] ?? 0) * rootScaleX;
  root[1] = (normalizedRoot[1] ?? 0) * rootScaleY;
  const positions = new Float32Array(runtime.jointCount * 2);
  const rotations = new Float32Array(runtime.jointCount);
  evaluateForwardKinematics(runtime, localRotations, root, positions, rotations);
  const footLock = applyAuthoredFootContacts(
    runtime,
    clip,
    timeMs,
    sample.sourceTimeMs,
    localRotations,
    root,
    positions,
    rotations,
    rootScaleX,
    rootScaleY,
    createFootLockWorkspace(runtime, clip),
  );
  expect(positions[footJointIndex * 2]).toBeTypeOf("number");
  return { ...footLock, positions };
}

function fixtureRigWithKnees(): RigArtifact {
  const original = HAND_AUTHORED_FIXTURE_RIG.skeleton;
  return {
    ...HAND_AUTHORED_FIXTURE_RIG,
    skeleton: {
      jointNames: [
        "pelvis",
        "torso",
        "head",
        "left-shoulder",
        "left-hand",
        "right-shoulder",
        "right-hand",
        "left-hip",
        "left-knee",
        "left-foot",
        "right-hip",
        "right-knee",
        "right-foot",
      ],
      parentIndices: [-1, 0, 1, 1, 3, 1, 5, 0, 7, 8, 0, 10, 11],
      restPositions: [
        ...original.restPositions.slice(0, 14),
        26,
        56,
        10,
        73,
        22,
        90,
        38,
        56,
        54,
        73,
        42,
        90,
      ],
      confidence: Array.from({ length: 13 }, () => 1),
      visibility: Array.from({ length: 13 }, () => "visible" as const),
      enabledFlags: Array.from({ length: 13 }, () => true),
    },
  };
}

function boundsSize(positions: readonly number[]): readonly [number, number] {
  const xs = positions.filter((_, index) => index % 2 === 0);
  const ys = positions.filter((_, index) => index % 2 === 1);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
}

function pointDistance(left: ArrayLike<number>, right: ArrayLike<number>): number {
  return Math.hypot((left[0] ?? 0) - (right[0] ?? 0), (left[1] ?? 0) - (right[1] ?? 0));
}
