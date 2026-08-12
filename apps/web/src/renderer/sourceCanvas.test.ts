import { HAND_AUTHORED_FIXTURE_RIG } from "@doodle-life/rig-format/fixture";
import { describe, expect, it } from "vitest";
import {
  applyVisualMask,
  assertSourceOnlyCanvasMatchesRig,
  createSourceOnlyCanvas,
  partitionFacePixels,
  type SourceOnlyCanvas,
} from "./sourceCanvas";

function fakeCanvas(): HTMLCanvasElement {
  const context = {
    createImageData: (width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
      width,
      height,
    }),
    putImageData: () => undefined,
  };
  return {
    width: 0,
    height: 0,
    getContext: () => context,
  } as unknown as HTMLCanvasElement;
}

describe("source-only canvas", () => {
  it("changes alpha without inventing or replacing visible RGB", () => {
    const sourceData = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 128]);
    const artwork = {
      width: 2,
      height: 1,
      data: sourceData,
      sourceHash: "immutable-source",
    };

    const masked = applyVisualMask(artwork, new Uint8ClampedArray([128, 255]));

    expect(Array.from(masked.data)).toEqual([10, 20, 30, 128, 40, 50, 60, 128]);
    expect(Array.from(sourceData)).toEqual([10, 20, 30, 255, 40, 50, 60, 128]);
  });

  it("extracts only declared face pixels from the base texture", () => {
    const source = {
      width: 4,
      height: 1,
      data: new Uint8ClampedArray([
        20, 80, 220, 255, 30, 30, 30, 255, 230, 70, 60, 255, 250, 190, 40, 255,
      ]),
    };

    const partitioned = partitionFacePixels(source, [
      { name: "left-eye", vertexIndices: [0], sourcePixelIndices: [0] },
      { name: "mouth", vertexIndices: [0], sourcePixelIndices: [2] },
    ]);

    expect(Array.from(partitioned.base.data)).toEqual([
      20, 80, 220, 0, 30, 30, 30, 255, 230, 70, 60, 0, 250, 190, 40, 255,
    ]);
    expect(Array.from(partitioned.layers[0]?.pixels.data ?? [])).toEqual([
      20, 80, 220, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(Array.from(partitioned.layers[1]?.pixels.data ?? [])).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 230, 70, 60, 255, 0, 0, 0, 0,
    ]);
    expect(partitioned.layers.map((layer) => layer.bounds)).toEqual([
      { x: 0, y: 0, width: 1, height: 1 },
      { x: 2, y: 0, width: 1, height: 1 },
    ]);
  });

  it("tracks a tight source-pixel bound for disconnected face marks", () => {
    const source = {
      width: 5,
      height: 4,
      data: new Uint8ClampedArray(5 * 4 * 4).fill(255),
    };

    const partitioned = partitionFacePixels(source, [
      { name: "left-eye", vertexIndices: [0], sourcePixelIndices: [6, 8, 16, 18] },
    ]);

    expect(partitioned.layers[0]?.bounds).toEqual({ x: 1, y: 1, width: 3, height: 3 });
  });

  it("zeroes invisible output without accepting a support mask", () => {
    const masked = applyVisualMask(
      {
        width: 1,
        height: 1,
        data: new Uint8ClampedArray([90, 80, 70, 255]),
        sourceHash: "immutable-source",
      },
      new Uint8ClampedArray([0]),
    );

    expect(Array.from(masked.data)).toEqual([0, 0, 0, 0]);
  });

  it("rejects a mask with mismatched dimensions", () => {
    expect(() =>
      applyVisualMask(
        {
          width: 2,
          height: 1,
          data: new Uint8ClampedArray(8),
          sourceHash: "immutable-source",
        },
        new Uint8ClampedArray(1),
      ),
    ).toThrow(/dimensions/);
  });

  it("brands a masked canvas with immutable source provenance", () => {
    const width = HAND_AUTHORED_FIXTURE_RIG.artifacts.originalTexture.width;
    const height = HAND_AUTHORED_FIXTURE_RIG.artifacts.originalTexture.height;
    const canvas = createSourceOnlyCanvas(
      {
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
        sourceHash: HAND_AUTHORED_FIXTURE_RIG.sourceHash.slice("sha256:".length),
      },
      new Uint8ClampedArray(width * height).fill(255),
      fakeCanvas,
    );

    expect(() => assertSourceOnlyCanvasMatchesRig(canvas, HAND_AUTHORED_FIXTURE_RIG)).not.toThrow();
  });

  it("rejects raw, hash-mismatched, and dimension-mutated canvases", () => {
    const width = HAND_AUTHORED_FIXTURE_RIG.artifacts.originalTexture.width;
    const height = HAND_AUTHORED_FIXTURE_RIG.artifacts.originalTexture.height;
    const mismatched = createSourceOnlyCanvas(
      {
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
        sourceHash: "0".repeat(64),
      },
      new Uint8ClampedArray(width * height).fill(255),
      fakeCanvas,
    );
    expect(() => assertSourceOnlyCanvasMatchesRig(mismatched, HAND_AUTHORED_FIXTURE_RIG)).toThrow(
      /immutable hash/,
    );

    const matching = createSourceOnlyCanvas(
      {
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
        sourceHash: HAND_AUTHORED_FIXTURE_RIG.sourceHash,
      },
      new Uint8ClampedArray(width * height).fill(255),
      fakeCanvas,
    );
    matching.width -= 1;
    expect(() => assertSourceOnlyCanvasMatchesRig(matching, HAND_AUTHORED_FIXTURE_RIG)).toThrow(
      /dimensions/,
    );

    expect(() =>
      assertSourceOnlyCanvasMatchesRig(fakeCanvas() as SourceOnlyCanvas, HAND_AUTHORED_FIXTURE_RIG),
    ).toThrow(/source-only canvas factory/);
  });
});
