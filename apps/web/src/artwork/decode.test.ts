import { describe, expect, it, vi } from "vitest";

import {
  type ArtworkDecodeAdapter,
  type DecodedArtworkBitmap,
  applyImageElementDecodePolicy,
  decodeArtworkBlob,
  inferArtworkMimeType,
} from "./decode";

describe("artwork upload decoding", () => {
  it("explicitly preserves EXIF orientation in the image-element fallback", () => {
    const setProperty = vi.fn();
    const image = {
      decoding: "auto",
      style: { setProperty },
    };

    applyImageElementDecodePolicy(image);

    expect(image.decoding).toBe("async");
    expect(setProperty).toHaveBeenCalledWith("image-orientation", "from-image");
  });

  it("accepts PNG, JPEG, and WebP MIME types", () => {
    expect(inferArtworkMimeType(blob("image/png"))).toBe("image/png");
    expect(inferArtworkMimeType(blob("image/jpeg"))).toBe("image/jpeg");
    expect(inferArtworkMimeType(blob("image/webp"))).toBe("image/webp");
    expect(inferArtworkMimeType(blob("image/jpg"))).toBe("image/jpeg");
  });

  it("uses a file extension only when the MIME type is absent", () => {
    const upload = blob("") as Blob & { name: string };
    Object.defineProperty(upload, "name", { value: "MY-DRAWING.WeBp" });

    expect(inferArtworkMimeType(upload)).toBe("image/webp");
  });

  it("rejects unsupported declared content types", async () => {
    const adapter = fakeAdapter([0, 0, 0, 0]);

    await expect(decodeArtworkBlob(blob("image/gif"), adapter)).rejects.toThrow(
      "PNG, JPEG, or WebP",
    );
    expect(adapter.decode).not.toHaveBeenCalled();
  });

  it("returns canonical pixels and a content hash, then releases the bitmap", async () => {
    const adapter = fakeAdapter([99, 88, 77, 0]);

    const artwork = await decodeArtworkBlob(blob("image/png"), adapter);

    expect(artwork.sourceMimeType).toBe("image/png");
    expect([...artwork.data]).toEqual([0, 0, 0, 0]);
    expect(artwork.sourceHash).toMatch(/^[a-f0-9]{64}$/);
    const bitmap = await vi.mocked(adapter.decode).mock.results[0]?.value;
    expect(bitmap?.close).toHaveBeenCalledOnce();
  });

  it("releases the bitmap when pixel extraction fails", async () => {
    const close = vi.fn();
    const bitmap: DecodedArtworkBitmap = {
      source: {} as CanvasImageSource,
      width: 1,
      height: 1,
      close,
    };
    const adapter: ArtworkDecodeAdapter = {
      decode: vi.fn(async () => bitmap),
      readPixels: vi.fn(() => {
        throw new Error("canvas failed");
      }),
    };

    await expect(decodeArtworkBlob(blob("image/png"), adapter)).rejects.toThrow("canvas failed");
    expect(close).toHaveBeenCalledOnce();
  });
});

function blob(type: string): Blob {
  return new Blob([new Uint8Array([1, 2, 3])], { type });
}

function fakeAdapter(bytes: number[]): ArtworkDecodeAdapter {
  return {
    decode: vi.fn(async () => ({
      source: {} as CanvasImageSource,
      width: 1,
      height: 1,
      close: vi.fn(),
    })),
    readPixels: vi.fn(() => ({
      width: 1,
      height: 1,
      data: new Uint8ClampedArray(bytes),
    })),
  };
}
