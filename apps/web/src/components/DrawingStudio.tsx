import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";

import {
  appendStrokePoint,
  beginStroke,
  type CanonicalArtwork,
  cancelStroke,
  canonicalizeCanvas,
  clearDrawing,
  createDrawingState,
  type DrawingDocument,
  type DrawingPoint,
  type DrawingState,
  type DrawingTool,
  endStroke,
  redoDrawing,
  renderDrawingState,
  setBrushColor,
  setBrushSize,
  setDrawingTool,
  undoDrawing,
} from "../artwork";
import { BrushOutlineRings, hideBrushOutline, showBrushOutline } from "./BrushOutline";
import "./components.css";

export const DRAWING_CANVAS_WIDTH = 640;
export const DRAWING_CANVAS_HEIGHT = 800;

const BRUSH_COLORS = ["#272038", "#ef6a52", "#f4b942", "#5eb6a2", "#2d7fb8"] as const;
const DRAWING_TOOLS: ReadonlyArray<{
  readonly tool: DrawingTool;
  readonly label: string;
  readonly icon: string;
  readonly shortcut: string;
}> = [
  { tool: "brush", label: "Brush", icon: "✎", shortcut: "B" },
  { tool: "eraser", label: "Eraser", icon: "◇", shortcut: "E" },
  { tool: "line", label: "Line", icon: "╱", shortcut: "L" },
  { tool: "box", label: "Box", icon: "□", shortcut: "R" },
  { tool: "circle", label: "Circle", icon: "○", shortcut: "O" },
  { tool: "fill", label: "Fill", icon: "▨", shortcut: "F" },
];

export interface DrawingStudioProps {
  readonly onAnimate: (
    artwork: CanonicalArtwork & { readonly sourceDrawing: DrawingDocument },
  ) => void | Promise<void>;
  readonly initialColor?: string;
  readonly initialSize?: number;
  readonly className?: string;
}

export interface CanvasBounds {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export function pointInDrawingCanvas(
  clientX: number,
  clientY: number,
  pressure: number,
  bounds: CanvasBounds,
): DrawingPoint {
  if (bounds.width <= 0 || bounds.height <= 0) {
    throw new RangeError("Drawing canvas bounds must be positive.");
  }

  return {
    x: Math.min(
      DRAWING_CANVAS_WIDTH,
      Math.max(0, ((clientX - bounds.left) / bounds.width) * DRAWING_CANVAS_WIDTH),
    ),
    y: Math.min(
      DRAWING_CANVAS_HEIGHT,
      Math.max(0, ((clientY - bounds.top) / bounds.height) * DRAWING_CANVAS_HEIGHT),
    ),
    pressure: Math.min(1, Math.max(0, pressure)),
  };
}

function drawingPointFromEvent(event: PointerEvent<HTMLCanvasElement>): DrawingPoint {
  return pointInDrawingCanvas(
    event.clientX,
    event.clientY,
    event.pressure,
    event.currentTarget.getBoundingClientRect(),
  );
}

function toolLabel(tool: DrawingTool): string {
  return DRAWING_TOOLS.find((option) => option.tool === tool)?.label ?? tool;
}

export function DrawingStudio({
  onAnimate,
  initialColor = "#272038",
  initialSize = 12,
  className = "",
}: DrawingStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const brushOutlineRef = useRef<SVGGElement>(null);
  const [drawing, setDrawing] = useState<DrawingState>(() =>
    createDrawingState(DRAWING_CANVAS_WIDTH, DRAWING_CANVAS_HEIGHT, {
      brushColor: initialColor,
      brushSize: initialSize,
    }),
  );
  const [isPreparing, setIsPreparing] = useState(false);
  const [message, setMessage] = useState("Canvas ready. Draw one full-body character.");

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (context !== null && context !== undefined) {
      renderDrawingState(context, drawing);
    }
  }, [drawing]);

  useEffect(() => {
    if (drawing.tool === "fill") {
      hideBrushOutline(brushOutlineRef.current);
    }
  }, [drawing.tool]);

  const setTool = (tool: DrawingTool): void => {
    setDrawing((current) => setDrawingTool(current, tool));
    setMessage(`${toolLabel(tool)} selected.`);
  };

  const finishPointer = (event: PointerEvent<HTMLCanvasElement>): void => {
    const point = drawingPointFromEvent(event);
    setDrawing((current) =>
      endStroke(appendStrokePoint(current, event.pointerId, point), event.pointerId),
    );
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const updateBrushOutline = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (drawing.tool === "fill") {
      hideBrushOutline(brushOutlineRef.current);
      return;
    }
    const point = drawingPointFromEvent(event);
    showBrushOutline(brushOutlineRef.current, point.x, point.y);
  };

  const handleCanvasKeyDown = (event: KeyboardEvent<HTMLCanvasElement>): void => {
    const withCommand = event.metaKey || event.ctrlKey;
    if (withCommand && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) {
        setDrawing((current) => redoDrawing(current));
        setMessage("Redid the last mark.");
      } else {
        setDrawing((current) => undoDrawing(current));
        setMessage("Undid the last mark.");
      }
      return;
    }

    switch (event.key.toLowerCase()) {
      case "b":
        event.preventDefault();
        setTool("brush");
        break;
      case "e":
        event.preventDefault();
        setTool("eraser");
        break;
      case "l":
        event.preventDefault();
        setTool("line");
        break;
      case "r":
        event.preventDefault();
        setTool("box");
        break;
      case "o":
        event.preventDefault();
        setTool("circle");
        break;
      case "f":
        event.preventDefault();
        setTool("fill");
        break;
      case "[":
        event.preventDefault();
        setDrawing((current) => setBrushSize(current, Math.max(1, current.brushSize - 2)));
        break;
      case "]":
        event.preventDefault();
        setDrawing((current) => setBrushSize(current, current.brushSize + 2));
        break;
    }
  };

  const prepareArtwork = async (): Promise<void> => {
    const canvas = canvasRef.current;
    if (canvas === null || drawing.document.strokes.length === 0) {
      setMessage("Make at least one mark before animating.");
      return;
    }

    setIsPreparing(true);
    setMessage("Locking your original pixels…");
    try {
      const artwork = {
        ...(await canonicalizeCanvas(canvas)),
        sourceDrawing: drawing.document,
      };
      await onAnimate(artwork);
      setMessage("Artwork ready to animate.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Artwork preparation failed.");
    } finally {
      setIsPreparing(false);
    }
  };

  const studioClassName = ["dl-drawing-studio", className].filter(Boolean).join(" ");
  const hasDrawing = drawing.document.strokes.length > 0;

  return (
    <section className={studioClassName} aria-labelledby="drawing-studio-title">
      <header className="dl-tool-heading">
        <div>
          <p className="dl-kicker">Drawing table</p>
          <h2 id="drawing-studio-title">Make your character</h2>
        </div>
        <p className="dl-local-badge">Original pixels stay local</p>
      </header>

      <div className="dl-drawing-layout">
        <aside className="dl-drawing-tools" aria-label="Drawing tools">
          <fieldset className="dl-tool-group">
            <legend>Tool</legend>
            <div className="dl-segmented-tools">
              {DRAWING_TOOLS.map(({ tool, label, icon, shortcut }) => (
                <button
                  className="dl-tool-button"
                  type="button"
                  key={tool}
                  aria-label={label}
                  aria-pressed={drawing.tool === tool}
                  onClick={() => setTool(tool)}
                >
                  <span aria-hidden="true">{icon}</span>
                  {label}
                  <kbd>{shortcut}</kbd>
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="dl-tool-group">
            <legend>Ink color</legend>
            <div className="dl-color-row">
              {BRUSH_COLORS.map((color) => (
                <button
                  className="dl-color-chip"
                  type="button"
                  key={color}
                  aria-label={`Use ${color} ink`}
                  aria-pressed={drawing.brushColor.toLowerCase() === color}
                  style={{ "--chip-color": color } as React.CSSProperties}
                  onClick={() => {
                    setDrawing((current) => {
                      const colored = setBrushColor(current, color);
                      return current.tool === "eraser" ? setDrawingTool(colored, "brush") : colored;
                    });
                  }}
                />
              ))}
              <label className="dl-custom-color">
                <span className="sr-only">Choose a custom ink color</span>
                <input
                  type="color"
                  value={drawing.brushColor}
                  onChange={(event) => {
                    const color = event.currentTarget.value;
                    setDrawing((current) => {
                      const colored = setBrushColor(current, color);
                      return current.tool === "eraser" ? setDrawingTool(colored, "brush") : colored;
                    });
                  }}
                />
                <span aria-hidden="true">+</span>
              </label>
            </div>
          </fieldset>

          <label className="dl-size-control">
            <span>
              Brush size <output>{drawing.brushSize}px</output>
            </span>
            <input
              type="range"
              min="2"
              max="64"
              step="2"
              value={drawing.brushSize}
              onChange={(event) => {
                const size = Number(event.currentTarget.value);
                setDrawing((current) => setBrushSize(current, size));
              }}
            />
          </label>

          <fieldset className="dl-history-actions">
            <legend className="sr-only">Drawing history</legend>
            <button
              type="button"
              aria-label="Undo"
              disabled={drawing.undoStack.length === 0}
              onClick={() => setDrawing((current) => undoDrawing(current))}
            >
              ↶ <span>Undo</span>
            </button>
            <button
              type="button"
              aria-label="Redo"
              disabled={drawing.redoStack.length === 0}
              onClick={() => setDrawing((current) => redoDrawing(current))}
            >
              ↷ <span>Redo</span>
            </button>
            <button
              type="button"
              aria-label="Clear"
              disabled={!hasDrawing}
              onClick={() => {
                setDrawing((current) => clearDrawing(current));
                setMessage("Canvas cleared. Undo can bring it back.");
              }}
            >
              × <span>Clear</span>
            </button>
          </fieldset>

          <p className="dl-shortcuts">
            Shortcuts: B brush · E erase · L line · R box · O circle · F fill · ⌘Z undo · [ ] size
          </p>
        </aside>

        <div className="dl-paper-wrap">
          <div className="dl-canvas-label" aria-hidden="true">
            One character · arms + legs visible
          </div>
          <div className="dl-drawing-canvas-wrap">
            <canvas
              ref={canvasRef}
              className="dl-drawing-canvas"
              data-drawing-tool={drawing.tool}
              width={DRAWING_CANVAS_WIDTH}
              height={DRAWING_CANVAS_HEIGHT}
              tabIndex={0}
              role="img"
              aria-label="Transparent drawing canvas"
              aria-describedby="drawing-canvas-help"
              onKeyDown={handleCanvasKeyDown}
              onPointerEnter={updateBrushOutline}
              onPointerDown={(event) => {
                if (event.pointerType === "mouse" && event.button !== 0) {
                  return;
                }
                event.preventDefault();
                updateBrushOutline(event);
                event.currentTarget.focus({ preventScroll: true });
                event.currentTarget.setPointerCapture(event.pointerId);
                const point = drawingPointFromEvent(event);
                setDrawing((current) => beginStroke(current, event.pointerId, point));
              }}
              onPointerMove={(event) => {
                updateBrushOutline(event);
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
                  return;
                }
                event.preventDefault();
                const point = drawingPointFromEvent(event);
                setDrawing((current) => appendStrokePoint(current, event.pointerId, point));
              }}
              onPointerLeave={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
                  hideBrushOutline(brushOutlineRef.current);
                }
              }}
              onPointerUp={finishPointer}
              onPointerCancel={(event) => {
                hideBrushOutline(brushOutlineRef.current);
                setDrawing((current) => cancelStroke(current, event.pointerId));
              }}
            />
            <svg
              className="dl-brush-outline-layer"
              viewBox={`0 0 ${DRAWING_CANVAS_WIDTH} ${DRAWING_CANVAS_HEIGHT}`}
              aria-hidden="true"
              focusable="false"
            >
              <BrushOutlineRings
                cursorRef={brushOutlineRef}
                radius={drawing.tool === "fill" ? 0 : drawing.brushSize / 2}
              />
            </svg>
          </div>
          <p id="drawing-canvas-help" className="sr-only">
            Draw with a finger, stylus, or mouse. Choose Brush, Eraser, Line, Box, Circle, or Fill.
            Press Command or Control Z to undo.
          </p>
        </div>
      </div>

      <footer className="dl-drawing-footer">
        <p role="status" aria-live="polite">
          {message}
        </p>
        <button
          className="dl-primary-action"
          type="button"
          disabled={!hasDrawing || isPreparing}
          onClick={() => void prepareArtwork()}
        >
          {isPreparing ? "Preparing…" : "Animate my drawing"}
          <span aria-hidden="true">→</span>
        </button>
      </footer>
    </section>
  );
}
