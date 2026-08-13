import { describe, expect, it } from "vitest";

import { analyzeArtworkLocally, createCanonicalArtwork, type RgbaPixels } from "../artwork";
import { createAutomaticRig } from "./automaticRig";

const WIDTH = 64;
const HEIGHT = 96;

describe("character component bounds", () => {
  it("keeps normalized rig joints stable when a signature is in the corner", async () => {
    const cleanArtwork = await fixtureArtwork(false);
    const signedArtwork = await fixtureArtwork(true);
    const cleanAnalysis = analyzeArtworkLocally(cleanArtwork);
    const signedAnalysis = analyzeArtworkLocally(signedArtwork);
    const cleanRig = await createAutomaticRig(cleanArtwork, cleanAnalysis);
    const signedRig = await createAutomaticRig(signedArtwork, signedAnalysis);

    expect(signedAnalysis.bounds).toEqual(cleanAnalysis.bounds);
    expect(signedAnalysis.visualMask[WIDTH + 1]).toBe(255);
    expect(normalizedJointPositions(signedRig.skeleton.restPositions)).toEqual(
      normalizedJointPositions(cleanRig.skeleton.restPositions),
    );
  });
});

async function fixtureArtwork(includeSignature: boolean) {
  const pixels: RgbaPixels = {
    width: WIDTH,
    height: HEIGHT,
    data: new Uint8ClampedArray(WIDTH * HEIGHT * 4),
  };
  fillRect(pixels, 20, 10, 24, 76, [45, 30, 60, 255]);
  if (includeSignature) {
    fillRect(pixels, 1, 1, 2, 2, [200, 60, 80, 255]);
  }
  return createCanonicalArtwork(pixels);
}

function fillRect(
  pixels: RgbaPixels,
  x: number,
  y: number,
  width: number,
  height: number,
  color: readonly [number, number, number, number],
): void {
  for (let row = y; row < y + height; row += 1) {
    for (let column = x; column < x + width; column += 1) {
      pixels.data.set(color, (row * pixels.width + column) * 4);
    }
  }
}

function normalizedJointPositions(positions: readonly number[]): readonly number[] {
  return positions.map((value, index) => value / (index % 2 === 0 ? WIDTH : HEIGHT));
}
