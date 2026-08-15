export type DrawingTool = "brush" | "eraser" | "line" | "box" | "circle" | "fill";

const FILL_COLOR_TOLERANCE = 8;

export type DrawingColor = readonly [red: number, green: number, blue: number, alpha: number];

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

  const first = state.activeStroke.points[0] ?? normalized;
  const points =
    state.activeStroke.tool === "line" ||
    state.activeStroke.tool === "box" ||
    state.activeStroke.tool === "circle"
      ? [first, normalized]
      : state.activeStroke.tool === "fill"
        ? state.activeStroke.points
        : [...state.activeStroke.points, normalized];

  return {
    ...state,
    activeStroke: {
      ...state.activeStroke,
      points,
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

  if (stroke.tool === "fill") {
    renderFill(context, first, stroke.color);
    return;
  }

  context.globalCompositeOperation = stroke.tool === "eraser" ? "destination-out" : "source-over";
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = stroke.size;

  const last = stroke.points.at(-1) ?? first;
  if (stroke.tool === "line") {
    context.beginPath();
    context.moveTo(first.x, first.y);
    context.lineTo(last.x, last.y);
    context.stroke();
    return;
  }

  if (stroke.tool === "box") {
    context.strokeRect(
      Math.min(first.x, last.x),
      Math.min(first.y, last.y),
      Math.abs(last.x - first.x),
      Math.abs(last.y - first.y),
    );
    return;
  }

  if (stroke.tool === "circle") {
    const radius = Math.hypot(last.x - first.x, last.y - first.y);
    context.beginPath();
    context.arc(first.x, first.y, radius, 0, Math.PI * 2);
    context.stroke();
    return;
  }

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

function renderFill(context: CanvasRenderingContext2D, point: DrawingPoint, color: string): void {
  const { width, height } = context.canvas;
  const image = context.getImageData(0, 0, width, height);
  const startX = Math.min(width - 1, Math.max(0, Math.floor(point.x)));
  const startY = Math.min(height - 1, Math.max(0, Math.floor(point.y)));
  if (floodFillPixels(image.data, width, height, startX, startY, resolveColor(context, color))) {
    context.putImageData(image, 0, 0);
  }
}

export function floodFillPixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  replacement: DrawingColor,
): boolean {
  assertDimension(width, "width");
  assertDimension(height, "height");
  if (pixels.length !== width * height * 4) {
    throw new RangeError("Drawing pixel data must match its dimensions.");
  }
  if (
    !Number.isInteger(startX) ||
    !Number.isInteger(startY) ||
    startX < 0 ||
    startX >= width ||
    startY < 0 ||
    startY >= height
  ) {
    throw new RangeError("Fill point must be inside the drawing.");
  }

  const startPixel = startY * width + startX;
  const startOffset = startPixel * 4;
  const target: DrawingColor = [
    pixels[startOffset] ?? 0,
    pixels[startOffset + 1] ?? 0,
    pixels[startOffset + 2] ?? 0,
    pixels[startOffset + 3] ?? 0,
  ];
  if (colorsMatch(target, replacement)) {
    return false;
  }

  const pending = new Int32Array(width * height);
  let readIndex = 0;
  let writeIndex = 0;
  pending[writeIndex] = startPixel;
  writeIndex += 1;
  writeColor(pixels, startOffset, replacement);

  while (readIndex < writeIndex) {
    const pixel = pending[readIndex];
    readIndex += 1;
    if (pixel === undefined) {
      continue;
    }

    const x = pixel % width;
    const y = Math.floor(pixel / width);
    if (x > 0) {
      writeIndex = queueTargetPixel(pixels, pending, writeIndex, pixel - 1, target, replacement);
    }
    if (x + 1 < width) {
      writeIndex = queueTargetPixel(pixels, pending, writeIndex, pixel + 1, target, replacement);
    }
    if (y > 0) {
      writeIndex = queueTargetPixel(
        pixels,
        pending,
        writeIndex,
        pixel - width,
        target,
        replacement,
      );
    }
    if (y + 1 < height) {
      writeIndex = queueTargetPixel(
        pixels,
        pending,
        writeIndex,
        pixel + width,
        target,
        replacement,
      );
    }
  }

  return true;
}

function queueTargetPixel(
  pixels: Uint8ClampedArray,
  pending: Int32Array,
  writeIndex: number,
  pixel: number,
  target: DrawingColor,
  replacement: DrawingColor,
): number {
  const offset = pixel * 4;
  if (!pixelMatches(pixels, offset, target)) {
    return writeIndex;
  }

  writeColor(pixels, offset, replacement);
  pending[writeIndex] = pixel;
  return writeIndex + 1;
}

function pixelMatches(pixels: Uint8ClampedArray, offset: number, color: DrawingColor): boolean {
  return (
    Math.abs((pixels[offset] ?? 0) - color[0]) <= FILL_COLOR_TOLERANCE &&
    Math.abs((pixels[offset + 1] ?? 0) - color[1]) <= FILL_COLOR_TOLERANCE &&
    Math.abs((pixels[offset + 2] ?? 0) - color[2]) <= FILL_COLOR_TOLERANCE &&
    Math.abs((pixels[offset + 3] ?? 0) - color[3]) <= FILL_COLOR_TOLERANCE
  );
}

function colorsMatch(left: DrawingColor, right: DrawingColor): boolean {
  return (
    left[0] === right[0] && left[1] === right[1] && left[2] === right[2] && left[3] === right[3]
  );
}

function writeColor(pixels: Uint8ClampedArray, offset: number, color: DrawingColor): void {
  pixels[offset] = color[0];
  pixels[offset + 1] = color[1];
  pixels[offset + 2] = color[2];
  pixels[offset + 3] = color[3];
}

function resolveColor(context: CanvasRenderingContext2D, color: string): DrawingColor {
  const scratch = context.canvas.ownerDocument.createElement("canvas");
  scratch.width = 1;
  scratch.height = 1;
  const scratchContext = scratch.getContext("2d");
  if (scratchContext === null) {
    throw new Error("Drawing fill requires a 2D canvas context.");
  }

  scratchContext.fillStyle = color;
  scratchContext.fillRect(0, 0, 1, 1);
  const pixel = scratchContext.getImageData(0, 0, 1, 1).data;
  return [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0, pixel[3] ?? 255];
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
