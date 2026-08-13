import { describe, expect, it } from "vitest";

import { analyzeArtworkLocally, DEFAULT_ALPHA_THRESHOLD, dilateMask, maskBounds } from "./analysis";
import { createCanonicalArtwork, type RgbaPixels } from "./core";

describe("local artwork analysis", () => {
  it("binarizes transparent source alpha without mutating the artwork identity", async () => {
    const source = transparentPixels(5, 5);
    setPixel(source, 2, 2, [200, 40, 80, 255]);
    setPixel(source, 3, 2, [20, 40, 60, DEFAULT_ALPHA_THRESHOLD]);
    setPixel(source, 4, 2, [80, 100, 120, DEFAULT_ALPHA_THRESHOLD - 1]);
    const artwork = await createCanonicalArtwork(source);
    const originalPixels = [...artwork.data];
    const originalHash = artwork.sourceHash;

    const analysis = analyzeArtworkLocally(artwork);

    expect(DEFAULT_ALPHA_THRESHOLD).toBeGreaterThanOrEqual(32);
    expect(DEFAULT_ALPHA_THRESHOLD).toBeLessThanOrEqual(64);
    expect(analysis.mode).toBe("source-alpha");
    expect(analysis.estimatedBackground).toBeNull();
    expect(analysis.bounds).toEqual({ x: 2, y: 2, width: 2, height: 1 });
    expect(analysis.foregroundPixelCount).toBe(2);
    expect(analysis.visualMask[2 * 5 + 2]).toBe(255);
    expect(analysis.visualMask[2 * 5 + 3]).toBe(255);
    expect(analysis.visualMask[2 * 5 + 4]).toBe(0);
    expect(analysis.visualMask[1 * 5 + 2]).toBe(0);
    expect(analysis.supportMask[1 * 5 + 2]).toBe(255);
    expect(new Set(analysis.visualMask)).toEqual(new Set([0, 255]));
    expect([...artwork.data]).toEqual(originalPixels);
    expect(artwork.sourceHash).toBe(originalHash);
  });

  it("drops antialiased bridges and eraser residue below the alpha threshold", () => {
    const source = transparentPixels(5, 3);
    setPixel(source, 1, 1, [35, 45, 55, 255]);
    setPixel(source, 2, 1, [35, 45, 55, DEFAULT_ALPHA_THRESHOLD - 1]);
    setPixel(source, 3, 1, [35, 45, 55, 255]);

    const analysis = analyzeArtworkLocally(source);

    expect(analysis.visualMask[1 * 5 + 1]).toBe(255);
    expect(analysis.visualMask[1 * 5 + 2]).toBe(0);
    expect(analysis.visualMask[1 * 5 + 3]).toBe(255);
    expect(analysis.foregroundPixelCount).toBe(1);
    expect([...analysis.visualMask].filter((value) => value > 0)).toHaveLength(2);
    expect(new Set(analysis.visualMask)).toEqual(new Set([0, 255]));
  });

  it("preserves intentional holes in the visual mask", () => {
    const source = transparentPixels(3, 3);
    for (let y = 0; y < 3; y += 1) {
      for (let x = 0; x < 3; x += 1) {
        if (x !== 1 || y !== 1) {
          setPixel(source, x, y, [10, 20, 30, 255]);
        }
      }
    }

    const analysis = analyzeArtworkLocally(source);

    expect(analysis.visualMask[4]).toBe(0);
    expect(analysis.supportMask[4]).toBe(255);
  });

  it("estimates a flat image background from its border", () => {
    const source = solidPixels(4, 4, [247, 246, 242, 255]);
    setPixel(source, 1, 1, [20, 25, 30, 255]);
    setPixel(source, 2, 2, [80, 20, 120, 255]);

    const analysis = analyzeArtworkLocally(source);

    expect(analysis.mode).toBe("border-background");
    expect(analysis.estimatedBackground).toEqual([247, 246, 242]);
    expect(analysis.bounds).toEqual({ x: 1, y: 1, width: 2, height: 2 });
    expect(analysis.foregroundPixelCount).toBe(2);
    expect([...analysis.visualMask]).toEqual([0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0]);
  });

  it("returns no character for a uniform opaque image", () => {
    const analysis = analyzeArtworkLocally(solidPixels(2, 2, [255, 255, 255, 255]));

    expect(analysis.bounds).toBeNull();
    expect(analysis.foregroundPixelCount).toBe(0);
    expect([...analysis.visualMask]).toEqual([0, 0, 0, 0]);
    expect([...analysis.supportMask]).toEqual([0, 0, 0, 0]);
  });

  it("ignores a distant signature for character bounds without removing it from the mask", () => {
    const source = transparentPixels(20, 20);
    fillRect(source, 8, 5, 4, 10, [20, 40, 80, 255]);
    fillRect(source, 0, 0, 2, 2, [160, 30, 60, 255]);

    const analysis = analyzeArtworkLocally(source);

    expect(analysis.bounds).toEqual({ x: 8, y: 5, width: 4, height: 10 });
    expect(analysis.foregroundPixelCount).toBe(40);
    expect(analysis.visualMask[0]).toBe(255);
    expect(analysis.supportMask[0]).toBe(255);
    expect([...analysis.visualMask].filter((value) => value > 0)).toHaveLength(44);
  });

  it("includes substantial nearby components but excludes nearby specks", () => {
    const source = transparentPixels(24, 24);
    fillRect(source, 5, 5, 10, 10, [20, 40, 80, 255]);
    fillRect(source, 16, 8, 2, 2, [20, 40, 80, 255]);
    setPixel(source, 12, 16, [20, 40, 80, 255]);

    const analysis = analyzeArtworkLocally(source);

    expect(analysis.bounds).toEqual({ x: 5, y: 5, width: 13, height: 10 });
    expect(analysis.foregroundPixelCount).toBe(104);
    expect(analysis.visualMask[16 * 24 + 12]).toBe(255);
  });
});

describe("mask geometry", () => {
  it("computes bounds and a bounded conservative dilation", () => {
    const mask = new Uint8ClampedArray([0, 0, 0, 0, 255, 0, 0, 0, 0]);

    expect(maskBounds(mask, 3, 3)).toEqual({ x: 1, y: 1, width: 1, height: 1 });
    expect([...dilateMask(mask, 3, 3, 1)]).toEqual([255, 255, 255, 255, 255, 255, 255, 255, 255]);
  });
});

function transparentPixels(width: number, height: number): RgbaPixels {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function solidPixels(
  width: number,
  height: number,
  color: readonly [number, number, number, number],
): RgbaPixels {
  const result = transparentPixels(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      setPixel(result, x, y, color);
    }
  }
  return result;
}

function setPixel(
  pixels: RgbaPixels,
  x: number,
  y: number,
  color: readonly [number, number, number, number],
): void {
  pixels.data.set(color, (y * pixels.width + x) * 4);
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
      setPixel(pixels, column, row, color);
    }
  }
}
