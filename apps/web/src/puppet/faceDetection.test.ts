import { describe, expect, it } from "vitest";

import { analyzeArtworkLocally, createCanonicalArtwork, type RgbaPixels } from "../artwork";
import { createAutomaticRig } from "./automaticRig";

const WIDTH = 220;
const HEIGHT = 520;
const INK = [45, 30, 60, 255] as const;
const PAPER = [255, 250, 240, 255] as const;
const EYE = [43, 138, 198, 255] as const;
const MOUTH = [240, 100, 85, 255] as const;

describe("automatic face assignment", () => {
  it("clips and scores a wide smile instead of rejecting its whole component", async () => {
    const artwork = await createFaceArtwork("wide-smile");
    const sourceBytes = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;

    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const mouth = rig.faceControlRegions?.find((region) => region.name === "mouth");
    const selected = new Set(mouth?.sourcePixelIndices ?? []);
    const allMouthPixels = pixelsWithColor(artwork, MOUTH);

    expect(selected.size).toBeGreaterThan(0);
    expect(selected).toEqual(
      new Set([...selected].filter((pixelIndex) => allMouthPixels.has(pixelIndex))),
    );
    expect(selected.size).toBeLessThan(allMouthPixels.size);
    expect(selected.has(82 * WIDTH + 110)).toBe(true);
    expect(artwork.data).toEqual(sourceBytes);
    expect(artwork.sourceHash).toBe(sourceHash);
  });

  it("jointly partitions one connected glasses component between both eyes", async () => {
    const artwork = await createFaceArtwork("glasses");
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const regions = new Map(rig.faceControlRegions?.map((region) => [region.name, region]));
    const leftEye = new Set(regions.get("left-eye")?.sourcePixelIndices ?? []);
    const rightEye = new Set(regions.get("right-eye")?.sourcePixelIndices ?? []);
    const mouth = new Set(regions.get("mouth")?.sourcePixelIndices ?? []);
    const glasses = pixelsWithColor(artwork, EYE);

    expect(countComponents(glasses, WIDTH)).toBe(1);
    expect(leftEye.size).toBeGreaterThan(0);
    expect(rightEye.size).toBeGreaterThan(0);
    expect([...leftEye].every((pixelIndex) => glasses.has(pixelIndex))).toBe(true);
    expect([...rightEye].every((pixelIndex) => glasses.has(pixelIndex))).toBe(true);
    expect([...leftEye].filter((pixelIndex) => rightEye.has(pixelIndex))).toEqual([]);
    expect(meanX(leftEye)).toBeLessThan(meanX(rightEye));
    expect(leftEye.has(60 * WIDTH + 93)).toBe(true);
    expect(rightEye.has(60 * WIDTH + 127)).toBe(true);
    expect(mouth).toEqual(pixelsWithColor(artwork, MOUTH));
  });
});

async function createFaceArtwork(kind: "wide-smile" | "glasses") {
  const pixels: RgbaPixels = {
    width: WIDTH,
    height: HEIGHT,
    data: new Uint8ClampedArray(WIDTH * HEIGHT * 4),
  };
  for (let pixelIndex = 0; pixelIndex < WIDTH * HEIGHT; pixelIndex += 1) {
    pixels.data.set(PAPER, pixelIndex * 4);
  }
  drawRing(pixels, 110, 70, 34, 4, INK);
  drawSegment(pixels, 110, 104, 110, 160, 4, INK);
  drawSegment(pixels, 110, 160, 35, 160, 4, INK);
  drawSegment(pixels, 110, 160, 185, 160, 4, INK);
  drawSegment(pixels, 110, 160, 110, 350, 4, INK);
  drawSegment(pixels, 110, 350, 72, 510, 4, INK);
  drawSegment(pixels, 110, 350, 148, 510, 4, INK);
  if (kind === "wide-smile") {
    paintCircle(pixels, 100, 68, 3, EYE);
    paintCircle(pixels, 120, 68, 3, EYE);
    drawSegment(pixels, 86, 82, 134, 82, 2, MOUTH);
  } else {
    drawRing(pixels, 93, 68, 8, 2, EYE);
    drawRing(pixels, 127, 68, 8, 2, EYE);
    drawSegment(pixels, 100, 68, 120, 68, 2, EYE);
    drawSegment(pixels, 98, 84, 122, 84, 4, MOUTH);
  }
  return createCanonicalArtwork(pixels);
}

function drawSegment(
  pixels: RgbaPixels,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  radius: number,
  color: readonly [number, number, number, number],
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(endX - startX, endY - startY) * 2));
  for (let step = 0; step <= steps; step += 1) {
    const progress = step / steps;
    paintCircle(
      pixels,
      startX + (endX - startX) * progress,
      startY + (endY - startY) * progress,
      radius,
      color,
    );
  }
}

function drawRing(
  pixels: RgbaPixels,
  centerX: number,
  centerY: number,
  radius: number,
  strokeRadius: number,
  color: readonly [number, number, number, number],
): void {
  const steps = Math.ceil(radius * Math.PI * 4);
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2;
    paintCircle(
      pixels,
      centerX + Math.cos(angle) * radius,
      centerY + Math.sin(angle) * radius,
      strokeRadius,
      color,
    );
  }
}

function paintCircle(
  pixels: RgbaPixels,
  centerX: number,
  centerY: number,
  radius: number,
  color: readonly [number, number, number, number],
): void {
  for (let y = Math.floor(centerY - radius); y <= Math.ceil(centerY + radius); y += 1) {
    for (let x = Math.floor(centerX - radius); x <= Math.ceil(centerX + radius); x += 1) {
      if (
        x >= 0 &&
        x < pixels.width &&
        y >= 0 &&
        y < pixels.height &&
        Math.hypot(x - centerX, y - centerY) <= radius
      ) {
        pixels.data.set(color, (y * pixels.width + x) * 4);
      }
    }
  }
}

function pixelsWithColor(
  artwork: RgbaPixels,
  color: readonly [number, number, number, number],
): Set<number> {
  const matches = new Set<number>();
  for (let pixelIndex = 0; pixelIndex < artwork.width * artwork.height; pixelIndex += 1) {
    const offset = pixelIndex * 4;
    if (color.every((channel, index) => artwork.data[offset + index] === channel)) {
      matches.add(pixelIndex);
    }
  }
  return matches;
}

function countComponents(pixelIndices: ReadonlySet<number>, width: number): number {
  const remaining = new Set(pixelIndices);
  let count = 0;
  for (const start of pixelIndices) {
    if (!remaining.delete(start)) {
      continue;
    }
    count += 1;
    const pending = [start];
    while (pending.length > 0) {
      const current = pending.pop();
      if (current === undefined) {
        continue;
      }
      const x = current % width;
      const y = Math.floor(current / width);
      for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
        for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
          const neighborX = x + offsetX;
          if (neighborX < 0 || neighborX >= width) {
            continue;
          }
          const neighbor = (y + offsetY) * width + neighborX;
          if (remaining.delete(neighbor)) {
            pending.push(neighbor);
          }
        }
      }
    }
  }
  return count;
}

function meanX(pixelIndices: ReadonlySet<number>): number {
  return (
    [...pixelIndices].reduce((sum, pixelIndex) => sum + (pixelIndex % WIDTH), 0) / pixelIndices.size
  );
}
