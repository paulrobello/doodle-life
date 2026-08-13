import { describe, expect, it } from "vitest";

import {
  analyzeArtworkLocally,
  createCanonicalArtwork,
  type DrawingDocument,
  type DrawingPoint,
  type DrawingStroke,
} from "../artwork";
import { createAutomaticRig } from "./automaticRig";

const WIDTH = 640;
const HEIGHT = 800;
const DARK = "#272038";
const GOLD = "#f4b942";
const CORAL = "#ef6a52";
const BLUE = "#2d7fb8";
const GREEN = "#5eb6a2";

describe("in-app drawn perception", () => {
  it("keeps spiky hair out of both arm chains", async () => {
    const { artwork, document } = await createSpikyHairDrawing();
    const sourceBytes = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;

    const rig = await createAutomaticRig(
      { ...artwork, sourceDrawing: document },
      analyzeArtworkLocally(artwork),
    );

    expect(jointPosition(rig, "left-shoulder")[1]).toBeGreaterThan(300);
    expect(jointPosition(rig, "left-elbow")[1]).toBeGreaterThan(270);
    expect(jointPosition(rig, "left-hand")[1]).toBeGreaterThan(200);
    expect(jointPosition(rig, "left-hand")[1]).toBeLessThan(290);
    expect(jointPosition(rig, "left-hand")[0]).toBeLessThan(150);
    expect(jointPosition(rig, "right-shoulder")[1]).toBeGreaterThan(300);
    expect(jointPosition(rig, "right-hand")[0]).toBeGreaterThan(500);
    expect(rig.sourceDrawing?.armStrokeOrder).toEqual({
      "left-arm": 11,
      "right-arm": 12,
    });
    expect(rig.sourceDrawing?.strokes.map((stroke) => stroke.order)).toEqual(
      document.strokes.map((_, order) => order),
    );
    expect(rig.sourceDrawing?.strokes[11]?.points.map((point) => point.pressure)).toEqual([
      0.35, 0.6, 0.75, 0.9,
    ]);
    expect(artwork.data).toEqual(sourceBytes);
    expect(artwork.sourceHash).toBe(sourceHash);
    expect(rig.sourceHash).toBe(`sha256:${sourceHash}`);
  });

  it("rejects a head outline and hair stroke that resemble a paired arm set", async () => {
    const { artwork, document } = await createHeadHairPairDrawing();
    const sourceBytes = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;

    const rig = await createAutomaticRig(
      { ...artwork, sourceDrawing: document },
      analyzeArtworkLocally(artwork),
    );
    const goldPixels = pixelsWithColor(artwork.data, parseColor(GOLD));
    const armJointNames = [
      "left-shoulder",
      "left-elbow",
      "left-hand",
      "right-shoulder",
      "right-elbow",
      "right-hand",
    ] as const;

    expect(rig.sourceDrawing?.armStrokeOrder).toEqual({
      "left-arm": 11,
      "right-arm": 12,
    });
    expect(
      armJointNames.filter((name) => {
        const [x, y] = jointPosition(rig, name);
        return goldPixels.has(Math.round(y) * WIDTH + Math.round(x));
      }),
    ).toEqual([]);
    const leftEye = new Set(
      rig.faceControlRegions?.find((region) => region.name === "left-eye")?.sourcePixelIndices ??
        [],
    );
    const rightEye = new Set(
      rig.faceControlRegions?.find((region) => region.name === "right-eye")?.sourcePixelIndices ??
        [],
    );
    const mouth = new Set(
      rig.faceControlRegions?.find((region) => region.name === "mouth")?.sourcePixelIndices ?? [],
    );
    const greenPixels = pixelsWithColor(artwork.data, parseColor(GREEN));
    const bluePixels = pixelsWithColor(artwork.data, parseColor(BLUE));
    const coralPixels = pixelsWithColor(artwork.data, parseColor(CORAL));
    const darkPixels = pixelsWithColor(artwork.data, parseColor(DARK));
    const goldPixelsInFace = pixelsWithColor(artwork.data, parseColor(GOLD));

    expect([...greenPixels].every((pixelIndex) => leftEye.has(pixelIndex))).toBe(true);
    expect([...bluePixels].every((pixelIndex) => rightEye.has(pixelIndex))).toBe(true);
    expect([...coralPixels].every((pixelIndex) => mouth.has(pixelIndex))).toBe(true);
    expect(
      [...leftEye, ...rightEye, ...mouth].filter(
        (pixelIndex) => darkPixels.has(pixelIndex) || goldPixelsInFace.has(pixelIndex),
      ),
    ).toEqual([]);
    expect(rig.sourceDrawing?.strokes.map((stroke) => stroke.order)).toEqual(
      document.strokes.map((_, order) => order),
    );
    expect(rig.sourceDrawing?.strokes[11]?.points.map((point) => point.pressure)).toEqual([
      0.35, 0.6, 0.9,
    ]);
    expect(artwork.data).toEqual(sourceBytes);
    expect(artwork.sourceHash).toBe(sourceHash);
    expect(rig.sourceHash).toBe(`sha256:${sourceHash}`);
  });

  it("assigns the coral mouth without claiming head or hair pixels", async () => {
    const { artwork, document } = await createSpikyHairDrawing();
    const sourceBytes = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;

    const rig = await createAutomaticRig(
      { ...artwork, sourceDrawing: document },
      analyzeArtworkLocally(artwork),
    );
    const mouth = rig.faceControlRegions?.find((region) => region.name === "mouth");
    const selected = new Set(mouth?.sourcePixelIndices ?? []);
    const coralPixels = pixelsWithColor(artwork.data, parseColor(CORAL));
    const darkPixels = pixelsWithColor(artwork.data, parseColor(DARK));
    const goldPixels = pixelsWithColor(artwork.data, parseColor(GOLD));

    expect(selected.size).toBeGreaterThan(0);
    expect([...coralPixels].every((pixelIndex) => selected.has(pixelIndex))).toBe(true);
    expect([...selected].filter((pixelIndex) => darkPixels.has(pixelIndex))).toEqual([]);
    expect([...selected].filter((pixelIndex) => goldPixels.has(pixelIndex))).toEqual([]);
    expect(artwork.data).toEqual(sourceBytes);
    expect(artwork.sourceHash).toBe(sourceHash);
  });
});

async function createSpikyHairDrawing() {
  const strokes: DrawingStroke[] = [
    brushStroke(1, DARK, 12, ellipsePoints(320, 190, 78, 105, 36)),
    brushStroke(2, GOLD, 12, [
      point(240, 130, 0.3),
      point(205, 76, 0.5),
      point(260, 118, 0.7),
      point(255, 48, 0.65),
      point(305, 112, 0.8),
      point(330, 68, 0.55),
      point(350, 118, 0.75),
      point(382, 72, 0.6),
      point(390, 132, 0.85),
    ]),
    brushStroke(3, GREEN, 18, [point(292, 172, 0.5)]),
    brushStroke(4, BLUE, 24, [point(344, 172, 0.55)]),
    brushStroke(5, CORAL, 12, [point(292, 245, 0.4), point(350, 245, 0.8)]),
    brushStroke(6, DARK, 14, [point(280, 334, 0.3), point(258, 470, 0.55), point(270, 590, 0.75)]),
    brushStroke(7, DARK, 14, [point(280, 334, 0.35), point(370, 334, 0.7)]),
    brushStroke(8, DARK, 14, [point(370, 334, 0.35), point(386, 470, 0.6), point(370, 590, 0.8)]),
    brushStroke(9, DARK, 14, [point(270, 590, 0.4), point(370, 590, 0.75)]),
    brushStroke(10, DARK, 14, [
      point(294, 590, 0.35),
      point(286, 680, 0.6),
      point(258, 756, 0.9),
      point(205, 750, 0.7),
    ]),
    brushStroke(11, DARK, 14, [
      point(348, 590, 0.35),
      point(356, 680, 0.65),
      point(372, 756, 0.9),
      point(440, 754, 0.75),
    ]),
    brushStroke(12, DARK, 16, [
      point(280, 334, 0.35),
      point(180, 350, 0.6),
      point(104, 300, 0.75),
      point(82, 250, 0.9),
    ]),
    brushStroke(13, DARK, 16, [point(370, 334, 0.3), point(468, 372, 0.65), point(554, 430, 0.95)]),
    brushStroke(14, DARK, 12, [point(90, 268, 0.4), point(62, 225, 0.75)]),
    brushStroke(15, DARK, 12, [point(90, 268, 0.45), point(54, 276, 0.8)]),
    brushStroke(16, DARK, 12, [point(540, 421, 0.45), point(578, 405, 0.75)]),
    brushStroke(17, DARK, 12, [point(540, 421, 0.4), point(582, 462, 0.8)]),
  ];
  const document: DrawingDocument = { width: WIDTH, height: HEIGHT, strokes };
  const data = renderDocument(document);
  return {
    artwork: await createCanonicalArtwork({ width: WIDTH, height: HEIGHT, data }),
    document,
  };
}

async function createHeadHairPairDrawing() {
  const base = await createSpikyHairDrawing();
  const openHead = [...ellipsePoints(320, 190, 78, 105, 36).slice(0, -1), point(397, 184, 0.6)];
  const strokes: DrawingStroke[] = [
    brushStroke(1, DARK, 12, openHead),
    ...base.document.strokes.slice(1, 5),
    brushStroke(6, DARK, 14, [point(280, 300, 0.3), point(258, 390, 0.55), point(270, 480, 0.75)]),
    brushStroke(7, DARK, 14, [point(280, 300, 0.35), point(370, 300, 0.7)]),
    brushStroke(8, DARK, 14, [point(370, 300, 0.35), point(386, 390, 0.6), point(370, 480, 0.8)]),
    brushStroke(9, DARK, 14, [point(270, 480, 0.4), point(370, 480, 0.75)]),
    brushStroke(10, DARK, 14, [
      point(294, 480, 0.35),
      point(286, 530, 0.6),
      point(258, 580, 0.9),
      point(205, 578, 0.7),
    ]),
    brushStroke(11, DARK, 14, [
      point(348, 480, 0.35),
      point(356, 530, 0.65),
      point(372, 580, 0.9),
      point(440, 578, 0.75),
    ]),
    brushStroke(12, DARK, 16, [point(280, 300, 0.35), point(230, 342, 0.6), point(170, 350, 0.9)]),
    brushStroke(13, DARK, 16, [point(370, 300, 0.3), point(420, 342, 0.65), point(480, 350, 0.95)]),
  ];
  const document: DrawingDocument = { width: WIDTH, height: HEIGHT, strokes };
  const data = renderDocument(document);
  return {
    artwork: await createCanonicalArtwork({ width: WIDTH, height: HEIGHT, data }),
    document,
  };
}

function brushStroke(
  id: number,
  color: string,
  size: number,
  points: readonly DrawingPoint[],
): DrawingStroke {
  return { id, tool: "brush", color, size, points };
}

function point(x: number, y: number, pressure: number): DrawingPoint {
  return { x, y, pressure };
}

function ellipsePoints(
  centerX: number,
  centerY: number,
  radiusX: number,
  radiusY: number,
  steps: number,
): readonly DrawingPoint[] {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const angle = (index / steps) * Math.PI * 2;
    return point(centerX + Math.cos(angle) * radiusX, centerY + Math.sin(angle) * radiusY, 0.6);
  });
}

function renderDocument(document: DrawingDocument): Uint8ClampedArray {
  const data = new Uint8ClampedArray(document.width * document.height * 4);
  for (const stroke of document.strokes) {
    const color = parseColor(stroke.color);
    const first = stroke.points[0];
    if (first === undefined) {
      continue;
    }
    paintCircle(data, document.width, document.height, first.x, first.y, stroke.size / 2, color);
    for (let index = 1; index < stroke.points.length; index += 1) {
      const start = stroke.points[index - 1];
      const end = stroke.points[index];
      if (start !== undefined && end !== undefined) {
        paintSegment(data, document.width, document.height, start, end, stroke.size / 2, color);
      }
    }
  }
  return data;
}

function paintSegment(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  start: DrawingPoint,
  end: DrawingPoint,
  radius: number,
  color: readonly [number, number, number, number],
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) * 2));
  for (let step = 0; step <= steps; step += 1) {
    const progress = step / steps;
    paintCircle(
      data,
      width,
      height,
      start.x + (end.x - start.x) * progress,
      start.y + (end.y - start.y) * progress,
      radius,
      color,
    );
  }
}

function paintCircle(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  radius: number,
  color: readonly [number, number, number, number],
): void {
  for (let y = Math.floor(centerY - radius); y <= Math.ceil(centerY + radius); y += 1) {
    for (let x = Math.floor(centerX - radius); x <= Math.ceil(centerX + radius); x += 1) {
      if (
        x >= 0 &&
        x < width &&
        y >= 0 &&
        y < height &&
        Math.hypot(x - centerX, y - centerY) <= radius
      ) {
        data.set(color, (y * width + x) * 4);
      }
    }
  }
}

function parseColor(color: string): readonly [number, number, number, number] {
  return [
    Number.parseInt(color.slice(1, 3), 16),
    Number.parseInt(color.slice(3, 5), 16),
    Number.parseInt(color.slice(5, 7), 16),
    255,
  ];
}

function pixelsWithColor(
  data: Uint8ClampedArray,
  color: readonly [number, number, number, number],
): ReadonlySet<number> {
  const pixels = new Set<number>();
  for (let pixelIndex = 0; pixelIndex < data.length / 4; pixelIndex += 1) {
    const offset = pixelIndex * 4;
    if (color.every((channel, channelIndex) => data[offset + channelIndex] === channel)) {
      pixels.add(pixelIndex);
    }
  }
  return pixels;
}

function jointPosition(
  rig: Awaited<ReturnType<typeof createAutomaticRig>>,
  name: string,
): readonly [number, number] {
  const index = rig.skeleton.jointNames.indexOf(name);
  return [
    rig.skeleton.restPositions[index * 2] ?? 0,
    rig.skeleton.restPositions[index * 2 + 1] ?? 0,
  ];
}
