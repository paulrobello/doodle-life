export type DrawingTool = "brush" | "eraser";

export interface DrawingPoint {
  readonly x: number;
  readonly y: number;
  readonly pressure: number;
}

export interface DrawingStroke {
  readonly id: number;
  readonly tool: DrawingTool;
  readonly color: string;
  readonly size: number;
  readonly points: readonly DrawingPoint[];
}

export interface DrawingDocument {
  readonly width: number;
  readonly height: number;
  readonly strokes: readonly DrawingStroke[];
}

export interface ActiveDrawingStroke extends DrawingStroke {
  readonly pointerId: number;
}

export interface DrawingState {
  readonly document: DrawingDocument;
  readonly undoStack: readonly DrawingDocument[];
  readonly redoStack: readonly DrawingDocument[];
  readonly activeStroke: ActiveDrawingStroke | null;
  readonly tool: DrawingTool;
  readonly brushColor: string;
  readonly brushSize: number;
  readonly nextStrokeId: number;
}

export interface DrawingSettings {
  readonly brushColor?: string;
  readonly brushSize?: number;
  readonly tool?: DrawingTool;
}

const DEFAULT_BRUSH_COLOR = "#272038";
const DEFAULT_BRUSH_SIZE = 12;
const MAX_BRUSH_SIZE = 128;

export function createDrawingState(
  width: number,
  height: number,
  settings: DrawingSettings = {},
): DrawingState {
  assertDimension(width, "width");
  assertDimension(height, "height");

  return {
    document: { width, height, strokes: [] },
    undoStack: [],
    redoStack: [],
    activeStroke: null,
    tool: settings.tool ?? "brush",
    brushColor: normalizeColor(settings.brushColor ?? DEFAULT_BRUSH_COLOR),
    brushSize: normalizeBrushSize(settings.brushSize ?? DEFAULT_BRUSH_SIZE),
    nextStrokeId: 1,
  };
}

export function setDrawingTool(state: DrawingState, tool: DrawingTool): DrawingState {
  return state.tool === tool ? state : { ...state, tool };
}

export function setBrushColor(state: DrawingState, brushColor: string): DrawingState {
  const normalized = normalizeColor(brushColor);
  return state.brushColor === normalized ? state : { ...state, brushColor: normalized };
}

export function setBrushSize(state: DrawingState, brushSize: number): DrawingState {
  const normalized = normalizeBrushSize(brushSize);
  return state.brushSize === normalized ? state : { ...state, brushSize: normalized };
}

export function beginStroke(
  state: DrawingState,
  pointerId: number,
  point: Omit<DrawingPoint, "pressure"> & { readonly pressure?: number },
): DrawingState {
  if (state.activeStroke !== null) {
    return state;
  }

  const activeStroke: ActiveDrawingStroke = {
    id: state.nextStrokeId,
    pointerId,
    tool: state.tool,
    color: state.brushColor,
    size: state.brushSize,
    points: [normalizePoint(point, state.document)],
  };

  return { ...state, activeStroke, nextStrokeId: state.nextStrokeId + 1 };
}

export function appendStrokePoint(
  state: DrawingState,
  pointerId: number,
  point: Omit<DrawingPoint, "pressure"> & { readonly pressure?: number },
): DrawingState {
  if (state.activeStroke === null || state.activeStroke.pointerId !== pointerId) {
    return state;
  }

  const normalized = normalizePoint(point, state.document);
  const previous = state.activeStroke.points.at(-1);
  if (
    previous !== undefined &&
    previous.x === normalized.x &&
    previous.y === normalized.y &&
    previous.pressure === normalized.pressure
  ) {
    return state;
  }

  return {
    ...state,
    activeStroke: {
      ...state.activeStroke,
      points: [...state.activeStroke.points, normalized],
    },
  };
}

export function endStroke(state: DrawingState, pointerId: number): DrawingState {
  if (state.activeStroke === null || state.activeStroke.pointerId !== pointerId) {
    return state;
  }

  const { pointerId: _pointerId, ...stroke } = state.activeStroke;
  const document: DrawingDocument = {
    ...state.document,
    strokes: [...state.document.strokes, stroke],
  };

  return {
    ...state,
    document,
    undoStack: [...state.undoStack, state.document],
    redoStack: [],
    activeStroke: null,
  };
}

export function cancelStroke(state: DrawingState, pointerId?: number): DrawingState {
  if (
    state.activeStroke === null ||
    (pointerId !== undefined && state.activeStroke.pointerId !== pointerId)
  ) {
    return state;
  }

  return { ...state, activeStroke: null };
}

export function undoDrawing(state: DrawingState): DrawingState {
  if (state.activeStroke !== null) {
    return { ...state, activeStroke: null };
  }

  const previous = state.undoStack.at(-1);
  if (previous === undefined) {
    return state;
  }

  return {
    ...state,
    document: previous,
    undoStack: state.undoStack.slice(0, -1),
    redoStack: [...state.redoStack, state.document],
  };
}

export function redoDrawing(state: DrawingState): DrawingState {
  if (state.activeStroke !== null) {
    return state;
  }

  const next = state.redoStack.at(-1);
  if (next === undefined) {
    return state;
  }

  return {
    ...state,
    document: next,
    undoStack: [...state.undoStack, state.document],
    redoStack: state.redoStack.slice(0, -1),
  };
}

export function clearDrawing(state: DrawingState): DrawingState {
  const withoutActive = state.activeStroke === null ? state : { ...state, activeStroke: null };
  if (withoutActive.document.strokes.length === 0) {
    return withoutActive;
  }

  return {
    ...withoutActive,
    document: { ...withoutActive.document, strokes: [] },
    undoStack: [...withoutActive.undoStack, withoutActive.document],
    redoStack: [],
  };
}

export function renderDrawingState(context: CanvasRenderingContext2D, state: DrawingState): void {
  context.save();
  context.clearRect(0, 0, state.document.width, state.document.height);

  for (const stroke of state.document.strokes) {
    renderStroke(context, stroke);
  }
  if (state.activeStroke !== null) {
    renderStroke(context, state.activeStroke);
  }

  context.restore();
}

function renderStroke(context: CanvasRenderingContext2D, stroke: DrawingStroke): void {
  const first = stroke.points[0];
  if (first === undefined) {
    return;
  }

  context.globalCompositeOperation = stroke.tool === "eraser" ? "destination-out" : "source-over";
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = stroke.size;

  if (stroke.points.length === 1) {
    context.beginPath();
    context.arc(first.x, first.y, stroke.size / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }

  context.beginPath();
  context.moveTo(first.x, first.y);
  for (const point of stroke.points.slice(1)) {
    context.lineTo(point.x, point.y);
  }
  context.stroke();
}

function normalizePoint(
  point: Omit<DrawingPoint, "pressure"> & { readonly pressure?: number },
  document: DrawingDocument,
): DrawingPoint {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new RangeError("Drawing coordinates must be finite numbers.");
  }

  const pressure = point.pressure ?? 0.5;
  if (!Number.isFinite(pressure)) {
    throw new RangeError("Pointer pressure must be a finite number.");
  }

  return {
    x: clamp(point.x, 0, document.width),
    y: clamp(point.y, 0, document.height),
    pressure: clamp(pressure, 0, 1),
  };
}

function normalizeColor(color: string): string {
  const normalized = color.trim();
  if (normalized.length === 0) {
    throw new RangeError("Brush color cannot be empty.");
  }

  return normalized;
}

function normalizeBrushSize(size: number): number {
  if (!Number.isFinite(size) || size <= 0) {
    throw new RangeError("Brush size must be a positive number.");
  }

  return Math.min(size, MAX_BRUSH_SIZE);
}

function assertDimension(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`Drawing ${name} must be a positive integer.`);
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
