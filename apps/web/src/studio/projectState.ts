import {
  type BodyGroupMembership,
  type FaceControlRegion,
  type MeshContract,
  parseRigArtifact,
  type RigArtifact,
} from "@doodle-life/rig-format";

import {
  type CanonicalArtwork,
  dilateMask,
  type LocalArtworkAnalysis,
  measureCharacterMask,
} from "../artwork";
import {
  type CorrectionJoint,
  type CorrectionState,
  type FacePaintStroke,
  isCorrectionStateDirty,
  type MeshPaintStroke,
  type NormalizedPoint,
  type NormalizedRect,
  type VisualMaskEdit,
} from "../components";
import { createAutomaticRig, createSupportMesh } from "../puppet";

const FACE_REGION_NAMES = {
  leftEye: "left-eye",
  rightEye: "right-eye",
  mouth: "mouth",
} as const;

export interface AcceptedCharacter {
  readonly analysis: LocalArtworkAnalysis;
  readonly rig: RigArtifact;
}

export function applyVisualMaskCorrections(
  artwork: CanonicalArtwork,
  automaticMask: Uint8ClampedArray,
  edits: readonly VisualMaskEdit[],
): Uint8ClampedArray {
  if (automaticMask.length !== artwork.width * artwork.height) {
    throw new RangeError("The automatic mask dimensions do not match the artwork.");
  }

  const acceptedMask = new Uint8ClampedArray(automaticMask);
  for (const edit of edits) {
    if (edit.points.length === 0) {
      continue;
    }
    const radius = Math.max(1, edit.radius * Math.min(artwork.width, artwork.height));
    for (let pointIndex = 0; pointIndex < edit.points.length; pointIndex += 1) {
      const start = edit.points[Math.max(0, pointIndex - 1)];
      const end = edit.points[pointIndex];
      if (start === undefined || end === undefined) {
        continue;
      }
      const deltaX = (end.x - start.x) * artwork.width;
      const deltaY = (end.y - start.y) * artwork.height;
      const distance = Math.hypot(deltaX, deltaY);
      const sampleCount = Math.max(1, Math.ceil(distance / Math.max(1, radius / 2)));
      for (let sampleIndex = 0; sampleIndex <= sampleCount; sampleIndex += 1) {
        const progress = sampleIndex / sampleCount;
        paintMaskCircle(
          acceptedMask,
          artwork,
          (start.x + (end.x - start.x) * progress) * artwork.width,
          (start.y + (end.y - start.y) * progress) * artwork.height,
          radius,
          edit.mode,
        );
      }
    }
  }
  return acceptedMask;
}

export async function createAcceptedCharacter(
  artwork: CanonicalArtwork,
  automaticAnalysis: LocalArtworkAnalysis,
  corrections: CorrectionState,
): Promise<AcceptedCharacter> {
  const visualMask = applyVisualMaskCorrections(
    artwork,
    automaticAnalysis.visualMask,
    corrections.visualMaskEdits,
  );
  const supportMask = dilateMask(visualMask, artwork.width, artwork.height);
  const characterGeometry = measureCharacterMask(visualMask, artwork.width, artwork.height);
  const analysis: LocalArtworkAnalysis = {
    ...automaticAnalysis,
    visualMask,
    supportMask,
    bounds: characterGeometry.bounds,
    foregroundPixelCount: characterGeometry.foregroundPixelCount,
  };
  const automaticRig = await createAutomaticRig(artwork, analysis);
  if (!isCorrectionStateDirty(corrections)) {
    return { analysis, rig: automaticRig };
  }
  if (analysis.bounds === null) {
    throw new Error("Accepted rigging requires a detected foreground character.");
  }

  const restPositions = correctedJointPositions(automaticRig, artwork, corrections);
  const hasSeparatedLegs = ["left-hip", "right-hip"].every((jointName) => {
    const jointIndex = automaticRig.skeleton.jointNames.indexOf(jointName);
    return jointIndex >= 0 && automaticRig.skeleton.enabledFlags[jointIndex];
  });
  const mesh = applyMeshPaintCorrections(
    createSupportMesh(
      artwork.width,
      artwork.height,
      analysis.supportMask,
      restPositions,
      hasSeparatedLegs,
    ),
    artwork,
    corrections.meshPaintStrokes,
  );
  const correctedRig = parseRigArtifact({
    ...automaticRig,
    provenance: {
      kind: "guardian-corrected",
      description:
        "Accepted browser-local mask and geometry corrections applied to the automatic result; no visible RGB was generated or replaced.",
    },
    mesh,
    skeleton: {
      ...automaticRig.skeleton,
      restPositions,
    },
    faceControlRegions: correctedFaceRegions({ ...automaticRig, mesh }, artwork, corrections),
  });
  return { analysis, rig: correctedRig };
}

export function applyMeshPaintCorrections(
  mesh: MeshContract,
  artwork: Pick<CanonicalArtwork, "width" | "height">,
  strokes: readonly MeshPaintStroke[],
): MeshContract {
  if (strokes.length === 0) {
    return mesh;
  }

  const bodyGroupPerTriangle = [...mesh.bodyGroupPerTriangle];
  for (let triangleIndex = 0; triangleIndex < bodyGroupPerTriangle.length; triangleIndex += 1) {
    const triangle = trianglePoints(mesh, triangleIndex);
    if (triangle === null) {
      continue;
    }
    for (const stroke of strokes) {
      if (meshStrokeTouchesTriangle(stroke, triangle, artwork)) {
        bodyGroupPerTriangle[triangleIndex] = stroke.bodyGroup;
      }
    }
  }

  return {
    ...mesh,
    bodyGroupPerTriangle,
    bodyGroupMembershipsPerVertex: membershipsFromTriangleOwnership(mesh, bodyGroupPerTriangle),
  };
}

type MeshTriangle = readonly [NormalizedPoint, NormalizedPoint, NormalizedPoint];

function trianglePoints(mesh: MeshContract, triangleIndex: number): MeshTriangle | null {
  const points = [0, 1, 2].map((corner): NormalizedPoint | null => {
    const vertexIndex = mesh.triangleIndices[triangleIndex * 3 + corner];
    const x = vertexIndex === undefined ? undefined : mesh.restPositions[vertexIndex * 2];
    const y = vertexIndex === undefined ? undefined : mesh.restPositions[vertexIndex * 2 + 1];
    return x === undefined || y === undefined ? null : { x, y };
  });
  const [a, b, c] = points;
  return a === null ||
    a === undefined ||
    b === null ||
    b === undefined ||
    c === null ||
    c === undefined
    ? null
    : [a, b, c];
}

function meshStrokeTouchesTriangle(
  stroke: MeshPaintStroke,
  triangle: MeshTriangle,
  artwork: Pick<CanonicalArtwork, "width" | "height">,
): boolean {
  const radius = Math.max(1, stroke.radius * Math.min(artwork.width, artwork.height));
  const [a, b, c] = triangle;
  const centroid = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
  for (let pointIndex = 0; pointIndex < stroke.points.length; pointIndex += 1) {
    const normalizedStart = stroke.points[Math.max(0, pointIndex - 1)];
    const normalizedEnd = stroke.points[pointIndex];
    if (normalizedStart === undefined || normalizedEnd === undefined) {
      continue;
    }
    const start = {
      x: normalizedStart.x * artwork.width,
      y: normalizedStart.y * artwork.height,
    };
    const end = { x: normalizedEnd.x * artwork.width, y: normalizedEnd.y * artwork.height };
    if (
      pointInsideTriangle(start, triangle) ||
      pointInsideTriangle(end, triangle) ||
      [a, b, c, centroid].some(
        (point) => distanceToSegment(point.x, point.y, start.x, start.y, end.x, end.y) <= radius,
      )
    ) {
      return true;
    }
  }
  return false;
}

function pointInsideTriangle(point: NormalizedPoint, [a, b, c]: MeshTriangle): boolean {
  const edge = (start: NormalizedPoint, end: NormalizedPoint): number =>
    (point.x - end.x) * (start.y - end.y) - (start.x - end.x) * (point.y - end.y);
  const first = edge(a, b);
  const second = edge(b, c);
  const third = edge(c, a);
  return !(
    (first < -1e-6 || second < -1e-6 || third < -1e-6) &&
    (first > 1e-6 || second > 1e-6 || third > 1e-6)
  );
}

function membershipsFromTriangleOwnership(
  mesh: MeshContract,
  bodyGroupPerTriangle: readonly string[],
): readonly (readonly BodyGroupMembership[])[] {
  const counts = Array.from(
    { length: mesh.restPositions.length / 2 },
    (): Map<string, number> => new Map(),
  );
  bodyGroupPerTriangle.forEach((bodyGroup, triangleIndex) => {
    for (let corner = 0; corner < 3; corner += 1) {
      const vertexIndex = mesh.triangleIndices[triangleIndex * 3 + corner];
      const vertexCounts = vertexIndex === undefined ? undefined : counts[vertexIndex];
      if (vertexCounts !== undefined) {
        vertexCounts.set(bodyGroup, (vertexCounts.get(bodyGroup) ?? 0) + 1);
      }
    }
  });
  return counts.map((vertexCounts, vertexIndex) => {
    const total = [...vertexCounts.values()].reduce((sum, count) => sum + count, 0);
    if (total === 0) {
      return mesh.bodyGroupMembershipsPerVertex?.[vertexIndex] ?? [];
    }
    return [...vertexCounts]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([bodyGroup, count]) => ({ bodyGroup, weight: count / total }));
  });
}

export function correctionJointsFromRig(
  rig: RigArtifact,
  artwork: Pick<CanonicalArtwork, "width" | "height">,
): readonly CorrectionJoint[] {
  return rig.skeleton.jointNames.flatMap((name, index): readonly CorrectionJoint[] => {
    if (!rig.skeleton.enabledFlags[index]) {
      return [];
    }
    const parentIndex = rig.skeleton.parentIndices[index] ?? -1;
    return [
      {
        id: name,
        label: name.replaceAll("-", " "),
        parentId: parentIndex < 0 ? null : (rig.skeleton.jointNames[parentIndex] ?? null),
        automaticPosition: {
          x: (rig.skeleton.restPositions[index * 2] ?? 0) / artwork.width,
          y: (rig.skeleton.restPositions[index * 2 + 1] ?? 0) / artwork.height,
        },
        confidence: rig.skeleton.confidence[index] ?? 0,
        visibility: rig.skeleton.visibility[index] ?? "inferred",
      },
    ];
  });
}

function paintMaskCircle(
  mask: Uint8ClampedArray,
  artwork: CanonicalArtwork,
  centerX: number,
  centerY: number,
  radius: number,
  mode: VisualMaskEdit["mode"],
): void {
  const minimumX = Math.max(0, Math.floor(centerX - radius));
  const maximumX = Math.min(artwork.width - 1, Math.ceil(centerX + radius));
  const minimumY = Math.max(0, Math.floor(centerY - radius));
  const maximumY = Math.min(artwork.height - 1, Math.ceil(centerY + radius));
  const radiusSquared = radius * radius;
  for (let y = minimumY; y <= maximumY; y += 1) {
    for (let x = minimumX; x <= maximumX; x += 1) {
      if ((x - centerX) ** 2 + (y - centerY) ** 2 > radiusSquared) {
        continue;
      }
      const maskIndex = y * artwork.width + x;
      const sourceAlpha = artwork.data[maskIndex * 4 + 3] ?? 0;
      mask[maskIndex] = mode === "background" ? 0 : sourceAlpha;
    }
  }
}

function correctedJointPositions(
  rig: RigArtifact,
  artwork: Pick<CanonicalArtwork, "width" | "height">,
  corrections: CorrectionState,
): readonly number[] {
  const positions = [...rig.skeleton.restPositions];
  rig.skeleton.jointNames.forEach((jointName, index) => {
    const point = corrections.jointOverrides[jointName];
    if (point !== undefined) {
      positions[index * 2] = point.x * artwork.width;
      positions[index * 2 + 1] = point.y * artwork.height;
    }
  });
  return positions;
}

function correctedFaceRegions(
  rig: RigArtifact,
  artwork: Pick<CanonicalArtwork, "width" | "height">,
  corrections: CorrectionState,
): readonly FaceControlRegion[] | undefined {
  const regions = new Map(rig.faceControlRegions?.map((region) => [region.name, region]));
  for (const [key, rect] of Object.entries(corrections.faceRegions) as Array<
    [keyof typeof FACE_REGION_NAMES, NormalizedRect]
  >) {
    const regionName = FACE_REGION_NAMES[key];
    const strokes = corrections.facePaintStrokes.filter((stroke) => stroke.region === key);
    regions.set(FACE_REGION_NAMES[key], {
      name: regionName,
      vertexIndices: verticesInsideRect(rig, artwork, rect),
      sourcePixelIndices:
        strokes.length === 0
          ? sourcePixelsInsideRect(artwork, rect)
          : sourcePixelsInsideStrokes(artwork, strokes),
    });
  }
  return regions.size === 0 ? undefined : [...regions.values()];
}

function sourcePixelsInsideRect(
  artwork: Pick<CanonicalArtwork, "width" | "height">,
  rect: NormalizedRect,
): readonly number[] {
  const minimumX = Math.max(0, Math.floor(rect.x * artwork.width));
  const maximumX = Math.min(artwork.width - 1, Math.ceil((rect.x + rect.width) * artwork.width));
  const minimumY = Math.max(0, Math.floor(rect.y * artwork.height));
  const maximumY = Math.min(artwork.height - 1, Math.ceil((rect.y + rect.height) * artwork.height));
  const indices: number[] = [];
  for (let y = minimumY; y <= maximumY; y += 1) {
    for (let x = minimumX; x <= maximumX; x += 1) {
      indices.push(y * artwork.width + x);
    }
  }
  return indices;
}

function sourcePixelsInsideStrokes(
  artwork: Pick<CanonicalArtwork, "width" | "height">,
  strokes: readonly FacePaintStroke[],
): readonly number[] {
  const indices = new Set<number>();
  for (const stroke of strokes) {
    const radius = Math.max(1, stroke.radius * Math.min(artwork.width, artwork.height));
    for (let pointIndex = 0; pointIndex < stroke.points.length; pointIndex += 1) {
      const start = stroke.points[Math.max(0, pointIndex - 1)];
      const end = stroke.points[pointIndex];
      if (start === undefined || end === undefined) {
        continue;
      }
      const startX = start.x * artwork.width;
      const startY = start.y * artwork.height;
      const endX = end.x * artwork.width;
      const endY = end.y * artwork.height;
      const minimumX = Math.max(0, Math.floor(Math.min(startX, endX) - radius));
      const maximumX = Math.min(artwork.width - 1, Math.ceil(Math.max(startX, endX) + radius));
      const minimumY = Math.max(0, Math.floor(Math.min(startY, endY) - radius));
      const maximumY = Math.min(artwork.height - 1, Math.ceil(Math.max(startY, endY) + radius));
      for (let y = minimumY; y <= maximumY; y += 1) {
        for (let x = minimumX; x <= maximumX; x += 1) {
          if (distanceToSegment(x, y, startX, startY, endX, endY) <= radius) {
            indices.add(y * artwork.width + x);
          }
        }
      }
    }
  }
  return [...indices].sort((left, right) => left - right);
}

function distanceToSegment(
  x: number,
  y: number,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): number {
  const deltaX = endX - startX;
  const deltaY = endY - startY;
  const lengthSquared = deltaX * deltaX + deltaY * deltaY;
  const progress =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((x - startX) * deltaX + (y - startY) * deltaY) / lengthSquared));
  return Math.hypot(x - (startX + deltaX * progress), y - (startY + deltaY * progress));
}

function verticesInsideRect(
  rig: RigArtifact,
  artwork: Pick<CanonicalArtwork, "width" | "height">,
  rect: NormalizedRect,
): readonly number[] {
  const indices: number[] = [];
  let closestIndex = 0;
  let closestDistance = Number.POSITIVE_INFINITY;
  const centerX = (rect.x + rect.width / 2) * artwork.width;
  const centerY = (rect.y + rect.height / 2) * artwork.height;
  for (let index = 0; index < rig.mesh.restPositions.length / 2; index += 1) {
    const x = rig.mesh.restPositions[index * 2] ?? 0;
    const y = rig.mesh.restPositions[index * 2 + 1] ?? 0;
    if (
      x >= rect.x * artwork.width &&
      x <= (rect.x + rect.width) * artwork.width &&
      y >= rect.y * artwork.height &&
      y <= (rect.y + rect.height) * artwork.height
    ) {
      indices.push(index);
    }
    const distance = (x - centerX) ** 2 + (y - centerY) ** 2;
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = index;
    }
  }
  return indices.length > 0 ? indices : [closestIndex];
}
