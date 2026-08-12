import {
  type FaceControlRegion,
  parseRigArtifact,
  type RigArtifact,
} from "@doodle-life/rig-format";

import {
  type CanonicalArtwork,
  dilateMask,
  type LocalArtworkAnalysis,
  maskBounds,
} from "../artwork";
import {
  type CorrectionJoint,
  type CorrectionState,
  isCorrectionStateDirty,
  type NormalizedRect,
  type VisualMaskEdit,
} from "../components";
import { createAutomaticRig } from "../puppet";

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
  const analysis: LocalArtworkAnalysis = {
    ...automaticAnalysis,
    visualMask,
    supportMask,
    bounds: maskBounds(visualMask, artwork.width, artwork.height),
    foregroundPixelCount: countForeground(visualMask),
  };
  const automaticRig = await createAutomaticRig(artwork, analysis);
  if (!isCorrectionStateDirty(corrections)) {
    return { analysis, rig: automaticRig };
  }

  const correctedRig = parseRigArtifact({
    ...automaticRig,
    provenance: {
      kind: "guardian-corrected",
      description:
        "Accepted browser-local mask and geometry corrections applied to the automatic result; no visible RGB was generated or replaced.",
    },
    skeleton: {
      ...automaticRig.skeleton,
      restPositions: correctedJointPositions(automaticRig, artwork, corrections),
    },
    faceControlRegions: correctedFaceRegions(automaticRig, artwork, corrections),
  });
  return { analysis, rig: correctedRig };
}

export function correctionJointsFromRig(
  rig: RigArtifact,
  artwork: Pick<CanonicalArtwork, "width" | "height">,
): readonly CorrectionJoint[] {
  return rig.skeleton.jointNames.map((name, index) => {
    const parentIndex = rig.skeleton.parentIndices[index] ?? -1;
    return {
      id: name,
      label: name.replaceAll("-", " "),
      parentId: parentIndex < 0 ? null : (rig.skeleton.jointNames[parentIndex] ?? null),
      automaticPosition: {
        x: (rig.skeleton.restPositions[index * 2] ?? 0) / artwork.width,
        y: (rig.skeleton.restPositions[index * 2 + 1] ?? 0) / artwork.height,
      },
    };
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

function countForeground(mask: Uint8ClampedArray): number {
  let count = 0;
  for (const value of mask) {
    if (value > 0) {
      count += 1;
    }
  }
  return count;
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
    regions.set(FACE_REGION_NAMES[key], {
      name: FACE_REGION_NAMES[key],
      vertexIndices: verticesInsideRect(rig, artwork, rect),
    });
  }
  return regions.size === 0 ? undefined : [...regions.values()];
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
