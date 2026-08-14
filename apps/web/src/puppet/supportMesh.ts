import type { BodyGroupMembership, MeshContract } from "@doodle-life/rig-format";
import triangulate from "cdt2d";

type Point = readonly [number, number];
type Edge = readonly [number, number];

export interface BodyGroupPolyline {
  readonly bodyGroup: string;
  readonly points: readonly Point[];
}

export interface SupportMeshGeometry extends MeshContract {
  readonly bodyGroupMembershipsPerVertex: readonly (readonly BodyGroupMembership[])[];
}

export function createContourSupportMesh(
  sourceWidth: number,
  sourceHeight: number,
  supportMask: Uint8ClampedArray,
  bodyGroupPolylines: readonly BodyGroupPolyline[],
): SupportMeshGeometry {
  assertMaskDimensions(sourceWidth, sourceHeight, supportMask);
  assertBodyGroupPolylines(bodyGroupPolylines);
  const points: Point[] = [];
  const edges: Edge[] = [];
  const pointIndexes = new Map<string, number>();
  const addPoint = (x: number, y: number): number => {
    const key = `${x},${y}`;
    const existing = pointIndexes.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const index = points.length;
    points.push([x, y]);
    pointIndexes.set(key, index);
    return index;
  };
  const addBoundaryEdge = (fromX: number, fromY: number, toX: number, toY: number): void => {
    edges.push([addPoint(fromX, fromY), addPoint(toX, toY)]);
  };

  for (let y = 0; y < sourceHeight; y += 1) {
    for (let x = 0; x < sourceWidth; x += 1) {
      if (!maskContains(supportMask, sourceWidth, sourceHeight, x, y)) {
        continue;
      }
      if (!maskContains(supportMask, sourceWidth, sourceHeight, x, y - 1)) {
        addBoundaryEdge(x, y, x + 1, y);
      }
      if (!maskContains(supportMask, sourceWidth, sourceHeight, x + 1, y)) {
        addBoundaryEdge(x + 1, y, x + 1, y + 1);
      }
      if (!maskContains(supportMask, sourceWidth, sourceHeight, x, y + 1)) {
        addBoundaryEdge(x + 1, y + 1, x, y + 1);
      }
      if (!maskContains(supportMask, sourceWidth, sourceHeight, x - 1, y)) {
        addBoundaryEdge(x, y + 1, x, y);
      }
    }
  }

  if (edges.length === 0) {
    throw new Error("Support mesh construction requires at least one support-mask pixel.");
  }

  const sampleStep = Math.max(2, Math.ceil(Math.max(sourceWidth, sourceHeight) / 24));
  for (let y = Math.floor(sampleStep / 2); y < sourceHeight; y += sampleStep) {
    for (let x = Math.floor(sampleStep / 2); x < sourceWidth; x += sampleStep) {
      if (maskContains(supportMask, sourceWidth, sourceHeight, x, y)) {
        addPoint(x + 0.5, y + 0.5);
      }
    }
  }

  const triangles = triangulate(points, edges, {
    delaunay: true,
    interior: true,
    exterior: false,
  });
  const triangleIndices: number[] = [];
  for (const triangle of triangles) {
    const oriented = orientPositive(points, triangle);
    if (
      oriented !== null &&
      triangleCenterIsSupported(points, oriented, supportMask, sourceWidth, sourceHeight)
    ) {
      triangleIndices.push(...oriented);
    }
  }
  if (triangleIndices.length === 0) {
    throw new Error("The support-mask contours did not produce any interior triangles.");
  }
  const hasFilledTorso = hasFilledTorsoInterior(
    supportMask,
    sourceWidth,
    sourceHeight,
    bodyGroupPolylines,
  );
  const bodyGroupMembershipsPerVertex = points.map((point) =>
    bodyGroupMemberships(point, bodyGroupPolylines, sourceWidth, sourceHeight, hasFilledTorso),
  );
  const bodyGroupPerTriangle: string[] = [];
  for (let offset = 0; offset < triangleIndices.length; offset += 3) {
    bodyGroupPerTriangle.push(
      dominantTriangleBodyGroup(
        triangleIndices.slice(offset, offset + 3),
        points,
        bodyGroupMembershipsPerVertex,
        bodyGroupPolylines,
        hasFilledTorso,
      ),
    );
  }

  return {
    coordinateSpace: "source-pixels",
    restPositions: points.flat(),
    textureUVs: points.flatMap(([x, y]) => [x / sourceWidth, y / sourceHeight]),
    triangleIndices,
    bodyGroupPerTriangle,
    bodyGroupMembershipsPerVertex,
  };
}

function assertBodyGroupPolylines(bodyGroupPolylines: readonly BodyGroupPolyline[]): void {
  if (bodyGroupPolylines.length === 0) {
    throw new Error("Support mesh construction requires at least one body-group polyline.");
  }
  const bodyGroups = new Set<string>();
  for (const polyline of bodyGroupPolylines) {
    if (polyline.bodyGroup.length === 0 || polyline.points.length === 0) {
      throw new Error("Body-group polylines require a name and at least one point.");
    }
    if (bodyGroups.has(polyline.bodyGroup)) {
      throw new Error(`Duplicate support-mesh body group: ${polyline.bodyGroup}`);
    }
    bodyGroups.add(polyline.bodyGroup);
  }
}

function assertMaskDimensions(width: number, height: number, supportMask: Uint8ClampedArray): void {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RangeError("Support mesh dimensions must be positive integers.");
  }
  if (supportMask.length !== width * height) {
    throw new RangeError("The support mask dimensions do not match the source artwork.");
  }
}

function maskContains(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
): boolean {
  return x >= 0 && x < width && y >= 0 && y < height && (mask[y * width + x] ?? 0) > 0;
}

function hasFilledTorsoInterior(
  supportMask: Uint8ClampedArray,
  sourceWidth: number,
  sourceHeight: number,
  bodyGroupPolylines: readonly BodyGroupPolyline[],
): boolean {
  const torso = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "torso")?.points;
  const torsoTop = torso?.[0];
  const torsoBottom = torso?.at(-1);
  const leftShoulder = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "left-arm")
    ?.points[0];
  const rightShoulder = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "right-arm")
    ?.points[0];
  if (
    torsoTop === undefined ||
    torsoBottom === undefined ||
    leftShoulder === undefined ||
    rightShoulder === undefined
  ) {
    return false;
  }
  const leftHip = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "left-leg")?.points[0];
  const rightHip = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "right-leg")?.points[0];
  const topY = Math.min(torsoTop[1], leftShoulder[1], rightShoulder[1]);
  const bottomY = Math.max(torsoBottom[1], leftHip?.[1] ?? -Infinity, rightHip?.[1] ?? -Infinity);
  const torsoLength = bottomY - topY;
  const shoulderSpan = Math.abs(rightShoulder[0] - leftShoulder[0]);
  if (torsoLength < 4 || shoulderSpan < Math.max(4, torsoLength * 0.25)) {
    return false;
  }

  const topCenterX = (leftShoulder[0] + rightShoulder[0]) / 2;
  const bottomCenterX =
    leftHip === undefined || rightHip === undefined
      ? torsoBottom[0]
      : (leftHip[0] + rightHip[0]) / 2;
  const halfSampleWidth = Math.max(2, Math.min(shoulderSpan * 0.3, torsoLength * 0.2));
  const startY = Math.floor(topY + torsoLength * 0.25);
  const endY = Math.ceil(topY + torsoLength * 0.75);
  let supported = 0;
  let sampled = 0;
  for (let y = startY; y <= endY; y += 1) {
    const progress = (y - topY) / torsoLength;
    const centerX = topCenterX + (bottomCenterX - topCenterX) * progress;
    const startX = Math.floor(centerX - halfSampleWidth);
    const endX = Math.ceil(centerX + halfSampleWidth);
    for (let x = startX; x <= endX; x += 1) {
      sampled += 1;
      if (maskContains(supportMask, sourceWidth, sourceHeight, x, y)) {
        supported += 1;
      }
    }
  }
  return sampled > 0 && supported / sampled >= 0.45;
}

function orientPositive(
  points: readonly Point[],
  triangle: readonly [number, number, number],
): readonly [number, number, number] | null {
  const [aIndex, bIndex, cIndex] = triangle;
  const a = points[aIndex];
  const b = points[bIndex];
  const c = points[cIndex];
  if (a === undefined || b === undefined || c === undefined) {
    return null;
  }
  const signedArea = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(signedArea) < 1e-8) {
    return null;
  }
  return signedArea > 0 ? triangle : [aIndex, cIndex, bIndex];
}

function triangleCenterIsSupported(
  points: readonly Point[],
  triangle: readonly [number, number, number],
  mask: Uint8ClampedArray,
  width: number,
  height: number,
): boolean {
  const a = points[triangle[0]];
  const b = points[triangle[1]];
  const c = points[triangle[2]];
  if (a === undefined || b === undefined || c === undefined) {
    return false;
  }
  return maskContains(
    mask,
    width,
    height,
    Math.min(width - 1, Math.max(0, Math.floor((a[0] + b[0] + c[0]) / 3))),
    Math.min(height - 1, Math.max(0, Math.floor((a[1] + b[1] + c[1]) / 3))),
  );
}

function bodyGroupMemberships(
  point: Point,
  bodyGroupPolylines: readonly BodyGroupPolyline[],
  sourceWidth: number,
  sourceHeight: number,
  hasFilledTorso: boolean,
): readonly BodyGroupMembership[] {
  const upperArmCore = hasFilledTorso ? upperArmCoreBodyGroup(point, bodyGroupPolylines) : null;
  if (upperArmCore !== null) {
    return [{ bodyGroup: upperArmCore, weight: 1 }];
  }
  const axialCore = axialCoreBodyGroup(point, bodyGroupPolylines, true, hasFilledTorso);
  if (axialCore !== null) {
    return [{ bodyGroup: axialCore, weight: 1 }];
  }
  const blendRadius = Math.max(1, Math.min(sourceWidth, sourceHeight) / 12);
  const weighted = bodyGroupPolylines
    .map(({ bodyGroup, points }) => {
      const distance = Math.sqrt(distanceToPolylineSquared(point, points));
      return { bodyGroup, weight: 1 / (1 + distance / blendRadius) ** 2 };
    })
    .sort(
      (left, right) => right.weight - left.weight || left.bodyGroup.localeCompare(right.bodyGroup),
    )
    .slice(0, 3);
  const total = weighted.reduce((sum, membership) => sum + membership.weight, 0);
  return weighted.map(({ bodyGroup, weight }) => ({ bodyGroup, weight: weight / total }));
}

function dominantTriangleBodyGroup(
  triangle: readonly number[],
  points: readonly Point[],
  membershipsPerVertex: readonly (readonly BodyGroupMembership[])[],
  bodyGroupPolylines: readonly BodyGroupPolyline[],
  hasFilledTorso: boolean,
): string {
  const trianglePoints = triangle.flatMap((vertexIndex) => {
    const point = points[vertexIndex];
    return point === undefined ? [] : [point];
  });
  if (trianglePoints.length === 3) {
    const center: Point = [
      trianglePoints.reduce((sum, [x]) => sum + x, 0) / 3,
      trianglePoints.reduce((sum, [, y]) => sum + y, 0) / 3,
    ];
    const upperArmCore = hasFilledTorso ? upperArmCoreBodyGroup(center, bodyGroupPolylines) : null;
    if (upperArmCore !== null) {
      return upperArmCore;
    }
    const axialCore = axialCoreBodyGroup(center, bodyGroupPolylines, false, hasFilledTorso);
    if (axialCore !== null) {
      return axialCore;
    }
  }
  const scores = new Map(bodyGroupPolylines.map(({ bodyGroup }) => [bodyGroup, 0]));
  for (const vertexIndex of triangle) {
    for (const membership of membershipsPerVertex[vertexIndex] ?? []) {
      scores.set(membership.bodyGroup, (scores.get(membership.bodyGroup) ?? 0) + membership.weight);
    }
  }
  return (
    [...scores.entries()].sort(
      ([leftGroup, leftScore], [rightGroup, rightScore]) =>
        rightScore - leftScore || leftGroup.localeCompare(rightGroup),
    )[0]?.[0] ??
    bodyGroupPolylines[0]?.bodyGroup ??
    "torso"
  );
}

function axialCoreBodyGroup(
  point: Point,
  bodyGroupPolylines: readonly BodyGroupPolyline[],
  allowJointSeamBlend: boolean,
  hasFilledTorso: boolean,
): "head" | "torso" | null {
  const torso = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "torso")?.points;
  const torsoTop = torso?.[0];
  const torsoBottom = torso?.at(-1);
  const leftShoulder = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "left-arm")
    ?.points[0];
  const rightShoulder = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "right-arm")
    ?.points[0];
  if (
    torsoTop === undefined ||
    torsoBottom === undefined ||
    leftShoulder === undefined ||
    rightShoulder === undefined
  ) {
    return null;
  }
  const shoulderSpan = Math.abs(rightShoulder[0] - leftShoulder[0]);
  if (shoulderSpan < 4) {
    return null;
  }

  const head = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "head")?.points[0];
  const headToTorso =
    head === undefined ? 0 : Math.hypot(torsoTop[0] - head[0], torsoTop[1] - head[1]);
  if (head !== undefined) {
    const radiusX = Math.max(1, shoulderSpan * 0.8, headToTorso * 0.5);
    const radiusY = Math.max(1, headToTorso * 0.55);
    if (((point[0] - head[0]) / radiusX) ** 2 + ((point[1] - head[1]) / radiusY) ** 2 <= 1) {
      return "head";
    }
  }

  const leftHip = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "left-leg")?.points[0];
  const rightHip = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "right-leg")?.points[0];
  const topY = Math.min(torsoTop[1], leftShoulder[1], rightShoulder[1]);
  const capHeight = Math.max(1, headToTorso * 0.1);
  const capTopY = topY - capHeight;
  const bottomY = Math.max(torsoBottom[1], leftHip?.[1] ?? -Infinity, rightHip?.[1] ?? -Infinity);
  if (point[1] < capTopY || point[1] > bottomY || bottomY - topY < 1e-8) {
    return null;
  }

  const topCenterX = (leftShoulder[0] + rightShoulder[0]) / 2;
  const torsoLength = bottomY - topY;
  const shoulderHalfWidth = shoulderSpan / 2;
  const hipHalfWidth =
    leftHip === undefined || rightHip === undefined
      ? shoulderHalfWidth * 0.85
      : Math.abs(rightHip[0] - leftHip[0]) / 2;
  const middleHalfWidth = hasFilledTorso
    ? Math.max(1, shoulderHalfWidth, hipHalfWidth, torsoLength * 0.55)
    : shoulderHalfWidth * 0.9;
  const topHalfWidth = Math.max(
    1,
    hasFilledTorso ? Math.max(shoulderHalfWidth, middleHalfWidth * 0.8) : middleHalfWidth,
  );
  if (point[1] < topY) {
    const capProgress = (point[1] - capTopY) / capHeight;
    const capHalfWidth = topHalfWidth * (0.15 + capProgress * 0.85);
    return Math.abs(point[0] - topCenterX) <= capHalfWidth ? "torso" : null;
  }

  const progress = (point[1] - topY) / (bottomY - topY);
  const bottomCenterX =
    leftHip === undefined || rightHip === undefined
      ? torsoBottom[0]
      : (leftHip[0] + rightHip[0]) / 2;
  const bottomHalfWidth = hasFilledTorso
    ? Math.max(1, hipHalfWidth * 0.9, middleHalfWidth * 0.7)
    : Math.max(1, topHalfWidth * 0.95, hipHalfWidth * 0.9);
  const centerX = topCenterX + (bottomCenterX - topCenterX) * progress;
  const halfWidth = hasFilledTorso
    ? progress < 0.5
      ? topHalfWidth + (middleHalfWidth - topHalfWidth) * progress * 2
      : middleHalfWidth + (bottomHalfWidth - middleHalfWidth) * (progress - 0.5) * 2
    : topHalfWidth + (bottomHalfWidth - topHalfWidth) * progress;
  if (Math.abs(point[0] - centerX) > halfWidth) {
    return null;
  }
  if (allowJointSeamBlend) {
    const seamRadius = Math.max(1, Math.min(shoulderSpan * 0.08, torsoLength * 0.04));
    const joints = [leftShoulder, rightShoulder, leftHip, rightHip].filter(
      (joint): joint is Point => joint !== undefined,
    );
    if (
      joints.some(
        ([jointX, jointY]) => Math.hypot(point[0] - jointX, point[1] - jointY) <= seamRadius,
      )
    ) {
      return null;
    }
  }
  return "torso";
}

function upperArmCoreBodyGroup(
  point: Point,
  bodyGroupPolylines: readonly BodyGroupPolyline[],
): "left-arm" | "right-arm" | null {
  const leftShoulder = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "left-arm")
    ?.points[0];
  const rightShoulder = bodyGroupPolylines.find(({ bodyGroup }) => bodyGroup === "right-arm")
    ?.points[0];
  if (leftShoulder === undefined || rightShoulder === undefined) {
    return null;
  }
  const shoulderSpan = Math.abs(rightShoulder[0] - leftShoulder[0]);
  if (shoulderSpan < 4) {
    return null;
  }
  const seamRadius = Math.max(1, shoulderSpan * 0.08);
  for (const bodyGroup of ["left-arm", "right-arm"] as const) {
    const points = bodyGroupPolylines.find(
      (candidate) => candidate.bodyGroup === bodyGroup,
    )?.points;
    if (points !== undefined && upperArmCorridorContains(point, points, shoulderSpan, seamRadius)) {
      return bodyGroup;
    }
  }
  return null;
}

function upperArmCorridorContains(
  point: Point,
  armPolyline: readonly Point[],
  shoulderSpan: number,
  seamRadius: number,
): boolean {
  const shoulder = armPolyline[0];
  const elbow = armPolyline[1];
  if (shoulder === undefined || elbow === undefined) {
    return false;
  }
  const deltaX = elbow[0] - shoulder[0];
  const deltaY = elbow[1] - shoulder[1];
  const upperArmLength = Math.hypot(deltaX, deltaY);
  if (upperArmLength < 1e-8) {
    return false;
  }
  const fromShoulderX = point[0] - shoulder[0];
  const fromShoulderY = point[1] - shoulder[1];
  const distanceAlongArm = (fromShoulderX * deltaX + fromShoulderY * deltaY) / upperArmLength;
  if (distanceAlongArm <= seamRadius || distanceAlongArm > upperArmLength) {
    return false;
  }
  const distanceAcrossArm =
    Math.abs(deltaX * fromShoulderY - deltaY * fromShoulderX) / upperArmLength;
  const corridorRadius = Math.max(1, Math.min(shoulderSpan * 0.16, upperArmLength * 0.3));
  return distanceAcrossArm <= corridorRadius;
}

function distanceToPolylineSquared(point: Point, polyline: readonly Point[]): number {
  if (polyline.length === 1) {
    const target = polyline[0];
    return target === undefined
      ? Number.POSITIVE_INFINITY
      : (point[0] - target[0]) ** 2 + (point[1] - target[1]) ** 2;
  }
  let closest = Number.POSITIVE_INFINITY;
  for (let index = 0; index < polyline.length - 1; index += 1) {
    const start = polyline[index];
    const end = polyline[index + 1];
    if (start === undefined || end === undefined) {
      continue;
    }
    const spanX = end[0] - start[0];
    const spanY = end[1] - start[1];
    const lengthSquared = spanX * spanX + spanY * spanY;
    const progress =
      lengthSquared < 1e-8
        ? 0
        : Math.max(
            0,
            Math.min(
              1,
              ((point[0] - start[0]) * spanX + (point[1] - start[1]) * spanY) / lengthSquared,
            ),
          );
    const deltaX = point[0] - (start[0] + spanX * progress);
    const deltaY = point[1] - (start[1] + spanY * progress);
    closest = Math.min(closest, deltaX * deltaX + deltaY * deltaY);
  }
  return closest;
}
