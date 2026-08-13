import type { RigArtifact } from "@doodle-life/rig-format";
import { HAND_AUTHORED_FIXTURE_RIG } from "@doodle-life/rig-format/fixture";
import { describe, expect, it } from "vitest";

import {
  createSkeletalRuntime,
  evaluateForwardKinematics,
  skinVerticesLinearBlend,
} from "./skeletalMotion";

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
});

describe("mesh-geodesic linear blend skinning", () => {
  it("binds every vertex to at most four nonnegative normalized joint weights", () => {
    const runtime = createSkeletalRuntime(HAND_AUTHORED_FIXTURE_RIG);

    for (let vertex = 0; vertex < runtime.vertexCount; vertex += 1) {
      const count = runtime.skinInfluenceCounts[vertex] ?? 0;
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThanOrEqual(4);
      let total = 0;
      for (let influence = 0; influence < count; influence += 1) {
        const weight = runtime.skinWeights[vertex * 4 + influence] ?? -1;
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
      runtime.skinJointIndices.slice(rightHandVertex * 4, rightHandVertex * 4 + 4),
    ).map((index) => rig.skeleton.jointNames[index]);

    expect(weightedJoints).toContain("right-hand");
    expect(weightedJoints).not.toEqual(
      expect.arrayContaining(["left-hip", "left-foot", "right-hip", "right-foot"]),
    );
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
