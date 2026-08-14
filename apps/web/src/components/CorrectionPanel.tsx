import type { FaceControlRegion, JointVisibility, MeshContract } from "@doodle-life/rig-format";
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from "react";

import { type CanonicalArtwork, writePixelsToCanvas } from "../artwork";
import { MESH_DEBUG_BODY_GROUP_STYLES } from "../renderer/stageModel";
import { BrushOutlineRings, hideBrushOutline, showBrushOutline } from "./BrushOutline";
import "./components.css";

export type CorrectionTab = "cutout" | "skeleton" | "mesh" | "layering" | "face";
export type VisualMaskPaintMode = "foreground" | "background";
export type ArmSide = "leftArm" | "rightArm";
export type ArmLayerMode = "automatic" | "front" | "behind";
export type FaceRegionName = "leftEye" | "rightEye" | "mouth";
export type MeshBodyGroup = "head" | "torso" | "left-arm" | "right-arm" | "left-leg" | "right-leg";

export interface NormalizedPoint {
  readonly x: number;
  readonly y: number;
}

export interface NormalizedRect extends NormalizedPoint {
  readonly width: number;
  readonly height: number;
}

export interface VisualMaskEdit {
  readonly id: number;
  readonly mode: VisualMaskPaintMode;
  readonly radius: number;
  readonly points: readonly NormalizedPoint[];
}

export interface FacePaintStroke {
  readonly id: number;
  readonly region: FaceRegionName;
  readonly radius: number;
  readonly points: readonly NormalizedPoint[];
}

export interface MeshPaintStroke {
  readonly id: number;
  readonly bodyGroup: MeshBodyGroup;
  readonly radius: number;
  readonly points: readonly NormalizedPoint[];
}

export interface CorrectionJoint {
  readonly id: string;
  readonly label: string;
  readonly parentId: string | null;
  readonly automaticPosition: NormalizedPoint;
  readonly confidence: number;
  readonly visibility: JointVisibility;
}

export interface CorrectionState {
  readonly formatVersion: "1";
  readonly visualMaskEdits: readonly VisualMaskEdit[];
  readonly jointOverrides: Readonly<Record<string, NormalizedPoint>>;
  readonly armLayering: Readonly<Record<ArmSide, ArmLayerMode>>;
  readonly faceRegions: Readonly<Partial<Record<FaceRegionName, NormalizedRect>>>;
  readonly facePaintStrokes: readonly FacePaintStroke[];
  readonly meshPaintStrokes: readonly MeshPaintStroke[];
  readonly nextVisualMaskEditId: number;
  readonly nextFacePaintStrokeId: number;
  readonly nextMeshPaintStrokeId: number;
}

export interface CorrectionPanelProps {
  readonly artwork: CanonicalArtwork;
  readonly automaticJoints?: readonly CorrectionJoint[];
  readonly automaticFaceRegions?: readonly FaceControlRegion[];
  readonly mesh?: MeshContract;
  readonly value: CorrectionState;
  readonly onChange: (next: CorrectionState) => void;
  readonly onReset?: () => void;
  readonly initialTab?: CorrectionTab;
  readonly className?: string;
}

export interface PreviewBounds {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const TABS: ReadonlyArray<{
  readonly id: CorrectionTab;
  readonly label: string;
  readonly icon: string;
}> = [
  { id: "cutout", label: "Cutout", icon: "◒" },
  { id: "skeleton", label: "Skeleton", icon: "⌘" },
  { id: "mesh", label: "Mesh paint", icon: "▨" },
  { id: "layering", label: "Layering", icon: "▱" },
  { id: "face", label: "Face", icon: "◡" },
];

const FACE_LABELS: Readonly<Record<FaceRegionName, string>> = {
  leftEye: "Left eye",
  rightEye: "Right eye",
  mouth: "Mouth",
};

const FACE_COLORS: Readonly<Record<FaceRegionName, string>> = {
  leftEye: "#4f9cdb",
  rightEye: "#57ad77",
  mouth: "#7c3aed",
};

const FACE_COLOR_CHANNELS: Readonly<Record<FaceRegionName, readonly [number, number, number]>> = {
  leftEye: [79, 156, 219],
  rightEye: [87, 173, 119],
  mouth: [124, 58, 237],
};

const FACE_REGION_NAMES: Readonly<Record<FaceControlRegion["name"], FaceRegionName>> = {
  "left-eye": "leftEye",
  "right-eye": "rightEye",
  mouth: "mouth",
};

const DEFAULT_FACE_BRUSH_SIZE = 12;
const DEFAULT_MESH_BRUSH_SIZE = 18;

const ARM_LABELS: Readonly<Record<ArmSide, string>> = {
  leftArm: "Left arm",
  rightArm: "Right arm",
};

export function createCorrectionState(): CorrectionState {
  return {
    formatVersion: "1",
    visualMaskEdits: [],
    jointOverrides: {},
    armLayering: { leftArm: "automatic", rightArm: "automatic" },
    faceRegions: {},
    facePaintStrokes: [],
    meshPaintStrokes: [],
    nextVisualMaskEditId: 1,
    nextFacePaintStrokeId: 1,
    nextMeshPaintStrokeId: 1,
  };
}

export function faceBrushRadiusForArtwork(
  brushSize: number,
  artwork: Pick<CanonicalArtwork, "width" | "height">,
): number {
  return brushSize / Math.min(artwork.width, artwork.height);
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function normalizedPointInPreview(
  clientX: number,
  clientY: number,
  bounds: PreviewBounds,
): NormalizedPoint {
  if (bounds.width <= 0 || bounds.height <= 0) {
    throw new RangeError("Correction preview bounds must be positive.");
  }
  return {
    x: clampUnit((clientX - bounds.left) / bounds.width),
    y: clampUnit((clientY - bounds.top) / bounds.height),
  };
}

export function addVisualMaskEdit(
  state: CorrectionState,
  mode: VisualMaskPaintMode,
  radius: number,
  point: NormalizedPoint,
): CorrectionState {
  const edit: VisualMaskEdit = {
    id: state.nextVisualMaskEditId,
    mode,
    radius: clampUnit(radius),
    points: [{ x: clampUnit(point.x), y: clampUnit(point.y) }],
  };
  return {
    ...state,
    visualMaskEdits: [...state.visualMaskEdits, edit],
    nextVisualMaskEditId: state.nextVisualMaskEditId + 1,
  };
}

export function appendVisualMaskEditPoint(
  state: CorrectionState,
  editId: number,
  point: NormalizedPoint,
): CorrectionState {
  const normalized = { x: clampUnit(point.x), y: clampUnit(point.y) };
  return {
    ...state,
    visualMaskEdits: state.visualMaskEdits.map((edit) => {
      if (edit.id !== editId) {
        return edit;
      }
      const previous = edit.points.at(-1);
      if (previous?.x === normalized.x && previous.y === normalized.y) {
        return edit;
      }
      return { ...edit, points: [...edit.points, normalized] };
    }),
  };
}

export function setJointOverride(
  state: CorrectionState,
  jointId: string,
  position: NormalizedPoint,
): CorrectionState {
  return {
    ...state,
    jointOverrides: {
      ...state.jointOverrides,
      [jointId]: { x: clampUnit(position.x), y: clampUnit(position.y) },
    },
  };
}

export function setArmLayering(
  state: CorrectionState,
  arm: ArmSide,
  mode: ArmLayerMode,
): CorrectionState {
  return { ...state, armLayering: { ...state.armLayering, [arm]: mode } };
}

export function setFaceRegion(
  state: CorrectionState,
  region: FaceRegionName,
  rect: NormalizedRect | null,
): CorrectionState {
  const nextRegions = { ...state.faceRegions };
  if (rect === null) {
    delete nextRegions[region];
  } else {
    nextRegions[region] = {
      x: clampUnit(rect.x),
      y: clampUnit(rect.y),
      width: Math.min(1 - clampUnit(rect.x), Math.max(0, rect.width)),
      height: Math.min(1 - clampUnit(rect.y), Math.max(0, rect.height)),
    };
  }
  return { ...state, faceRegions: nextRegions };
}

function paintedFaceRegion(
  strokes: readonly FacePaintStroke[],
  region: FaceRegionName,
): NormalizedRect | null {
  const matching = strokes.filter((stroke) => stroke.region === region);
  if (matching.length === 0) {
    return null;
  }

  let left = 1;
  let top = 1;
  let right = 0;
  let bottom = 0;
  for (const stroke of matching) {
    for (const point of stroke.points) {
      left = Math.min(left, point.x - stroke.radius);
      top = Math.min(top, point.y - stroke.radius);
      right = Math.max(right, point.x + stroke.radius);
      bottom = Math.max(bottom, point.y + stroke.radius);
    }
  }

  const x = clampUnit(left);
  const y = clampUnit(top);
  return {
    x,
    y,
    width: clampUnit(right) - x,
    height: clampUnit(bottom) - y,
  };
}

function withPaintedFaceRegion(
  state: CorrectionState,
  region: FaceRegionName,
  facePaintStrokes: readonly FacePaintStroke[],
): CorrectionState {
  return setFaceRegion(
    { ...state, facePaintStrokes },
    region,
    paintedFaceRegion(facePaintStrokes, region),
  );
}

export function addFacePaintStroke(
  state: CorrectionState,
  region: FaceRegionName,
  radius: number,
  point: NormalizedPoint,
): CorrectionState {
  const stroke: FacePaintStroke = {
    id: state.nextFacePaintStrokeId,
    region,
    radius: clampUnit(radius),
    points: [{ x: clampUnit(point.x), y: clampUnit(point.y) }],
  };
  return withPaintedFaceRegion(
    { ...state, nextFacePaintStrokeId: state.nextFacePaintStrokeId + 1 },
    region,
    [...state.facePaintStrokes, stroke],
  );
}

export function appendFacePaintStrokePoint(
  state: CorrectionState,
  strokeId: number,
  point: NormalizedPoint,
): CorrectionState {
  const normalized = { x: clampUnit(point.x), y: clampUnit(point.y) };
  const stroke = state.facePaintStrokes.find((candidate) => candidate.id === strokeId);
  if (stroke === undefined) {
    return state;
  }
  const facePaintStrokes = state.facePaintStrokes.map((candidate) => {
    if (candidate.id !== strokeId) {
      return candidate;
    }
    const previous = candidate.points.at(-1);
    return previous?.x === normalized.x && previous.y === normalized.y
      ? candidate
      : { ...candidate, points: [...candidate.points, normalized] };
  });
  return withPaintedFaceRegion(state, stroke.region, facePaintStrokes);
}

export function clearFacePaintRegion(
  state: CorrectionState,
  region: FaceRegionName,
): CorrectionState {
  return withPaintedFaceRegion(
    state,
    region,
    state.facePaintStrokes.filter((stroke) => stroke.region !== region),
  );
}

export function addMeshPaintStroke(
  state: CorrectionState,
  bodyGroup: MeshBodyGroup,
  radius: number,
  point: NormalizedPoint,
): CorrectionState {
  return {
    ...state,
    meshPaintStrokes: [
      ...state.meshPaintStrokes,
      {
        id: state.nextMeshPaintStrokeId,
        bodyGroup,
        radius: clampUnit(radius),
        points: [{ x: clampUnit(point.x), y: clampUnit(point.y) }],
      },
    ],
    nextMeshPaintStrokeId: state.nextMeshPaintStrokeId + 1,
  };
}

export function appendMeshPaintStrokePoint(
  state: CorrectionState,
  strokeId: number,
  point: NormalizedPoint,
): CorrectionState {
  const normalized = { x: clampUnit(point.x), y: clampUnit(point.y) };
  return {
    ...state,
    meshPaintStrokes: state.meshPaintStrokes.map((stroke) => {
      if (stroke.id !== strokeId) {
        return stroke;
      }
      const previous = stroke.points.at(-1);
      return previous?.x === normalized.x && previous.y === normalized.y
        ? stroke
        : { ...stroke, points: [...stroke.points, normalized] };
    }),
  };
}

export function clearMeshPaintStrokes(state: CorrectionState): CorrectionState {
  return { ...state, meshPaintStrokes: [] };
}

export function isCorrectionStateDirty(state: CorrectionState): boolean {
  return (
    state.visualMaskEdits.length > 0 ||
    Object.keys(state.jointOverrides).length > 0 ||
    Object.values(state.armLayering).some((mode) => mode !== "automatic") ||
    Object.keys(state.faceRegions).length > 0 ||
    state.meshPaintStrokes.length > 0
  );
}

function ArtworkPreview({ artwork }: { readonly artwork: CanonicalArtwork }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (canvasRef.current !== null) {
      writePixelsToCanvas(canvasRef.current, artwork);
    }
  }, [artwork]);

  return (
    <canvas
      ref={canvasRef}
      className="dl-correction-artwork"
      width={artwork.width}
      height={artwork.height}
      role="img"
      aria-label="Original artwork correction preview"
    />
  );
}

function MaskEditor({
  artwork,
  state,
  mode,
  radius,
  commit,
}: {
  readonly artwork: CanonicalArtwork;
  readonly state: CorrectionState;
  readonly mode: VisualMaskPaintMode;
  readonly radius: number;
  readonly commit: (next: CorrectionState) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const brushOutlineRef = useRef<SVGGElement>(null);
  const stateRef = useRef(state);
  const activeEditId = useRef<number | null>(null);
  stateRef.current = state;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    writePixelsToCanvas(canvas, artwork);
    const context = canvas.getContext("2d");
    if (context === null) {
      return;
    }
    const shortEdge = Math.min(artwork.width, artwork.height);
    context.save();
    context.lineCap = "round";
    context.lineJoin = "round";
    for (const edit of state.visualMaskEdits) {
      const first = edit.points[0];
      if (first === undefined) {
        continue;
      }
      context.strokeStyle =
        edit.mode === "foreground" ? "rgba(25, 138, 112, 0.68)" : "rgba(216, 74, 63, 0.68)";
      context.fillStyle = context.strokeStyle;
      context.lineWidth = Math.max(2, edit.radius * shortEdge * 2);
      context.beginPath();
      context.moveTo(first.x * artwork.width, first.y * artwork.height);
      for (const point of edit.points.slice(1)) {
        context.lineTo(point.x * artwork.width, point.y * artwork.height);
      }
      if (edit.points.length === 1) {
        context.arc(
          first.x * artwork.width,
          first.y * artwork.height,
          context.lineWidth / 2,
          0,
          Math.PI * 2,
        );
        context.fill();
      } else {
        context.stroke();
      }
    }
    context.restore();
  }, [artwork, state.visualMaskEdits]);

  const pointFromEvent = (event: PointerEvent<HTMLCanvasElement>): NormalizedPoint =>
    normalizedPointInPreview(
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );
  const updateBrushOutline = (event: PointerEvent<HTMLCanvasElement>): NormalizedPoint => {
    const point = pointFromEvent(event);
    showBrushOutline(brushOutlineRef.current, point.x * artwork.width, point.y * artwork.height);
    return point;
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        className="dl-correction-canvas"
        width={artwork.width}
        height={artwork.height}
        tabIndex={0}
        role="img"
        aria-label={`${mode === "foreground" ? "Keep" : "Remove"} visual mask brush preview`}
        onPointerEnter={updateBrushOutline}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button !== 0) {
            return;
          }
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          const editId = stateRef.current.nextVisualMaskEditId;
          const next = addVisualMaskEdit(stateRef.current, mode, radius, updateBrushOutline(event));
          activeEditId.current = editId;
          stateRef.current = next;
          commit(next);
        }}
        onPointerMove={(event) => {
          const point = updateBrushOutline(event);
          if (
            activeEditId.current === null ||
            !event.currentTarget.hasPointerCapture(event.pointerId)
          ) {
            return;
          }
          event.preventDefault();
          const next = appendVisualMaskEditPoint(stateRef.current, activeEditId.current, point);
          stateRef.current = next;
          commit(next);
        }}
        onPointerLeave={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
            hideBrushOutline(brushOutlineRef.current);
          }
        }}
        onPointerUp={(event) => {
          activeEditId.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={() => {
          activeEditId.current = null;
          hideBrushOutline(brushOutlineRef.current);
        }}
      />
      <svg
        className="dl-brush-outline-layer"
        viewBox={`0 0 ${artwork.width} ${artwork.height}`}
        aria-hidden="true"
        focusable="false"
      >
        <BrushOutlineRings
          cursorRef={brushOutlineRef}
          radius={radius * Math.min(artwork.width, artwork.height)}
        />
      </svg>
    </>
  );
}

function SkeletonEditor({
  artwork,
  joints,
  state,
  commit,
}: {
  readonly artwork: CanonicalArtwork;
  readonly joints: readonly CorrectionJoint[];
  readonly state: CorrectionState;
  readonly commit: (next: CorrectionState) => void;
}) {
  const activeJoint = useRef<string | null>(null);
  const dragPreviewRef = useRef<{
    readonly jointId: string;
    readonly position: NormalizedPoint;
  } | null>(null);
  const [dragPreview, setDragPreview] = useState<{
    readonly jointId: string;
    readonly position: NormalizedPoint;
  } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const positions = new Map(
    joints.map((joint) => [joint.id, state.jointOverrides[joint.id] ?? joint.automaticPosition]),
  );
  if (dragPreview !== null) {
    positions.set(dragPreview.jointId, dragPreview.position);
  }

  const moveJoint = (jointId: string, point: NormalizedPoint): void => {
    const next = setJointOverride(stateRef.current, jointId, point);
    stateRef.current = next;
    commit(next);
  };

  const finishDrag = (): void => {
    const preview = dragPreviewRef.current;
    activeJoint.current = null;
    dragPreviewRef.current = null;
    setDragPreview(null);
    if (preview !== null) {
      moveJoint(preview.jointId, preview.position);
    }
  };

  return (
    <div className="dl-correction-preview">
      <ArtworkPreview artwork={artwork} />
      {joints.length === 0 ? (
        <p className="dl-empty-overlay">No automatic joints were supplied for this artwork.</p>
      ) : (
        <svg
          className="dl-correction-overlay dl-skeleton-overlay"
          viewBox={`0 0 ${artwork.width} ${artwork.height}`}
          aria-label="Draggable skeleton joint corrections"
          onPointerMove={(event) => {
            if (activeJoint.current === null) {
              return;
            }
            const point = normalizedPointInPreview(
              event.clientX,
              event.clientY,
              event.currentTarget.getBoundingClientRect(),
            );
            const preview = { jointId: activeJoint.current, position: point };
            dragPreviewRef.current = preview;
            setDragPreview(preview);
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        >
          {joints.map((joint) => {
            const child = positions.get(joint.id);
            const parent = joint.parentId === null ? undefined : positions.get(joint.parentId);
            if (child === undefined || parent === undefined) {
              return null;
            }
            return (
              <line
                key={`${joint.parentId}-${joint.id}`}
                x1={parent.x * artwork.width}
                y1={parent.y * artwork.height}
                x2={child.x * artwork.width}
                y2={child.y * artwork.height}
              />
            );
          })}
          {joints.map((joint) => {
            const position = positions.get(joint.id);
            if (position === undefined) {
              return null;
            }
            const touchRadius = Math.max(8, Math.min(artwork.width, artwork.height) * 0.024);
            const markerRadius = Math.max(2.5, Math.min(artwork.width, artwork.height) * 0.01);
            return (
              <g
                key={joint.id}
                data-joint-source={joint.visibility === "inferred" ? "fallback" : "found"}
              >
                {/* biome-ignore lint/a11y/useSemanticElements: The draggable joint must stay in SVG coordinates. */}
                <circle
                  className="dl-joint-hit-target"
                  cx={position.x * artwork.width}
                  cy={position.y * artwork.height}
                  r={touchRadius}
                  tabIndex={0}
                  role="button"
                  aria-label={`Move ${joint.label} joint`}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    activeJoint.current = joint.id;
                    dragPreviewRef.current = null;
                    setDragPreview(null);
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onKeyDown={(event) => {
                    const step = event.shiftKey ? 0.025 : 0.008;
                    const delta = {
                      ArrowLeft: { x: -step, y: 0 },
                      ArrowRight: { x: step, y: 0 },
                      ArrowUp: { x: 0, y: -step },
                      ArrowDown: { x: 0, y: step },
                    }[event.key];
                    if (delta !== undefined) {
                      event.preventDefault();
                      moveJoint(joint.id, {
                        x: position.x + delta.x,
                        y: position.y + delta.y,
                      });
                    }
                  }}
                />
                <circle
                  className="dl-joint-marker"
                  cx={position.x * artwork.width}
                  cy={position.y * artwork.height}
                  r={markerRadius}
                />
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

function MeshEditor({
  artwork,
  mesh,
  state,
  bodyGroup,
  setBodyGroup,
  commit,
}: {
  readonly artwork: CanonicalArtwork;
  readonly mesh: MeshContract | undefined;
  readonly state: CorrectionState;
  readonly bodyGroup: MeshBodyGroup;
  readonly setBodyGroup: (bodyGroup: MeshBodyGroup) => void;
  readonly commit: (next: CorrectionState) => void;
}) {
  const [brushSize, setBrushSize] = useState(DEFAULT_MESH_BRUSH_SIZE);
  const stateRef = useRef(state);
  const pendingState = useRef<CorrectionState | null>(null);
  const activeStrokeId = useRef<number | null>(null);
  const previewLine = useRef<SVGPolylineElement>(null);
  const previewDot = useRef<SVGCircleElement>(null);
  const brushOutlineRef = useRef<SVGGElement>(null);
  stateRef.current = state;

  const pointFromEvent = (event: PointerEvent<SVGSVGElement>): NormalizedPoint =>
    normalizedPointInPreview(
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );
  const updateBrushOutline = (event: PointerEvent<SVGSVGElement>): NormalizedPoint => {
    const point = pointFromEvent(event);
    showBrushOutline(brushOutlineRef.current, point.x * artwork.width, point.y * artwork.height);
    return point;
  };
  const drawPreview = (stroke: MeshPaintStroke): void => {
    const points = stroke.points.map(
      (point) => `${point.x * artwork.width},${point.y * artwork.height}`,
    );
    previewLine.current?.setAttribute("points", points.join(" "));
    const last = stroke.points.at(-1);
    if (last !== undefined) {
      previewDot.current?.setAttribute("cx", String(last.x * artwork.width));
      previewDot.current?.setAttribute("cy", String(last.y * artwork.height));
      previewDot.current?.setAttribute(
        "r",
        String(stroke.radius * Math.min(artwork.width, artwork.height)),
      );
    }
  };
  const clearPreview = (): void => {
    previewLine.current?.setAttribute("points", "");
    previewDot.current?.setAttribute("r", "0");
  };
  const finishStroke = (): void => {
    const next = pendingState.current;
    activeStrokeId.current = null;
    pendingState.current = null;
    clearPreview();
    if (next !== null) {
      stateRef.current = next;
      commit(next);
    }
  };

  return (
    <div className="dl-mesh-editor">
      <fieldset className="dl-mesh-group-picker">
        <legend>Paint owner</legend>
        {MESH_DEBUG_BODY_GROUP_STYLES.map((style) => (
          <button
            type="button"
            key={style.bodyGroup}
            aria-pressed={bodyGroup === style.bodyGroup}
            onClick={() => setBodyGroup(style.bodyGroup)}
          >
            <span style={{ backgroundColor: style.cssColor }} aria-hidden="true" />
            {style.label}
          </button>
        ))}
      </fieldset>
      <label className="dl-size-control dl-mesh-size">
        <span>
          Mesh brush size <output>{brushSize}px</output>
        </span>
        <input
          type="range"
          min="6"
          max="60"
          step="1"
          value={brushSize}
          aria-label="Mesh brush size"
          onChange={(event) => setBrushSize(Number(event.currentTarget.value))}
        />
      </label>
      <div className="dl-correction-preview">
        <ArtworkPreview artwork={artwork} />
        {mesh === undefined ? (
          <p className="dl-empty-overlay">No support mesh was supplied for this artwork.</p>
        ) : (
          <svg
            className="dl-correction-overlay dl-mesh-paint-overlay"
            viewBox={`0 0 ${artwork.width} ${artwork.height}`}
            role="img"
            aria-label="Painted mesh ownership map"
            onPointerEnter={updateBrushOutline}
            onPointerDown={(event) => {
              if (event.pointerType === "mouse" && event.button !== 0) {
                return;
              }
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              const strokeId = stateRef.current.nextMeshPaintStrokeId;
              const next = addMeshPaintStroke(
                stateRef.current,
                bodyGroup,
                brushSize / Math.min(artwork.width, artwork.height),
                updateBrushOutline(event),
              );
              activeStrokeId.current = strokeId;
              pendingState.current = next;
              const stroke = next.meshPaintStrokes.at(-1);
              if (stroke !== undefined) {
                drawPreview(stroke);
              }
            }}
            onPointerMove={(event) => {
              const point = updateBrushOutline(event);
              if (
                activeStrokeId.current === null ||
                pendingState.current === null ||
                !event.currentTarget.hasPointerCapture(event.pointerId)
              ) {
                return;
              }
              event.preventDefault();
              const next = appendMeshPaintStrokePoint(
                pendingState.current,
                activeStrokeId.current,
                point,
              );
              pendingState.current = next;
              const stroke = next.meshPaintStrokes.at(-1);
              if (stroke !== undefined) {
                drawPreview(stroke);
              }
            }}
            onPointerLeave={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
                hideBrushOutline(brushOutlineRef.current);
              }
            }}
            onPointerUp={(event) => {
              finishStroke();
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onPointerCancel={() => {
              finishStroke();
              hideBrushOutline(brushOutlineRef.current);
            }}
          >
            {mesh.bodyGroupPerTriangle.map((triangleBodyGroup, triangleIndex) => {
              const triangleVertexIndices = [0, 1, 2].map(
                (corner) => mesh.triangleIndices[triangleIndex * 3 + corner],
              );
              const vertices = triangleVertexIndices.flatMap((vertexIndex): readonly number[] => {
                return vertexIndex === undefined
                  ? []
                  : [
                      mesh.restPositions[vertexIndex * 2] ?? 0,
                      mesh.restPositions[vertexIndex * 2 + 1] ?? 0,
                    ];
              });
              const style = MESH_DEBUG_BODY_GROUP_STYLES.find(
                (candidate) => candidate.bodyGroup === triangleBodyGroup,
              );
              return vertices.length === 6 ? (
                <polygon
                  key={triangleVertexIndices.join("-")}
                  data-body-group={triangleBodyGroup}
                  points={`${vertices[0]},${vertices[1]} ${vertices[2]},${vertices[3]} ${vertices[4]},${vertices[5]}`}
                  fill={style?.cssColor ?? "#718096"}
                />
              ) : null;
            })}
            <polyline
              ref={previewLine}
              className="dl-mesh-stroke-preview"
              style={{
                stroke: MESH_DEBUG_BODY_GROUP_STYLES.find((style) => style.bodyGroup === bodyGroup)
                  ?.cssColor,
                strokeWidth: brushSize * 2,
              }}
            />
            <circle
              ref={previewDot}
              className="dl-mesh-stroke-preview"
              r="0"
              style={{
                fill: MESH_DEBUG_BODY_GROUP_STYLES.find((style) => style.bodyGroup === bodyGroup)
                  ?.cssColor,
              }}
            />
            <BrushOutlineRings cursorRef={brushOutlineRef} radius={brushSize} />
          </svg>
        )}
      </div>
      <button
        type="button"
        className="dl-clear-mesh-paint"
        disabled={state.meshPaintStrokes.length === 0}
        onClick={() => commit(clearMeshPaintStrokes(stateRef.current))}
      >
        Clear mesh paint
      </button>
    </div>
  );
}

function FaceEditor({
  artwork,
  automaticFaceRegions,
  state,
  region,
  setRegion,
  commit,
}: {
  readonly artwork: CanonicalArtwork;
  readonly automaticFaceRegions: readonly FaceControlRegion[];
  readonly state: CorrectionState;
  readonly region: FaceRegionName;
  readonly setRegion: (region: FaceRegionName) => void;
  readonly commit: (next: CorrectionState) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const brushOutlineRef = useRef<SVGGElement>(null);
  const activeStroke = useRef<number | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [brushSize, setBrushSize] = useState(DEFAULT_FACE_BRUSH_SIZE);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    writePixelsToCanvas(canvas, artwork);
    const context = canvas.getContext("2d");
    if (context === null) {
      return;
    }

    const pixels = context.getImageData(0, 0, artwork.width, artwork.height);
    for (const automaticRegion of automaticFaceRegions) {
      const regionName = FACE_REGION_NAMES[automaticRegion.name];
      const color = FACE_COLOR_CHANNELS[regionName];
      for (const pixelIndex of automaticRegion.sourcePixelIndices ?? []) {
        if (
          !Number.isInteger(pixelIndex) ||
          pixelIndex < 0 ||
          pixelIndex >= artwork.width * artwork.height
        ) {
          continue;
        }
        const dataIndex = pixelIndex * 4;
        const tintAlpha = 0.68;
        pixels.data[dataIndex] = Math.round(
          (pixels.data[dataIndex] ?? 0) * (1 - tintAlpha) + color[0] * tintAlpha,
        );
        pixels.data[dataIndex + 1] = Math.round(
          (pixels.data[dataIndex + 1] ?? 0) * (1 - tintAlpha) + color[1] * tintAlpha,
        );
        pixels.data[dataIndex + 2] = Math.round(
          (pixels.data[dataIndex + 2] ?? 0) * (1 - tintAlpha) + color[2] * tintAlpha,
        );
      }
    }
    context.putImageData(pixels, 0, 0);

    context.save();
    context.globalAlpha = 0.72;
    for (const [name, rect] of Object.entries(state.faceRegions) as Array<
      [FaceRegionName, NormalizedRect]
    >) {
      if (state.facePaintStrokes.some((stroke) => stroke.region === name)) {
        continue;
      }
      context.fillStyle = FACE_COLORS[name];
      context.beginPath();
      context.ellipse(
        (rect.x + rect.width / 2) * artwork.width,
        (rect.y + rect.height / 2) * artwork.height,
        (rect.width * artwork.width) / 2,
        (rect.height * artwork.height) / 2,
        0,
        0,
        Math.PI * 2,
      );
      context.fill();
    }
    for (const stroke of state.facePaintStrokes) {
      const first = stroke.points[0];
      if (first === undefined) {
        continue;
      }
      context.strokeStyle = FACE_COLORS[stroke.region];
      context.fillStyle = FACE_COLORS[stroke.region];
      context.lineCap = "round";
      context.lineJoin = "round";
      context.lineWidth = stroke.radius * 2 * Math.min(artwork.width, artwork.height);
      context.beginPath();
      context.moveTo(first.x * artwork.width, first.y * artwork.height);
      for (const point of stroke.points.slice(1)) {
        context.lineTo(point.x * artwork.width, point.y * artwork.height);
      }
      if (stroke.points.length === 1) {
        context.arc(
          first.x * artwork.width,
          first.y * artwork.height,
          context.lineWidth / 2,
          0,
          Math.PI * 2,
        );
        context.fill();
      } else {
        context.stroke();
      }
    }
    context.restore();
  }, [artwork, automaticFaceRegions, state.facePaintStrokes, state.faceRegions]);

  const pointFromEvent = (event: PointerEvent<HTMLCanvasElement>): NormalizedPoint =>
    normalizedPointInPreview(
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );
  const updateBrushOutline = (event: PointerEvent<HTMLCanvasElement>): NormalizedPoint => {
    const point = pointFromEvent(event);
    showBrushOutline(brushOutlineRef.current, point.x * artwork.width, point.y * artwork.height);
    return point;
  };

  const automaticRegions = new Map(
    automaticFaceRegions.map((automaticRegion) => [
      FACE_REGION_NAMES[automaticRegion.name],
      automaticRegion,
    ]),
  );
  const detectedCount = [...automaticRegions.values()].filter(
    (automaticRegion) => (automaticRegion.sourcePixelIndices?.length ?? 0) > 0,
  ).length;

  return (
    <div>
      <div className="dl-face-map-summary">
        <strong>Automatic face map</strong>
        <span>{detectedCount} of 3 found</span>
      </div>
      <fieldset className="dl-face-region-picker">
        <legend className="sr-only">Face region to mark</legend>
        {(Object.keys(FACE_LABELS) as FaceRegionName[]).map((faceRegion) => {
          const automaticRegion = automaticRegions.get(faceRegion);
          const automaticPixelCount = automaticRegion?.sourcePixelIndices?.length ?? 0;
          const edited = state.faceRegions[faceRegion] !== undefined;
          return (
            <button
              type="button"
              key={faceRegion}
              aria-label={FACE_LABELS[faceRegion]}
              aria-pressed={region === faceRegion}
              data-face-source={edited ? "edited" : automaticPixelCount > 0 ? "automatic" : "none"}
              data-face-pixel-count={automaticPixelCount}
              onClick={() => setRegion(faceRegion)}
            >
              <span
                className="dl-face-color"
                style={{ backgroundColor: FACE_COLORS[faceRegion] }}
                aria-hidden="true"
              />
              <span className="dl-face-label">{FACE_LABELS[faceRegion]}</span>
              <span className="dl-face-source">
                {edited ? "Edited" : automaticPixelCount > 0 ? "Auto" : "Not found"}
              </span>
            </button>
          );
        })}
      </fieldset>
      <label className="dl-size-control dl-face-size">
        <span>
          Face brush size <output>{brushSize}px</output>
        </span>
        <input
          type="range"
          min="4"
          max="64"
          step="1"
          value={brushSize}
          aria-label="Face brush size"
          onChange={(event) => setBrushSize(Number(event.currentTarget.value))}
        />
      </label>
      <div className="dl-correction-preview">
        <canvas
          ref={canvasRef}
          className="dl-correction-canvas dl-face-canvas"
          width={artwork.width}
          height={artwork.height}
          role="img"
          aria-label={`Automatic face map and brush for ${FACE_LABELS[region].toLowerCase()}`}
          onPointerEnter={updateBrushOutline}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) {
              return;
            }
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            const next = addFacePaintStroke(
              stateRef.current,
              region,
              faceBrushRadiusForArtwork(brushSize, artwork),
              updateBrushOutline(event),
            );
            activeStroke.current = stateRef.current.nextFacePaintStrokeId;
            stateRef.current = next;
            commit(next);
          }}
          onPointerMove={(event) => {
            const point = updateBrushOutline(event);
            if (
              activeStroke.current === null ||
              !event.currentTarget.hasPointerCapture(event.pointerId)
            ) {
              return;
            }
            const next = appendFacePaintStrokePoint(stateRef.current, activeStroke.current, point);
            stateRef.current = next;
            commit(next);
          }}
          onPointerLeave={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
              hideBrushOutline(brushOutlineRef.current);
            }
          }}
          onPointerUp={(event) => {
            activeStroke.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => {
            activeStroke.current = null;
            hideBrushOutline(brushOutlineRef.current);
          }}
        />
        <svg
          className="dl-brush-outline-layer"
          viewBox={`0 0 ${artwork.width} ${artwork.height}`}
          aria-hidden="true"
          focusable="false"
        >
          <BrushOutlineRings
            cursorRef={brushOutlineRef}
            radius={
              faceBrushRadiusForArtwork(brushSize, artwork) *
              Math.min(artwork.width, artwork.height)
            }
          />
        </svg>
      </div>
      <div className="dl-face-actions">
        <button
          type="button"
          disabled={state.faceRegions[region] === undefined}
          onClick={() => {
            const next = clearFacePaintRegion(stateRef.current, region);
            stateRef.current = next;
            commit(next);
          }}
        >
          Clear selected
        </button>
      </div>
    </div>
  );
}

export function CorrectionPanel({
  artwork,
  automaticJoints = [],
  automaticFaceRegions = [],
  mesh,
  value,
  onChange,
  onReset,
  initialTab = "cutout",
  className = "",
}: CorrectionPanelProps) {
  const baseId = useId();
  const valueRef = useRef(value);
  valueRef.current = value;
  const [activeTab, setActiveTab] = useState<CorrectionTab>(initialTab);
  const [maskMode, setMaskMode] = useState<VisualMaskPaintMode>("foreground");
  const [maskRadius, setMaskRadius] = useState(0.035);
  const [faceRegion, setFaceRegionSelection] = useState<FaceRegionName>("leftEye");
  const [meshBodyGroup, setMeshBodyGroup] = useState<MeshBodyGroup>("torso");

  const commit = (next: CorrectionState): void => {
    valueRef.current = next;
    onChange(next);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, tab: CorrectionTab): void => {
    const currentIndex = TABS.findIndex((candidate) => candidate.id === tab);
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TABS.length - 1;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      const nextTab = TABS[nextIndex];
      if (nextTab !== undefined) {
        setActiveTab(nextTab.id);
        const nextButton = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
          `[data-tab="${nextTab.id}"]`,
        );
        nextButton?.focus();
      }
    }
  };

  const panelClassName = ["dl-correction-panel", className].filter(Boolean).join(" ");
  const editCount =
    value.visualMaskEdits.length +
    Object.keys(value.jointOverrides).length +
    Object.keys(value.faceRegions).length +
    value.meshPaintStrokes.length +
    Object.values(value.armLayering).filter((mode) => mode !== "automatic").length;
  const fallbackJoints = automaticJoints.filter((joint) => joint.visibility === "inferred");
  const foundJointCount = automaticJoints.length - fallbackJoints.length;

  return (
    <section className={panelClassName} aria-labelledby={`${baseId}-title`}>
      <header className="dl-correction-heading">
        <div>
          <p className="dl-kicker">Optional tune-up</p>
          <h2 id={`${baseId}-title`}>Fix character</h2>
          <p>Your automatic result stays safe. Change only what looks off.</p>
        </div>
        <div className="dl-correction-summary" aria-live="polite">
          <strong>{editCount}</strong>
          <span>{editCount === 1 ? "change" : "changes"}</span>
        </div>
      </header>

      <div className="dl-correction-tabs" role="tablist" aria-label="Character corrections">
        {TABS.map((tab) => (
          <button
            type="button"
            role="tab"
            key={tab.id}
            id={`${baseId}-${tab.id}-tab`}
            data-tab={tab.id}
            aria-controls={`${baseId}-${tab.id}-panel`}
            aria-selected={activeTab === tab.id}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
          >
            <span aria-hidden="true">{tab.icon}</span>
            {tab.label}
          </button>
        ))}
      </div>

      <div
        className="dl-correction-body"
        id={`${baseId}-${activeTab}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-${activeTab}-tab`}
      >
        {activeTab === "cutout" ? (
          <div className="dl-editor-grid">
            <div className="dl-editor-copy">
              <p className="dl-step-number">01 · Cutout</p>
              <h3>Keep the marks that belong</h3>
              <p>Paint green to keep part of the drawing, or coral to leave paper behind.</p>
              <fieldset className="dl-mask-mode">
                <legend className="sr-only">Visual mask brush</legend>
                <button
                  type="button"
                  aria-pressed={maskMode === "foreground"}
                  onClick={() => setMaskMode("foreground")}
                >
                  <span className="dl-mode-dot is-keep" /> Keep
                </button>
                <button
                  type="button"
                  aria-pressed={maskMode === "background"}
                  onClick={() => setMaskMode("background")}
                >
                  <span className="dl-mode-dot is-remove" /> Remove
                </button>
              </fieldset>
              <label className="dl-size-control dl-mask-size">
                <span>
                  Mask brush <output>{Math.round(maskRadius * 640)}px</output>
                </span>
                <input
                  type="range"
                  min="0.01"
                  max="0.1"
                  step="0.005"
                  value={maskRadius}
                  onChange={(event) => setMaskRadius(Number(event.currentTarget.value))}
                />
              </label>
            </div>
            <div className="dl-correction-preview">
              <MaskEditor
                artwork={artwork}
                state={value}
                mode={maskMode}
                radius={maskRadius}
                commit={commit}
              />
            </div>
          </div>
        ) : null}

        {activeTab === "skeleton" ? (
          <div className="dl-editor-grid">
            <div className="dl-editor-copy">
              <p className="dl-step-number">02 · Skeleton</p>
              <h3>Put the dots on the bends</h3>
              <p>
                Drag a joint to the matching shoulder, elbow, hip, or knee. Arrow keys work too.
              </p>
              <div
                className="dl-joint-map-summary"
                role="status"
                aria-label="Automatic joint confidence"
              >
                <span>
                  <strong>{foundJointCount}</strong> of {automaticJoints.length} found
                </span>
                <span>
                  <strong>{fallbackJoints.length}</strong> template{" "}
                  {fallbackJoints.length === 1 ? "fallback" : "fallbacks"}
                </span>
              </div>
              {fallbackJoints.length > 0 ? (
                <ul className="dl-joint-fallback-list" aria-label="Template fallback joints">
                  {fallbackJoints.map((joint) => (
                    <li key={joint.id}>
                      <span>{joint.label}</span>
                      <strong>
                        {value.jointOverrides[joint.id] === undefined
                          ? "Template fallback"
                          : "Fallback corrected"}
                      </strong>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <SkeletonEditor
              artwork={artwork}
              joints={automaticJoints}
              state={value}
              commit={commit}
            />
          </div>
        ) : null}

        {activeTab === "mesh" ? (
          <div className="dl-editor-grid">
            <div className="dl-editor-copy">
              <p className="dl-step-number">03 · Mesh paint</p>
              <h3>Tell each patch what it belongs to</h3>
              <p>
                Choose a body part, then paint over triangles that have the wrong color. This
                changes movement ownership only—never the drawing itself.
              </p>
            </div>
            <MeshEditor
              artwork={artwork}
              mesh={mesh}
              state={value}
              bodyGroup={meshBodyGroup}
              setBodyGroup={setMeshBodyGroup}
              commit={commit}
            />
          </div>
        ) : null}

        {activeTab === "layering" ? (
          <div className="dl-layering-editor">
            <div className="dl-editor-copy">
              <p className="dl-step-number">04 · Layering</p>
              <h3>Which arm passes in front?</h3>
              <p>Automatic is best most of the time. Override an arm only when it crosses oddly.</p>
            </div>
            <div className="dl-layering-cards">
              {(Object.keys(ARM_LABELS) as ArmSide[]).map((arm) => (
                <fieldset key={arm}>
                  <legend>{ARM_LABELS[arm]}</legend>
                  <div className={`dl-paper-person ${arm}`} aria-hidden="true">
                    <span className="body" />
                    <span className="arm" />
                  </div>
                  {(["automatic", "front", "behind"] as const).map((mode) => (
                    <label key={mode}>
                      <input
                        type="radio"
                        name={`${baseId}-${arm}`}
                        value={mode}
                        checked={value.armLayering[arm] === mode}
                        onChange={() => commit(setArmLayering(valueRef.current, arm, mode))}
                      />
                      <span>{mode === "automatic" ? "Automatic" : `Always ${mode}`}</span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          </div>
        ) : null}

        {activeTab === "face" ? (
          <div className="dl-editor-grid">
            <div className="dl-editor-copy">
              <p className="dl-step-number">05 · Face</p>
              <h3>Paint over what is already there</h3>
              <p>
                Choose an eye or mouth, then color over the existing marks. The tint is only a
                control mask—your drawing stays unchanged.
              </p>
            </div>
            <FaceEditor
              artwork={artwork}
              automaticFaceRegions={automaticFaceRegions}
              state={value}
              region={faceRegion}
              setRegion={setFaceRegionSelection}
              commit={commit}
            />
          </div>
        ) : null}
      </div>

      <footer className="dl-correction-footer">
        <p>Corrections change masks and geometry only—never your original texture.</p>
        <button
          type="button"
          disabled={!isCorrectionStateDirty(value)}
          onClick={() => {
            commit(createCorrectionState());
            onReset?.();
          }}
        >
          ↺ Reset to automatic
        </button>
      </footer>
    </section>
  );
}
