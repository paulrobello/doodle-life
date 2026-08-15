import { describe, expect, it } from "vitest";

import { createContourSupportMesh, type SupportMeshGeometry } from "./supportMesh";

const TORSO_GROUP = [
  {
    bodyGroup: "torso",
    points: [
      [5, 0],
      [5, 10],
    ],
  },
] as const;

describe("contour-constrained support mesh", () => {
  it("keeps disconnected legs separated and never triangulates the intentional gap", () => {
    const fixture = mask([
      "..######..",
      "..######..",
      "....##....",
      "....##....",
      "..##..##..",
      "..##..##..",
      "..##..##..",
      "..##..##..",
    ]);

    const mesh = createContourSupportMesh(fixture.width, fixture.height, fixture.data, TORSO_GROUP);

    expectMeshIntegrity(mesh, fixture.width, fixture.height);
    for (const triangle of triangles(mesh)) {
      const xs = triangle.map(([x]) => x);
      const ys = triangle.map(([, y]) => y);
      const liesBelowCrotch = Math.min(...ys) >= 4;
      expect(liesBelowCrotch && Math.min(...xs) <= 4 && Math.max(...xs) >= 6).toBe(false);
      expect(sampledTrianglePixels(triangle)).not.toContain("5,6");
    }
  });

  it("retains a hollow body's empty center while meshing its thin outline", () => {
    const fixture = mask([
      "............",
      "..########..",
      "..##....##..",
      "..##....##..",
      "..##....##..",
      "..##....##..",
      "..########..",
      ".....##.....",
      ".....##.....",
      "............",
    ]);

    const mesh = createContourSupportMesh(fixture.width, fixture.height, fixture.data, TORSO_GROUP);

    expectMeshIntegrity(mesh, fixture.width, fixture.height);
    const coveredPixels = triangles(mesh).flatMap(sampledTrianglePixels);
    expect(coveredPixels).not.toContain("5,3");
    expect(coveredPixels).not.toContain("6,5");
    expect(coveredPixels).toContain("5,8");
  });

  it("meshes one-pixel limbs and multiple disconnected components", () => {
    const fixture = mask([
      ".###.......",
      "..#........",
      "..#....##..",
      "..#....##..",
      "..#........",
      "..#........",
    ]);

    const mesh = createContourSupportMesh(fixture.width, fixture.height, fixture.data, TORSO_GROUP);

    expectMeshIntegrity(mesh, fixture.width, fixture.height);
    expect(triangles(mesh).some((triangle) => triangle.some(([x]) => x >= 7))).toBe(true);
    expect(triangles(mesh).some((triangle) => triangle.some(([x]) => x <= 3))).toBe(true);
    expect(
      triangles(mesh).some((triangle) => {
        const xs = triangle.map(([x]) => x);
        return Math.min(...xs) <= 3 && Math.max(...xs) >= 7;
      }),
    ).toBe(false);
  });

  it("assigns normalized pixel-space soft memberships and keeps a dominant triangle group", () => {
    const fixture = mask(["########", "########", "########", "########"]);
    const mesh = createContourSupportMesh(fixture.width, fixture.height, fixture.data, [
      {
        bodyGroup: "left-arm",
        points: [
          [1, 0],
          [1, 4],
        ],
      },
      {
        bodyGroup: "torso",
        points: [
          [4, 0],
          [4, 4],
        ],
      },
      {
        bodyGroup: "right-arm",
        points: [
          [7, 0],
          [7, 4],
        ],
      },
    ]);

    expect(mesh.bodyGroupMembershipsPerVertex).toHaveLength(mesh.restPositions.length / 2);
    for (const memberships of mesh.bodyGroupMembershipsPerVertex) {
      expect(memberships.reduce((sum, membership) => sum + membership.weight, 0)).toBeCloseTo(
        1,
        10,
      );
      expect(new Set(memberships.map(({ bodyGroup }) => bodyGroup))).toHaveLength(
        memberships.length,
      );
    }
    expect(new Set(mesh.bodyGroupPerTriangle)).toEqual(new Set(["left-arm", "torso", "right-arm"]));
  });

  it("keeps head and torso interiors exclusively owned by their axial groups", () => {
    const fixture = mask(Array.from({ length: 30 }, () => "##############################"));
    const mesh = createContourSupportMesh(fixture.width, fixture.height, fixture.data, [
      { bodyGroup: "head", points: [[15, 7]] },
      {
        bodyGroup: "torso",
        points: [
          [15, 17],
          [15, 27],
        ],
      },
      {
        bodyGroup: "left-arm",
        points: [
          [12, 17],
          [4, 15],
          [1, 12],
        ],
      },
      {
        bodyGroup: "right-arm",
        points: [
          [18, 17],
          [26, 12],
          [29, 9],
        ],
      },
      {
        bodyGroup: "left-leg",
        points: [
          [12, 27],
          [12, 29],
        ],
      },
      {
        bodyGroup: "right-leg",
        points: [
          [18, 27],
          [18, 29],
        ],
      },
    ]);

    const headGroups = triangleGroupsInRegion(
      mesh,
      (x, y) => ((x - 15) / 4.5) ** 2 + ((y - 7) / 5.5) ** 2 <= 1,
    );
    const torsoGroups = triangleGroupsInRegion(mesh, (x, y) => {
      if (y < 17 || y > 26) {
        return false;
      }
      const progress = (y - 17) / 9;
      const halfWidth = 3 + Math.sin(progress * Math.PI) * 2.5;
      return Math.abs(x - 15) <= halfWidth;
    });

    expect(headGroups.length).toBeGreaterThan(0);
    expect(torsoGroups.length).toBeGreaterThan(0);
    expect(headGroups).toContain("head");
    expect(headGroups.some((bodyGroup) => bodyGroup.endsWith("-arm"))).toBe(false);
    expect(headGroups.some((bodyGroup) => bodyGroup.endsWith("-leg"))).toBe(false);
    expect(new Set(torsoGroups)).toEqual(new Set(["torso"]));
  });

  it("keeps raised upper-arm triangles outside filled-torso ownership", () => {
    const fixture = mask(Array.from({ length: 70 }, () => "#".repeat(50)));
    const mesh = createContourSupportMesh(fixture.width, fixture.height, fixture.data, [
      { bodyGroup: "head", points: [[25, 10]] },
      {
        bodyGroup: "torso",
        points: [
          [25, 20],
          [25, 65],
        ],
      },
      {
        bodyGroup: "left-arm",
        points: [
          [18, 20],
          [8, 20],
          [1, 20],
        ],
      },
      {
        bodyGroup: "right-arm",
        points: [
          [32, 20],
          [41, 20],
          [48, 20],
        ],
      },
      {
        bodyGroup: "left-leg",
        points: [
          [21, 65],
          [18, 69],
        ],
      },
      {
        bodyGroup: "right-leg",
        points: [
          [29, 65],
          [32, 69],
        ],
      },
    ]);

    const raisedUpperArmGroups = triangleGroupsInRegion(mesh, (x, y) => {
      const shoulderToElbowX = 9;
      const shoulderToElbowY = 0;
      const squaredLength = shoulderToElbowX ** 2 + shoulderToElbowY ** 2;
      const projection =
        ((x - 32) * shoulderToElbowX + (y - 20) * shoulderToElbowY) / squaredLength;
      const distance =
        Math.abs(shoulderToElbowX * (y - 20) - shoulderToElbowY * (x - 32)) /
        Math.sqrt(squaredLength);
      return projection >= 0.25 && projection <= 0.95 && distance <= 2;
    });

    expect(raisedUpperArmGroups.length).toBeGreaterThan(0);
    expect(new Set(raisedUpperArmGroups)).toEqual(new Set(["right-arm"]));
  });

  it("keeps a wide hollow torso contour exclusively torso-owned", () => {
    const fixture = segmentedMask(50, 70, [
      segment(18, 20, 15, 38),
      segment(15, 38, 20, 58),
      segment(20, 58, 30, 58),
      segment(30, 58, 39, 38),
      segment(39, 38, 32, 20),
      segment(32, 20, 18, 20),
      segment(18, 20, 1, 20),
      segment(32, 20, 48, 20),
      segment(20, 58, 18, 69),
      segment(30, 58, 34, 69),
      segment(25, 20, 25, 15),
      segment(20, 5, 30, 5),
      segment(30, 5, 30, 15),
      segment(30, 15, 20, 15),
      segment(20, 15, 20, 5),
    ]);
    const mesh = createContourSupportMesh(fixture.width, fixture.height, fixture.data, [
      { bodyGroup: "head", points: [[25, 10]] },
      {
        bodyGroup: "torso",
        points: [
          [25, 20],
          [25, 58],
        ],
      },
      {
        bodyGroup: "left-arm",
        points: [
          [18, 20],
          [8, 20],
          [1, 20],
        ],
      },
      {
        bodyGroup: "right-arm",
        points: [
          [32, 20],
          [41, 20],
          [48, 20],
        ],
      },
      {
        bodyGroup: "left-leg",
        points: [
          [20, 58],
          [18, 69],
        ],
      },
      {
        bodyGroup: "right-leg",
        points: [
          [30, 58],
          [34, 69],
        ],
      },
    ]);

    const torsoGroups = triangleGroupsInRegion(mesh, (_x, y) => y >= 24 && y <= 56);
    const rightArmGroups = triangleGroupsInRegion(mesh, (x, y) => x >= 36 && Math.abs(y - 20) <= 1);
    const leftLegGroups = triangleGroupsInRegion(mesh, (x, y) => x <= 22 && y >= 62);
    const rightLegGroups = triangleGroupsInRegion(mesh, (x, y) => x >= 28 && y >= 62);

    expect(torsoGroups.length).toBeGreaterThan(0);
    expect(new Set(torsoGroups)).toEqual(new Set(["torso"]));
    expect(new Set(rightArmGroups)).toEqual(new Set(["right-arm"]));
    expect(new Set(leftLegGroups)).toEqual(new Set(["left-leg"]));
    expect(new Set(rightLegGroups)).toEqual(new Set(["right-leg"]));
  });
});

function mask(rows: readonly string[]): {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
} {
  const width = rows[0]?.length ?? 0;
  expect(width).toBeGreaterThan(0);
  expect(rows.every((row) => row.length === width)).toBe(true);
  return {
    width,
    height: rows.length,
    data: Uint8ClampedArray.from(
      rows.flatMap((row) => [...row].map((cell) => (cell === "#" ? 255 : 0))),
    ),
  };
}

function segmentedMask(
  width: number,
  height: number,
  segments: readonly (readonly [readonly [number, number], readonly [number, number]])[],
): ReturnType<typeof mask> {
  return mask(
    Array.from({ length: height }, (_, y) =>
      Array.from({ length: width }, (_, x) =>
        segments.some(([start, end]) => pointToSegmentDistance(x, y, start, end) <= 1.25)
          ? "#"
          : ".",
      ).join(""),
    ),
  );
}

function segment(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): readonly [readonly [number, number], readonly [number, number]] {
  return [
    [startX, startY],
    [endX, endY],
  ];
}

function pointToSegmentDistance(
  x: number,
  y: number,
  start: readonly [number, number],
  end: readonly [number, number],
): number {
  const deltaX = end[0] - start[0];
  const deltaY = end[1] - start[1];
  const squaredLength = deltaX ** 2 + deltaY ** 2;
  const projection = Math.max(
    0,
    Math.min(1, ((x - start[0]) * deltaX + (y - start[1]) * deltaY) / squaredLength),
  );
  return Math.hypot(x - (start[0] + deltaX * projection), y - (start[1] + deltaY * projection));
}

function triangles(mesh: SupportMeshGeometry): readonly (readonly (readonly [number, number])[])[] {
  const result: Array<Array<readonly [number, number]>> = [];
  for (let offset = 0; offset < mesh.triangleIndices.length; offset += 3) {
    result.push(
      mesh.triangleIndices
        .slice(offset, offset + 3)
        .map((vertexIndex) => [
          mesh.restPositions[vertexIndex * 2] ?? Number.NaN,
          mesh.restPositions[vertexIndex * 2 + 1] ?? Number.NaN,
        ]),
    );
  }
  return result;
}

function triangleGroupsInRegion(
  mesh: SupportMeshGeometry,
  contains: (x: number, y: number) => boolean,
): readonly string[] {
  return triangles(mesh).flatMap((triangle, index) => {
    const centerX = triangle.reduce((sum, [x]) => sum + x, 0) / triangle.length;
    const centerY = triangle.reduce((sum, [, y]) => sum + y, 0) / triangle.length;
    const bodyGroup = mesh.bodyGroupPerTriangle[index];
    return bodyGroup !== undefined && contains(centerX, centerY) ? [bodyGroup] : [];
  });
}

function expectMeshIntegrity(mesh: SupportMeshGeometry, width: number, height: number): void {
  expect(mesh.coordinateSpace).toBe("source-pixels");
  expect(mesh.restPositions.length).toBeGreaterThanOrEqual(6);
  expect(mesh.restPositions).toHaveLength(mesh.textureUVs.length);
  expect(mesh.triangleIndices.length).toBeGreaterThan(0);
  expect(mesh.triangleIndices.length % 3).toBe(0);
  expect(mesh.textureUVs.every((coordinate) => coordinate >= 0 && coordinate <= 1)).toBe(true);
  for (const triangle of triangles(mesh)) {
    const [a, b, c] = triangle;
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(c).toBeDefined();
    if (a === undefined || b === undefined || c === undefined) {
      continue;
    }
    const signedArea = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    expect(signedArea).toBeGreaterThan(0);
    for (const [x, y] of triangle) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(width);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(height);
    }
  }
}

function sampledTrianglePixels(
  triangle: readonly (readonly [number, number])[],
): readonly string[] {
  const [a, b, c] = triangle;
  if (a === undefined || b === undefined || c === undefined) {
    return [];
  }
  const samples: string[] = [];
  for (let aWeight = 1; aWeight < 8; aWeight += 1) {
    for (let bWeight = 1; bWeight < 8 - aWeight; bWeight += 1) {
      const cWeight = 8 - aWeight - bWeight;
      const x = Math.floor((a[0] * aWeight + b[0] * bWeight + c[0] * cWeight) / 8);
      const y = Math.floor((a[1] * aWeight + b[1] * bWeight + c[1] * cWeight) / 8);
      samples.push(`${x},${y}`);
    }
  }
  return samples;
}
