import type { RigArtifact } from "@doodle-life/rig-format";
import { describe, expect, it } from "vitest";

import { analyzeArtworkLocally, createCanonicalArtwork } from "../artwork";
import {
  addMeshPaintStroke,
  addVisualMaskEdit,
  createCorrectionState,
  setFaceRegion,
  setJointOverride,
} from "../components";
import {
  applyVisualMaskCorrections,
  correctionJointsFromRig,
  createAcceptedCharacter,
} from "./projectState";

async function artwork(includeCornerMark = false) {
  const data = new Uint8ClampedArray(8 * 10 * 4);
  for (let y = 1; y < 9; y += 1) {
    for (let x = 2; x < 6; x += 1) {
      const index = (y * 8 + x) * 4;
      data.set([20, 40, 80, 255], index);
    }
  }
  if (includeCornerMark) {
    data.set([160, 30, 60, 255], 0);
  }
  return createCanonicalArtwork({ width: 8, height: 10, data });
}

async function artworkWithMargin() {
  const width = 20;
  const height = 24;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 2; y < 22; y += 1) {
    for (let x = 6; x < 14; x += 1) {
      data.set([20, 40, 80, 255], (y * width + x) * 4);
    }
  }
  return createCanonicalArtwork({ width, height, data });
}

describe("accepted project corrections", () => {
  it("paints only mask alpha and never mutates source artwork", async () => {
    const source = await artwork();
    const analysis = analyzeArtworkLocally(source);
    const originalPixels = [...source.data];
    const correction = addVisualMaskEdit(createCorrectionState(), "background", 0.2, {
      x: 0.5,
      y: 0.5,
    });

    const mask = applyVisualMaskCorrections(
      source,
      analysis.visualMask,
      correction.visualMaskEdits,
    );

    expect(mask[4 * 8 + 4]).toBe(0);
    expect([...source.data]).toEqual(originalPixels);
  });

  it("rebuilds a validated corrected rig with accepted joints and existing-face regions", async () => {
    const source = await artwork();
    const analysis = analyzeArtworkLocally(source);
    const corrections = setFaceRegion(
      setJointOverride(createCorrectionState(), "head", { x: 0.4, y: 0.2 }),
      "mouth",
      { x: 0.35, y: 0.2, width: 0.3, height: 0.2 },
    );

    const accepted = await createAcceptedCharacter(source, analysis, corrections);
    const headIndex = accepted.rig.skeleton.jointNames.indexOf("head");

    expect(accepted.rig.provenance.kind).toBe("guardian-corrected");
    expect(accepted.rig.skeleton.restPositions.slice(headIndex * 2, headIndex * 2 + 2)).toEqual([
      3.2, 2,
    ]);
    const mouth = accepted.rig.faceControlRegions?.find((region) => region.name === "mouth");
    expect(mouth).toBeDefined();
    expect(mouth?.sourcePixelIndices?.length ?? 0).toBeGreaterThan(0);
    expect(correctionJointsFromRig(accepted.rig, source).map((joint) => joint.id)).toEqual([
      "pelvis",
      "torso",
      "head",
      "left-shoulder",
      "left-elbow",
      "left-hand",
      "right-shoulder",
      "right-elbow",
      "right-hand",
    ]);
    expect(new Set(accepted.rig.mesh.bodyGroupPerTriangle)).not.toContain("left-leg");
    expect(new Set(accepted.rig.mesh.bodyGroupPerTriangle)).not.toContain("right-leg");
  });

  it("rebuilds triangle ownership around a corrected shoulder", async () => {
    const source = await artwork();
    const analysis = analyzeArtworkLocally(source);
    const automatic = await createAcceptedCharacter(source, analysis, createCorrectionState());
    const correctedShoulder = { x: 0.7, y: 0.3 };
    const corrected = await createAcceptedCharacter(
      source,
      analysis,
      setJointOverride(createCorrectionState(), "left-shoulder", correctedShoulder),
    );
    const triangleIndex = closestTriangleIndex(
      automatic.rig,
      correctedShoulder.x * source.width,
      correctedShoulder.y * source.height,
    );

    expect(automatic.rig.mesh.bodyGroupPerTriangle[triangleIndex]).toBe("right-arm");
    expect(corrected.rig.mesh.bodyGroupPerTriangle[triangleIndex]).toBe("left-arm");
    expect(corrected.rig.artifacts).toEqual(automatic.rig.artifacts);
    expect(corrected.analysis.visualMask).toEqual(automatic.analysis.visualMask);
    expect(corrected.analysis.supportMask).toEqual(automatic.analysis.supportMask);
  });

  it("rebuilds contour topology and memberships after an accepted outline edit", async () => {
    const source = await artworkWithMargin();
    const analysis = analyzeArtworkLocally(source);
    const automatic = await createAcceptedCharacter(source, analysis, createCorrectionState());
    const corrected = await createAcceptedCharacter(
      source,
      analysis,
      addVisualMaskEdit(createCorrectionState(), "background", 0.15, { x: 0.5, y: 0.5 }),
    );

    expect(corrected.rig.mesh.restPositions).not.toEqual(automatic.rig.mesh.restPositions);
    expect(corrected.rig.mesh.triangleIndices).not.toEqual(automatic.rig.mesh.triangleIndices);
    expect(corrected.rig.mesh.bodyGroupMembershipsPerVertex).toHaveLength(
      corrected.rig.mesh.restPositions.length / 2,
    );
    expect(corrected.rig.artifacts.originalTexture).toEqual(
      automatic.rig.artifacts.originalTexture,
    );
    expect(corrected.rig.sourceHash).toBe(automatic.rig.sourceHash);
  });

  it("paints triangle ownership and rebuilds matching vertex memberships", async () => {
    const source = await artworkWithMargin();
    const analysis = analyzeArtworkLocally(source);
    const automatic = await createAcceptedCharacter(source, analysis, createCorrectionState());
    const triangleIndex = automatic.rig.mesh.bodyGroupPerTriangle.indexOf("torso");
    expect(triangleIndex).toBeGreaterThanOrEqual(0);
    const center = triangleCenter(automatic.rig, triangleIndex);
    const corrections = addMeshPaintStroke(createCorrectionState(), "head", 0.01, {
      x: center.x / source.width,
      y: center.y / source.height,
    });

    const corrected = await createAcceptedCharacter(source, analysis, corrections);

    expect(corrected.rig.mesh.bodyGroupPerTriangle[triangleIndex]).toBe("head");
    for (let corner = 0; corner < 3; corner += 1) {
      const vertexIndex = corrected.rig.mesh.triangleIndices[triangleIndex * 3 + corner];
      expect(
        vertexIndex === undefined
          ? []
          : corrected.rig.mesh.bodyGroupMembershipsPerVertex?.[vertexIndex],
      ).toContainEqual(expect.objectContaining({ bodyGroup: "head" }));
    }
    expect(corrected.rig.artifacts).toEqual(automatic.rig.artifacts);
    expect(corrected.analysis.visualMask).toEqual(automatic.analysis.visualMask);
  });

  it("returns automatic provenance when no correction was accepted", async () => {
    const source = await artwork();
    const accepted = await createAcceptedCharacter(
      source,
      analyzeArtworkLocally(source),
      createCorrectionState(),
    );

    expect(accepted.rig.provenance.kind).toBe("automatic-analysis");
  });

  it("preserves selected character bounds while keeping a corner mark editable", async () => {
    const source = await artwork(true);
    const analysis = analyzeArtworkLocally(source);

    const accepted = await createAcceptedCharacter(source, analysis, createCorrectionState());

    expect(accepted.analysis.bounds).toEqual({ x: 2, y: 1, width: 4, height: 8 });
    expect(accepted.analysis.foregroundPixelCount).toBe(32);
    expect(accepted.analysis.visualMask[0]).toBe(255);
  });
});

function closestTriangleIndex(rig: RigArtifact, x: number, y: number): number {
  let closestIndex = 0;
  let closestDistance = Number.POSITIVE_INFINITY;
  for (
    let triangleIndex = 0;
    triangleIndex < rig.mesh.bodyGroupPerTriangle.length;
    triangleIndex += 1
  ) {
    const vertices = [0, 1, 2].map(
      (corner) => rig.mesh.triangleIndices[triangleIndex * 3 + corner] ?? 0,
    );
    const centerX =
      vertices.reduce((sum, vertex) => sum + (rig.mesh.restPositions[vertex * 2] ?? 0), 0) / 3;
    const centerY =
      vertices.reduce((sum, vertex) => sum + (rig.mesh.restPositions[vertex * 2 + 1] ?? 0), 0) / 3;
    const distance = Math.hypot(centerX - x, centerY - y);
    if (distance < closestDistance) {
      closestIndex = triangleIndex;
      closestDistance = distance;
    }
  }
  return closestIndex;
}

function triangleCenter(
  rig: RigArtifact,
  triangleIndex: number,
): { readonly x: number; readonly y: number } {
  const vertices = [0, 1, 2].map(
    (corner) => rig.mesh.triangleIndices[triangleIndex * 3 + corner] ?? 0,
  );
  return {
    x: vertices.reduce((sum, vertex) => sum + (rig.mesh.restPositions[vertex * 2] ?? 0), 0) / 3,
    y: vertices.reduce((sum, vertex) => sum + (rig.mesh.restPositions[vertex * 2 + 1] ?? 0), 0) / 3,
  };
}
