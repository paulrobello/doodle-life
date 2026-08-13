import type { FaceControlRegion, RigArtifact } from "@doodle-life/rig-format";
import { HAND_AUTHORED_FIXTURE_RIG } from "@doodle-life/rig-format/fixture";
import { describe, expect, it } from "vitest";
import { composeFaceLayerTransform, resolveFacePose } from "./stageModel";

function rigWithFaceVertices(restPositions: readonly number[]): RigArtifact {
  const vertexCount = restPositions.length / 2;
  const region: FaceControlRegion = {
    name: "left-eye",
    vertexIndices: Array.from({ length: vertexCount }, (_, index) => index),
  };
  return {
    ...HAND_AUTHORED_FIXTURE_RIG,
    mesh: {
      ...HAND_AUTHORED_FIXTURE_RIG.mesh,
      restPositions,
      textureUVs: new Array(restPositions.length).fill(0),
      triangleIndices: vertexCount >= 3 ? [0, 1, 2] : [],
      bodyGroupPerTriangle: vertexCount >= 3 ? ["head"] : [],
    },
    faceControlRegions: [region],
  };
}

function transformVertices(
  positions: readonly number[],
  transform: readonly [number, number, number, number, number, number],
): number[] {
  const [a, b, c, d, tx, ty] = transform;
  return positions.map((_coordinate, index) => {
    const vertex = Math.floor(index / 2) * 2;
    const x = positions[vertex] ?? 0;
    const y = positions[vertex + 1] ?? 0;
    return index % 2 === 0 ? a * x + c * y + tx : b * x + d * y + ty;
  });
}

describe("affine face binding", () => {
  it("fits non-uniform scale and shear and maps the layer anchor", () => {
    const rest = [0, 0, 10, 0, 0, 10, 10, 10];
    const rig = rigWithFaceVertices(rest);
    const current = transformVertices(rest, [2, -0.25, 0.5, 1.5, 3, -4]);

    const pose = resolveFacePose(
      rig,
      rig.faceControlRegions?.[0] as FaceControlRegion,
      current,
      2,
      7,
    );

    expect(pose).toMatchObject({ a: 2, b: -0.25, c: 0.5, d: 1.5, x: 10.5, y: 6 });
    expect(rest).toEqual([0, 0, 10, 0, 0, 10, 10, 10]);
    expect(current).toEqual(transformVertices(rest, [2, -0.25, 0.5, 1.5, 3, -4]));
  });

  it("composes Blink and Talk-style local deformation after the parent affine transform", () => {
    const rest = [0, 0, 10, 0, 0, 10, 10, 10];
    const rig = rigWithFaceVertices(rest);
    const current = transformVertices(rest, [2, -0.25, 0.5, 1.5, 3, -4]);
    const pose = resolveFacePose(
      rig,
      rig.faceControlRegions?.[0] as FaceControlRegion,
      current,
      2,
      7,
    );

    const output = { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 };
    const composed = composeFaceLayerTransform(pose, 1, 0.08, output, 4, 5);

    expect(composed).toBe(output);
    expect(composed).toEqual({ a: 2, b: -0.25, c: 0.04, d: 0.12, tx: 2.3, ty: 6.4 });
    expect({
      x: composed.a * 4 + composed.c * 5 + composed.tx,
      y: composed.b * 4 + composed.d * 5 + composed.ty,
    }).toEqual({ x: pose.x, y: pose.y });
  });

  it("uses deterministic finite fallbacks for collinear, coincident, and invalid regions", () => {
    const collinear = [0, 0, 5, 0, 10, 0];
    const collinearRig = rigWithFaceVertices(collinear);
    const collinearCurrent = transformVertices(collinear, [2, 0, 0, 1, 4, 6]);
    const region = collinearRig.faceControlRegions?.[0] as FaceControlRegion;
    const first = resolveFacePose(collinearRig, region, collinearCurrent, 3, 2);
    const second = resolveFacePose(collinearRig, region, collinearCurrent, 3, 2);
    expect(second).toEqual(first);
    expect(Object.values(first).every(Number.isFinite)).toBe(true);

    const coincidentRig = rigWithFaceVertices([2, 2, 2, 2, 2, 2]);
    const coincident = resolveFacePose(
      coincidentRig,
      coincidentRig.faceControlRegions?.[0] as FaceControlRegion,
      [7, 9, 7, 9, 7, 9],
      2,
      2,
    );
    expect(coincident).toMatchObject({ a: 1, b: 0, c: 0, d: 1, x: 7, y: 9 });

    const invalid = resolveFacePose(collinearRig, region, [Number.NaN, 0], 3, 2);
    expect(Object.values(invalid).every(Number.isFinite)).toBe(true);
  });
});
