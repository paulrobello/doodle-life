import { describe, expect, it } from "vitest";

import { createCanonicalArtwork } from "./core";
import {
  appendStrokePoint,
  beginStroke,
  clearDrawing,
  createDrawingState,
  endStroke,
  floodFillPixels,
  redoDrawing,
  setBrushColor,
  setBrushSize,
  setDrawingTool,
  undoDrawing,
} from "./drawing";

describe("drawing history", () => {
  it("commits a pointer stroke with a snapshot of its tool settings", () => {
    let state = createDrawingState(100, 80);
    state = setBrushColor(state, "#ff006e");
    state = setBrushSize(state, 18);
    state = beginStroke(state, 7, { x: 10, y: 15, pressure: 0.2 });
    state = appendStrokePoint(state, 7, { x: 20, y: 25, pressure: 0.8 });
    state = setDrawingTool(state, "eraser");
    state = endStroke(state, 7);

    expect(state.document.strokes).toEqual([
      {
        id: 1,
        tool: "brush",
        color: "#ff006e",
        size: 18,
        points: [
          { x: 10, y: 15, pressure: 0.2 },
          { x: 20, y: 25, pressure: 0.8 },
        ],
      },
    ]);
    expect(state.tool).toBe("eraser");
    expect(state.activeStroke).toBeNull();
  });

  it("ignores events from a pointer that does not own the stroke", () => {
    const active = beginStroke(createDrawingState(100, 80), 4, { x: 1, y: 2 });

    expect(appendStrokePoint(active, 9, { x: 20, y: 20 })).toBe(active);
    expect(endStroke(active, 9)).toBe(active);
  });

  it("clamps pointer coordinates and pressure to the drawing", () => {
    let state = beginStroke(createDrawingState(10, 20), 1, {
      x: -5,
      y: 25,
      pressure: 2,
    });
    state = endStroke(state, 1);

    expect(state.document.strokes[0]?.points[0]).toEqual({
      x: 0,
      y: 20,
      pressure: 1,
    });
  });

  it("supports erasing, undo, redo, and undoable clear", () => {
    let state = createDrawingState(100, 80);
    state = setDrawingTool(state, "eraser");
    state = beginStroke(state, 1, { x: 10, y: 10 });
    state = endStroke(state, 1);
    expect(state.document.strokes[0]?.tool).toBe("eraser");

    state = undoDrawing(state);
    expect(state.document.strokes).toHaveLength(0);
    state = redoDrawing(state);
    expect(state.document.strokes).toHaveLength(1);

    state = clearDrawing(state);
    expect(state.document.strokes).toHaveLength(0);
    state = undoDrawing(state);
    expect(state.document.strokes).toHaveLength(1);
  });

  it("stores Box and Circle as two-point shape actions", () => {
    let state = setDrawingTool(createDrawingState(100, 80), "box");
    state = beginStroke(state, 1, { x: 10, y: 12 });
    state = appendStrokePoint(state, 1, { x: 20, y: 22 });
    state = appendStrokePoint(state, 1, { x: 40, y: 42 });
    state = endStroke(state, 1);

    expect(state.document.strokes[0]).toMatchObject({
      tool: "box",
      points: [
        { x: 10, y: 12 },
        { x: 40, y: 42 },
      ],
    });

    state = setDrawingTool(state, "circle");
    state = beginStroke(state, 2, { x: 15, y: 18 });
    state = appendStrokePoint(state, 2, { x: 55, y: 58 });
    state = endStroke(state, 2);
    expect(state.document.strokes[1]).toMatchObject({ tool: "circle" });

    state = undoDrawing(state);
    expect(state.document.strokes).toHaveLength(1);
    state = redoDrawing(state);
    expect(state.document.strokes).toHaveLength(2);
  });

  it("stores Line as one two-point shape action", () => {
    let state = setDrawingTool(createDrawingState(100, 80), "line");
    state = beginStroke(state, 1, { x: 10, y: 12 });
    state = appendStrokePoint(state, 1, { x: 20, y: 22 });
    state = appendStrokePoint(state, 1, { x: 40, y: 42 });
    state = endStroke(state, 1);

    expect(state.document.strokes[0]).toMatchObject({
      tool: "line",
      points: [
        { x: 10, y: 12 },
        { x: 40, y: 42 },
      ],
    });

    state = undoDrawing(state);
    expect(state.document.strokes).toHaveLength(0);
    state = redoDrawing(state);
    expect(state.document.strokes).toHaveLength(1);
  });

  it("cancels an active stroke before undoing committed history", () => {
    let state = beginStroke(createDrawingState(100, 80), 1, { x: 5, y: 5 });

    state = undoDrawing(state);

    expect(state.activeStroke).toBeNull();
    expect(state.document.strokes).toHaveLength(0);
  });
});

describe("bounded fill", () => {
  it("fills only a four-way contiguous transparent region", () => {
    const width = 5;
    const height = 5;
    const pixels = new Uint8ClampedArray(width * height * 4);
    const navy = [39, 32, 56, 255] as const;
    const coral = [239, 106, 82, 255] as const;
    for (let coordinate = 0; coordinate < width; coordinate += 1) {
      setPixel(pixels, width, coordinate, 0, navy);
      setPixel(pixels, width, coordinate, 4, navy);
      setPixel(pixels, width, 0, coordinate, navy);
      setPixel(pixels, width, 4, coordinate, navy);
    }

    expect(floodFillPixels(pixels, width, height, 2, 2, coral)).toBe(true);
    expect(readPixel(pixels, width, 2, 2)).toEqual(coral);
    expect(readPixel(pixels, width, 1, 3)).toEqual(coral);
    expect(readPixel(pixels, width, 0, 2)).toEqual(navy);
  });

  it("does not cross a diagonal-only connection or rewrite a matching region", () => {
    const pixels = new Uint8ClampedArray(2 * 2 * 4);
    const navy = [39, 32, 56, 255] as const;
    const coral = [239, 106, 82, 255] as const;
    setPixel(pixels, 2, 1, 0, navy);
    setPixel(pixels, 2, 0, 1, navy);

    expect(floodFillPixels(pixels, 2, 2, 0, 0, coral)).toBe(true);
    expect(readPixel(pixels, 2, 1, 1)).toEqual([0, 0, 0, 0]);
    expect(floodFillPixels(pixels, 2, 2, 0, 0, coral)).toBe(false);
  });

  it("absorbs only a small antialiased halo and changes the canonical hash deliberately", async () => {
    const pixels = new Uint8ClampedArray(3 * 4);
    const paper = [255, 250, 240, 255] as const;
    const nearPaper = [249, 246, 236, 251] as const;
    const distinctMark = [246, 250, 240, 255] as const;
    const coral = [239, 106, 82, 255] as const;
    setPixel(pixels, 3, 0, 0, paper);
    setPixel(pixels, 3, 1, 0, nearPaper);
    setPixel(pixels, 3, 2, 0, distinctMark);
    const before = await createCanonicalArtwork({ width: 3, height: 1, data: pixels });

    expect(floodFillPixels(pixels, 3, 1, 0, 0, coral)).toBe(true);

    expect(readPixel(pixels, 3, 0, 0)).toEqual(coral);
    expect(readPixel(pixels, 3, 1, 0)).toEqual(coral);
    expect(readPixel(pixels, 3, 2, 0)).toEqual(distinctMark);
    expect(before.data).toEqual(new Uint8ClampedArray([...paper, ...nearPaper, ...distinctMark]));
    const after = await createCanonicalArtwork({ width: 3, height: 1, data: pixels });
    expect(after.sourceHash).not.toBe(before.sourceHash);
  });
});

function setPixel(
  pixels: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  color: readonly [number, number, number, number],
): void {
  pixels.set(color, (y * width + x) * 4);
}

function readPixel(
  pixels: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
): readonly number[] {
  return Array.from(pixels.slice((y * width + x) * 4, (y * width + x + 1) * 4));
}
