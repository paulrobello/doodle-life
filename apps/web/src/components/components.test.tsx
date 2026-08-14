import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MeshContract } from "@doodle-life/rig-format";
import type { CanonicalArtwork } from "../artwork";
import {
  addFacePaintStroke,
  addMeshPaintStroke,
  addVisualMaskEdit,
  appendFacePaintStrokePoint,
  appendMeshPaintStrokePoint,
  appendVisualMaskEditPoint,
  CorrectionPanel,
  clearFacePaintRegion,
  clearMeshPaintStrokes,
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

const MESH: MeshContract = {
  coordinateSpace: "source-pixels",
  restPositions: [0, 0, 2, 0, 0, 2],
  textureUVs: [0, 0, 1, 0, 0, 1],
  triangleIndices: [0, 1, 2],
  bodyGroupPerTriangle: ["torso"],
  bodyGroupMembershipsPerVertex: [
    [{ bodyGroup: "torso", weight: 1 }],
    [{ bodyGroup: "torso", weight: 1 }],
    [{ bodyGroup: "torso", weight: 1 }],
  ],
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

  it("shows the selected brush footprint before and during a stroke", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<DrawingStudio onAnimate={vi.fn()} />));
    const canvas = container.querySelector<HTMLCanvasElement>(".dl-drawing-canvas");
    const outline = container.querySelector<SVGGElement>(".dl-brush-outline");
    const edge = outline?.querySelector<SVGCircleElement>(".dl-brush-outline-edge");
    if (canvas === null || outline === null || edge === undefined || edge === null) {
      throw new Error("Drawing brush outline was not rendered");
    }
    Object.defineProperty(canvas, "getBoundingClientRect", {
      value: () => ({ left: 10, top: 20, width: 320, height: 400 }),
    });
    let capturedPointer: number | null = null;
    Object.defineProperty(canvas, "setPointerCapture", {
      value: (pointerId: number) => {
        capturedPointer = pointerId;
      },
    });
    Object.defineProperty(canvas, "hasPointerCapture", {
      value: (pointerId: number) => capturedPointer === pointerId,
    });
    Object.defineProperty(canvas, "releasePointerCapture", {
      value: () => {
        capturedPointer = null;
      },
    });

    await act(async () => {
      canvas.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: 170,
          clientY: 220,
          pointerId: 3,
          pointerType: "mouse",
        }),
      );
    });
    expect(outline.dataset.visible).toBe("true");
    expect(outline.getAttribute("transform")).toBe("translate(320 400)");
    expect(edge.getAttribute("r")).toBe("6");
    expect(container.querySelector<HTMLButtonElement>(".dl-primary-action")?.disabled).toBe(true);

    const size = container.querySelector<HTMLInputElement>('input[type="range"]');
    if (size === null) {
      throw new Error("Drawing brush size control was not rendered");
    }
    const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setInputValue === undefined) {
      throw new Error("HTML input value setter is unavailable");
    }
    await act(async () => {
      setInputValue.call(size, "28");
      size.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
    });
    expect(
      container.querySelector<SVGCircleElement>(".dl-brush-outline-edge")?.getAttribute("r"),
    ).toBe("14");

    await act(async () => {
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          clientX: 170,
          clientY: 220,
          pointerId: 3,
          pointerType: "mouse",
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: 250,
          clientY: 320,
          pointerId: 3,
          pointerType: "mouse",
        }),
      );
    });
    expect(outline.dataset.visible).toBe("true");
    expect(outline.getAttribute("transform")).toBe("translate(480 600)");

    await act(async () => root.unmount());
    container.remove();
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

  it("records and clears normalized mesh ownership paint", () => {
    const started = addMeshPaintStroke(createCorrectionState(), "right-arm", 0.04, {
      x: 0.4,
      y: 0.3,
    });
    const extended = appendMeshPaintStrokePoint(started, 1, { x: 0.7, y: 0.35 });

    expect(extended.meshPaintStrokes[0]).toMatchObject({
      bodyGroup: "right-arm",
      points: [
        { x: 0.4, y: 0.3 },
        { x: 0.7, y: 0.35 },
      ],
    });
    expect(isCorrectionStateDirty(extended)).toBe(true);
    expect(clearMeshPaintStrokes(extended).meshPaintStrokes).toEqual([]);
  });
});

describe("CorrectionPanel", () => {
  it("previews every dragged joint position and commits only when the gesture ends", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      createImageData: (width: number, height: number) =>
        new ImageData(new Uint8ClampedArray(width * height * 4), width, height),
      putImageData: vi.fn(),
    } as never);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <CorrectionPanel
          artwork={ARTWORK}
          automaticJoints={[
            {
              id: "shoulder",
              label: "Shoulder",
              parentId: null,
              automaticPosition: { x: 0.25, y: 0.25 },
              confidence: 1,
              visibility: "visible",
            },
            {
              id: "elbow",
              label: "Elbow",
              parentId: "shoulder",
              automaticPosition: { x: 0.5, y: 0.5 },
              confidence: 1,
              visibility: "visible",
            },
          ]}
          value={createCorrectionState()}
          onChange={onChange}
          initialTab="skeleton"
        />,
      ),
    );

    const overlay = container.querySelector<SVGSVGElement>(".dl-skeleton-overlay");
    const target = container.querySelector<SVGCircleElement>('[aria-label="Move Elbow joint"]');
    const marker = target?.parentElement?.querySelector<SVGCircleElement>(".dl-joint-marker");
    const bone = container.querySelector<SVGLineElement>(".dl-skeleton-overlay line");
    if (
      overlay === null ||
      target === null ||
      marker === undefined ||
      marker === null ||
      bone === null
    ) {
      throw new Error("Skeleton drag controls were not rendered");
    }
    Object.defineProperty(overlay, "getBoundingClientRect", {
      value: () => ({ left: 10, top: 20, width: 100, height: 200 }),
    });
    const setPointerCapture = vi.fn();
    Object.defineProperty(target, "setPointerCapture", { value: setPointerCapture });

    await act(async () => {
      target.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, pointerId: 7, pointerType: "mouse" }),
      );
    });
    expect(setPointerCapture).toHaveBeenCalledWith(7);

    await act(async () => {
      overlay.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: 60, clientY: 120, pointerId: 7 }),
      );
    });
    expect(marker.getAttribute("cx")).toBe("1");
    expect(marker.getAttribute("cy")).toBe("1");
    expect(bone.getAttribute("x2")).toBe("1");
    expect(bone.getAttribute("y2")).toBe("1");
    expect(onChange).not.toHaveBeenCalled();

    await act(async () => {
      overlay.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: 85, clientY: 70, pointerId: 7 }),
      );
    });
    expect(marker.getAttribute("cx")).toBe("1.5");
    expect(marker.getAttribute("cy")).toBe("0.5");
    expect(bone.getAttribute("x2")).toBe("1.5");
    expect(bone.getAttribute("y2")).toBe("0.5");
    expect(onChange).not.toHaveBeenCalled();

    await act(async () => {
      overlay.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 7 }));
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ jointOverrides: { elbow: { x: 0.75, y: 0.25 } } }),
    );

    onChange.mockClear();
    await act(async () => {
      target.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, pointerId: 8, pointerType: "mouse" }),
      );
      overlay.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: 35, clientY: 120, pointerId: 8 }),
      );
      overlay.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: 35, clientY: 170, pointerId: 8 }),
      );
    });
    expect(onChange).not.toHaveBeenCalled();

    await act(async () => {
      overlay.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 8 }));
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ jointOverrides: { elbow: { x: 0.25, y: 0.75 } } }),
    );

    await act(async () => root.unmount());
    container.remove();
  });

  it("renders optional post-reveal tabs and a reset-to-automatic action", () => {
    const markup = renderToStaticMarkup(
      <CorrectionPanel artwork={ARTWORK} value={createCorrectionState()} onChange={vi.fn()} />,
    );

    expect(markup).toContain('role="tablist"');
    expect(markup).toContain("Cutout");
    expect(markup).toContain("Skeleton");
    expect(markup).toContain("Mesh paint");
    expect(markup).toContain("Layering");
    expect(markup).toContain("Face");
    expect(markup).toContain("Reset to automatic");
    expect(markup).toContain("never your original texture");
    expect(markup).toContain("dl-brush-outline");
  });

  it("shows a labeled six-color mesh ownership map", () => {
    const markup = renderToStaticMarkup(
      <CorrectionPanel
        artwork={ARTWORK}
        mesh={MESH}
        value={createCorrectionState()}
        onChange={vi.fn()}
        initialTab="mesh"
      />,
    );

    for (const label of ["Head", "Torso", "Left arm", "Right arm", "Left leg", "Right leg"]) {
      expect(markup).toContain(label);
    }
    expect(markup).toContain('aria-label="Painted mesh ownership map"');
    expect(markup).toContain('data-body-group="torso"');
    expect(markup).toContain("Clear mesh paint");
  });

  it("previews mesh painting locally and commits only when the gesture ends", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      createImageData: (width: number, height: number) =>
        new ImageData(new Uint8ClampedArray(width * height * 4), width, height),
      putImageData: vi.fn(),
    } as never);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <CorrectionPanel
          artwork={ARTWORK}
          mesh={MESH}
          value={createCorrectionState()}
          onChange={onChange}
          initialTab="mesh"
        />,
      ),
    );
    const overlay = container.querySelector<SVGSVGElement>(".dl-mesh-paint-overlay");
    const preview = container.querySelector<SVGPolylineElement>(".dl-mesh-stroke-preview");
    const outline = container.querySelector<SVGGElement>(".dl-brush-outline");
    const edge = outline?.querySelector<SVGCircleElement>(".dl-brush-outline-edge");
    if (
      overlay === null ||
      preview === null ||
      outline === null ||
      edge === undefined ||
      edge === null
    ) {
      throw new Error("Mesh paint controls were not rendered");
    }
    Object.defineProperty(overlay, "getBoundingClientRect", {
      value: () => ({ left: 10, top: 20, width: 100, height: 100 }),
    });
    Object.defineProperty(overlay, "setPointerCapture", { value: vi.fn() });
    Object.defineProperty(overlay, "hasPointerCapture", { value: () => true });
    Object.defineProperty(overlay, "releasePointerCapture", { value: vi.fn() });

    await act(async () => {
      overlay.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: 30,
          clientY: 40,
          pointerId: 4,
          pointerType: "mouse",
        }),
      );
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(outline.dataset.visible).toBe("true");
    expect(outline.getAttribute("transform")).toBe("translate(0.4 0.4)");
    expect(edge.getAttribute("r")).toBe("18");

    await act(async () => {
      overlay.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          clientX: 30,
          clientY: 40,
          pointerId: 4,
          pointerType: "mouse",
        }),
      );
      overlay.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: 80,
          clientY: 70,
          pointerId: 4,
        }),
      );
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(preview.getAttribute("points")).not.toBe("");

    await act(async () => {
      overlay.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 4 }));
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        meshPaintStrokes: [expect.objectContaining({ bodyGroup: "torso" })],
      }),
    );
    expect(preview.getAttribute("points")).toBe("");

    await act(async () => root.unmount());
    container.remove();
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
    expect(markup).toContain('class="dl-brush-outline-edge" r="12"');
    expect(markup).not.toContain("Drag a box");
  });
});
