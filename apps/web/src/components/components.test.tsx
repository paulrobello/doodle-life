import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CanonicalArtwork } from "../artwork";
import {
  addFacePaintStroke,
  addVisualMaskEdit,
  appendFacePaintStrokePoint,
  appendVisualMaskEditPoint,
  CorrectionPanel,
  clearFacePaintRegion,
  createCorrectionState,
  faceBrushRadiusForArtwork,
  isCorrectionStateDirty,
  normalizedPointInPreview,
  setArmLayering,
  setFaceRegion,
  setJointOverride,
} from "./CorrectionPanel";
import {
  DRAWING_CANVAS_HEIGHT,
  DRAWING_CANVAS_WIDTH,
  DrawingStudio,
  pointInDrawingCanvas,
} from "./DrawingStudio";

const ARTWORK: CanonicalArtwork = {
  width: 2,
  height: 2,
  data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 0]),
  sourceHash: "fixture-source-hash",
};

describe("DrawingStudio", () => {
  it("applies brush color and size after the input event has finished", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<DrawingStudio onAnimate={vi.fn()} />));
    const color = container.querySelector<HTMLInputElement>('input[type="color"]');
    const size = container.querySelector<HTMLInputElement>('input[type="range"]');
    if (color === null || size === null) {
      throw new Error("Drawing inputs were not rendered");
    }

    await act(async () => {
      color.value = "#ef6a52";
      color.dispatchEvent(new Event("change", { bubbles: true }));
      size.value = "28";
      size.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });

    expect(color.value).toBe("#ef6a52");
    expect(size.value).toBe("28");
    await act(async () => root.unmount());
    container.remove();
  });

  it("maps displayed pointer coordinates into the fixed 640 by 800 source canvas", () => {
    expect(
      pointInDrawingCanvas(250, 450, 0.75, { left: 50, top: 50, width: 400, height: 800 }),
    ).toEqual({ x: 320, y: 400, pressure: 0.75 });
    expect(
      pointInDrawingCanvas(-10, 9999, 2, { left: 0, top: 0, width: 100, height: 100 }),
    ).toEqual({ x: 0, y: DRAWING_CANVAS_HEIGHT, pressure: 1 });
  });

  it("renders the real canvas and every required drawing control", () => {
    const markup = renderToStaticMarkup(<DrawingStudio onAnimate={vi.fn()} />);

    expect(markup).toContain(`width="${DRAWING_CANVAS_WIDTH}"`);
    expect(markup).toContain(`height="${DRAWING_CANVAS_HEIGHT}"`);
    expect(markup).toContain("Brush");
    expect(markup).toContain("Eraser");
    expect(markup).toContain("Box");
    expect(markup).toContain("Circle");
    expect(markup).toContain("Fill");
    expect(markup).toContain("R box");
    expect(markup).toContain("O circle");
    expect(markup).toContain("F fill");
    expect(markup).toContain("Undo");
    expect(markup).toContain("Redo");
    expect(markup).toContain("Clear");
    expect(markup).toContain("Animate my drawing");
    expect(markup).toContain('tabindex="0"');
  });
});

describe("CorrectionState helpers", () => {
  it("normalizes the Face brush against the artwork short edge", () => {
    expect(faceBrushRadiusForArtwork(12, { width: 64, height: 96 })).toBe(12 / 64);
    expect(faceBrushRadiusForArtwork(12, { width: 320, height: 200 })).toBe(12 / 200);
  });

  it("creates mask edits immutably and clamps preview coordinates", () => {
    const automatic = createCorrectionState();
    const point = normalizedPointInPreview(250, 75, {
      left: 50,
      top: 25,
      width: 100,
      height: 100,
    });
    const painted = addVisualMaskEdit(automatic, "foreground", 0.04, point);
    const extended = appendVisualMaskEditPoint(painted, 1, { x: 0.25, y: 0.75 });

    expect(point).toEqual({ x: 1, y: 0.5 });
    expect(automatic.visualMaskEdits).toHaveLength(0);
    expect(painted.nextVisualMaskEditId).toBe(2);
    expect(extended.visualMaskEdits[0]?.points).toEqual([
      { x: 1, y: 0.5 },
      { x: 0.25, y: 0.75 },
    ]);
  });

  it("turns face coloring strokes into bounded control regions", () => {
    const automatic = createCorrectionState();
    const started = addFacePaintStroke(automatic, "leftEye", 0.04, { x: 0.5, y: 0.3 });
    const extended = appendFacePaintStrokePoint(started, 1, { x: 0.7, y: 0.35 });
    const cleared = clearFacePaintRegion(extended, "leftEye");

    expect(automatic.facePaintStrokes).toHaveLength(0);
    expect(started.nextFacePaintStrokeId).toBe(2);
    expect(extended.facePaintStrokes[0]?.points).toEqual([
      { x: 0.5, y: 0.3 },
      { x: 0.7, y: 0.35 },
    ]);
    expect(extended.faceRegions.leftEye?.x).toBeCloseTo(0.46);
    expect(extended.faceRegions.leftEye?.y).toBeCloseTo(0.26);
    expect(extended.faceRegions.leftEye?.width).toBeCloseTo(0.28);
    expect(extended.faceRegions.leftEye?.height).toBeCloseTo(0.13);
    expect(cleared.facePaintStrokes).toHaveLength(0);
    expect(cleared.faceRegions.leftEye).toBeUndefined();
  });

  it("records only mask and geometry corrections and reports dirty state", () => {
    const automatic = createCorrectionState();
    const withJoint = setJointOverride(automatic, "left-hand", { x: 2, y: -1 });
    const withLayer = setArmLayering(withJoint, "leftArm", "front");
    const withFace = setFaceRegion(withLayer, "mouth", {
      x: 0.4,
      y: 0.5,
      width: 0.2,
      height: 0.1,
    });

    expect(withJoint.jointOverrides["left-hand"]).toEqual({ x: 1, y: 0 });
    expect(withLayer.armLayering.leftArm).toBe("front");
    expect(withFace.faceRegions.mouth).toEqual({ x: 0.4, y: 0.5, width: 0.2, height: 0.1 });
    expect(isCorrectionStateDirty(automatic)).toBe(false);
    expect(isCorrectionStateDirty(withFace)).toBe(true);
    expect(Object.keys(withFace)).not.toContain("generatedPixels");
  });
});

describe("CorrectionPanel", () => {
  it("renders optional post-reveal tabs and a reset-to-automatic action", () => {
    const markup = renderToStaticMarkup(
      <CorrectionPanel artwork={ARTWORK} value={createCorrectionState()} onChange={vi.fn()} />,
    );

    expect(markup).toContain('role="tablist"');
    expect(markup).toContain("Cutout");
    expect(markup).toContain("Skeleton");
    expect(markup).toContain("Layering");
    expect(markup).toContain("Face");
    expect(markup).toContain("Reset to automatic");
    expect(markup).toContain("never your original texture");
  });

  it("uses colored face painting instead of rectangle selection", () => {
    const markup = renderToStaticMarkup(
      <CorrectionPanel
        artwork={ARTWORK}
        automaticFaceRegions={[
          { name: "left-eye", vertexIndices: [0], sourcePixelIndices: [0] },
          { name: "right-eye", vertexIndices: [0], sourcePixelIndices: [1] },
          { name: "mouth", vertexIndices: [0], sourcePixelIndices: [2] },
        ]}
        value={createCorrectionState()}
        onChange={vi.fn()}
        initialTab="face"
      />,
    );

    expect(markup).toContain("Paint over what is already there");
    expect(markup).toContain("Automatic face map");
    expect(markup).toContain("3 of 3 found");
    expect(markup).toContain("Automatic face map and brush for left eye");
    expect(markup).toContain('data-face-source="automatic"');
    expect(markup).toContain('data-face-pixel-count="1"');
    expect(markup).toContain("Face brush size");
    expect(markup).toContain("<output>12px</output>");
    expect(markup).toContain('aria-label="Face brush size"');
    expect(markup).toContain('value="12"');
    expect(markup).not.toContain("Drag a box");
  });
});
