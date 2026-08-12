import { describe, expect, it, vi } from "vitest";

import {
  assertValidPixels,
  canonicalizePixels,
  createCanonicalArtwork,
  hashArtworkPixels,
  pixelsToPngBlob,
  type RgbaPixels,
  readCanvasPixels,
  writePixelsToCanvas,
} from "./core";

describe("artwork pixel identity", () => {
  it("zeros invisible RGB bytes without mutating the source", () => {
    const source = pixels(2, 1, [230, 19, 41, 0, 1, 2, 3, 17]);

    const canonical = canonicalizePixels(source);

    expect([...canonical.data]).toEqual([0, 0, 0, 0, 1, 2, 3, 17]);
    expect([...source.data]).toEqual([230, 19, 41, 0, 1, 2, 3, 17]);
    expect(canonical.data).not.toBe(source.data);
  });

  it("hashes canonical pixels and dimensions deterministically", async () => {
    const first = pixels(1, 1, [255, 12, 44, 0]);
    const sameVisibleContent = pixels(1, 1, [1, 2, 3, 0]);
    const differentDimensions = pixels(2, 1, [0, 0, 0, 0, 0, 0, 0, 0]);

    await expect(hashArtworkPixels(first)).resolves.toBe(
      await hashArtworkPixels(sameVisibleContent),
    );
    await expect(hashArtworkPixels(first)).resolves.not.toBe(
      await hashArtworkPixels(differentDimensions),
    );

    const artwork = await createCanonicalArtwork(first);
    expect(artwork.sourceHash).toBe(
      "82f794f57c8a954448672b791dddf7d8189e0dff6322336c713716678d06c0a9",
    );
    expect([...artwork.data]).toEqual([0, 0, 0, 0]);
  });

  it("rejects mismatched dimensions", () => {
    expect(() => assertValidPixels(pixels(2, 2, [0, 0, 0, 0]))).toThrow("Expected 16 RGBA bytes");
  });
});

describe("canvas artwork helpers", () => {
  it("reads and canonicalizes canvas image data", () => {
    const context = {
      getImageData: vi.fn(() => ({
        width: 1,
        height: 1,
        data: new Uint8ClampedArray([91, 92, 93, 0]),
      })),
    };
    const canvas = {
      width: 1,
      height: 1,
      getContext: vi.fn(() => context),
    } as unknown as HTMLCanvasElement;

    expect([...readCanvasPixels(canvas).data]).toEqual([0, 0, 0, 0]);
  });

  it("writes owned canonical pixels to a canvas", () => {
    const imageData = {
      data: new Uint8ClampedArray(4),
      width: 1,
      height: 1,
    } as ImageData;
    const context = {
      createImageData: vi.fn(() => imageData),
      putImageData: vi.fn(),
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => context),
    } as unknown as HTMLCanvasElement;

    writePixelsToCanvas(canvas, pixels(1, 1, [10, 20, 30, 0]));

    expect(canvas.width).toBe(1);
    expect(canvas.height).toBe(1);
    expect([...imageData.data]).toEqual([0, 0, 0, 0]);
    expect(context.putImageData).toHaveBeenCalledWith(imageData, 0, 0);
  });

  it("exports canonical pixels as a PNG blob", async () => {
    const imageData = {
      data: new Uint8ClampedArray(4),
      width: 1,
      height: 1,
    } as ImageData;
    const png = new Blob(["png"], { type: "image/png" });
    const context = {
      createImageData: vi.fn(() => imageData),
      putImageData: vi.fn(),
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => context),
      toBlob: vi.fn((callback: BlobCallback) => callback(png)),
    } as unknown as HTMLCanvasElement;

    await expect(pixelsToPngBlob(pixels(1, 1, [0, 0, 0, 0]), () => canvas)).resolves.toBe(png);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/png");
  });
});

function pixels(width: number, height: number, bytes: number[]): RgbaPixels {
  return { width, height, data: new Uint8ClampedArray(bytes) };
}
