import { describe, expect, it } from "vitest";

import {
  appendStrokePoint,
  beginStroke,
  clearDrawing,
  createDrawingState,
  endStroke,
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

  it("cancels an active stroke before undoing committed history", () => {
    let state = beginStroke(createDrawingState(100, 80), 1, { x: 5, y: 5 });

    state = undoDrawing(state);

    expect(state.activeStroke).toBeNull();
    expect(state.document.strokes).toHaveLength(0);
  });
});
