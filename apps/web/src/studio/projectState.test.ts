import { describe, expect, it } from "vitest";

import { analyzeArtworkLocally, createCanonicalArtwork } from "../artwork";
import {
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

async function artwork() {
  const data = new Uint8ClampedArray(8 * 10 * 4);
  for (let y = 1; y < 9; y += 1) {
    for (let x = 2; x < 6; x += 1) {
      const index = (y * 8 + x) * 4;
      data.set([20, 40, 80, 255], index);
    }
  }
  return createCanonicalArtwork({ width: 8, height: 10, data });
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
    expect(correctionJointsFromRig(accepted.rig, source)).toHaveLength(15);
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
});
