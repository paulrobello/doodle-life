import { type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from "react";

import { type CanonicalArtwork, writePixelsToCanvas } from "../artwork";
import "./components.css";

export type CorrectionTab = "cutout" | "skeleton" | "layering" | "face";
export type VisualMaskPaintMode = "foreground" | "background";
export type ArmSide = "leftArm" | "rightArm";
export type ArmLayerMode = "automatic" | "front" | "behind";
export type FaceRegionName = "leftEye" | "rightEye" | "mouth";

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

export interface CorrectionJoint {
  readonly id: string;
  readonly label: string;
  readonly parentId: string | null;
  readonly automaticPosition: NormalizedPoint;
}

export interface CorrectionState {
  readonly formatVersion: "1";
  readonly visualMaskEdits: readonly VisualMaskEdit[];
  readonly jointOverrides: Readonly<Record<string, NormalizedPoint>>;
  readonly armLayering: Readonly<Record<ArmSide, ArmLayerMode>>;
  readonly faceRegions: Readonly<Partial<Record<FaceRegionName, NormalizedRect>>>;
  readonly nextVisualMaskEditId: number;
}

export interface CorrectionPanelProps {
  readonly artwork: CanonicalArtwork;
  readonly automaticJoints?: readonly CorrectionJoint[];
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
  { id: "layering", label: "Layering", icon: "▱" },
  { id: "face", label: "Face", icon: "◡" },
];

const FACE_LABELS: Readonly<Record<FaceRegionName, string>> = {
  leftEye: "Left eye",
  rightEye: "Right eye",
  mouth: "Mouth",
};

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
    nextVisualMaskEditId: 1,
  };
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

export function rectBetweenPoints(start: NormalizedPoint, end: NormalizedPoint): NormalizedRect {
  const left = clampUnit(Math.min(start.x, end.x));
  const top = clampUnit(Math.min(start.y, end.y));
  const right = clampUnit(Math.max(start.x, end.x));
  const bottom = clampUnit(Math.max(start.y, end.y));
  return { x: left, y: top, width: right - left, height: bottom - top };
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

export function isCorrectionStateDirty(state: CorrectionState): boolean {
  return (
    state.visualMaskEdits.length > 0 ||
    Object.keys(state.jointOverrides).length > 0 ||
    Object.values(state.armLayering).some((mode) => mode !== "automatic") ||
    Object.keys(state.faceRegions).length > 0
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

  return (
    <canvas
      ref={canvasRef}
      className="dl-correction-canvas"
      width={artwork.width}
      height={artwork.height}
      tabIndex={0}
      role="img"
      aria-label={`${mode === "foreground" ? "Keep" : "Remove"} visual mask brush preview`}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) {
          return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const editId = stateRef.current.nextVisualMaskEditId;
        const next = addVisualMaskEdit(stateRef.current, mode, radius, pointFromEvent(event));
        activeEditId.current = editId;
        stateRef.current = next;
        commit(next);
      }}
      onPointerMove={(event) => {
        if (
          activeEditId.current === null ||
          !event.currentTarget.hasPointerCapture(event.pointerId)
        ) {
          return;
        }
        event.preventDefault();
        const next = appendVisualMaskEditPoint(
          stateRef.current,
          activeEditId.current,
          pointFromEvent(event),
        );
        stateRef.current = next;
        commit(next);
      }}
      onPointerUp={(event) => {
        activeEditId.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onPointerCancel={() => {
        activeEditId.current = null;
      }}
    />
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
  const stateRef = useRef(state);
  stateRef.current = state;
  const positions = new Map(
    joints.map((joint) => [joint.id, state.jointOverrides[joint.id] ?? joint.automaticPosition]),
  );

  const moveJoint = (jointId: string, point: NormalizedPoint): void => {
    const next = setJointOverride(stateRef.current, jointId, point);
    stateRef.current = next;
    commit(next);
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
            moveJoint(activeJoint.current, point);
          }}
          onPointerUp={() => {
            activeJoint.current = null;
          }}
          onPointerCancel={() => {
            activeJoint.current = null;
          }}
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
            const radius = Math.max(8, Math.min(artwork.width, artwork.height) * 0.024);
            return (
              <g key={joint.id}>
                {/* biome-ignore lint/a11y/useSemanticElements: The draggable joint must stay in SVG coordinates. */}
                <circle
                  cx={position.x * artwork.width}
                  cy={position.y * artwork.height}
                  r={radius}
                  tabIndex={0}
                  role="button"
                  aria-label={`Move ${joint.label} joint`}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    activeJoint.current = joint.id;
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
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

function FaceEditor({
  artwork,
  state,
  region,
  setRegion,
  commit,
}: {
  readonly artwork: CanonicalArtwork;
  readonly state: CorrectionState;
  readonly region: FaceRegionName;
  readonly setRegion: (region: FaceRegionName) => void;
  readonly commit: (next: CorrectionState) => void;
}) {
  const dragStart = useRef<NormalizedPoint | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const pointFromEvent = (event: PointerEvent<SVGSVGElement>): NormalizedPoint =>
    normalizedPointInPreview(
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );

  const markCentered = (): void => {
    const width = region === "mouth" ? 0.22 : 0.12;
    const rect = { x: 0.5 - width / 2, y: region === "mouth" ? 0.48 : 0.35, width, height: 0.1 };
    commit(setFaceRegion(stateRef.current, region, rect));
  };

  return (
    <div>
      <fieldset className="dl-face-region-picker">
        <legend className="sr-only">Face region to mark</legend>
        {(Object.keys(FACE_LABELS) as FaceRegionName[]).map((faceRegion) => (
          <button
            type="button"
            key={faceRegion}
            aria-pressed={region === faceRegion}
            onClick={() => setRegion(faceRegion)}
          >
            {FACE_LABELS[faceRegion]}
            {state.faceRegions[faceRegion] !== undefined ? <span>✓</span> : null}
          </button>
        ))}
      </fieldset>
      <div className="dl-correction-preview">
        <ArtworkPreview artwork={artwork} />
        <svg
          className="dl-correction-overlay dl-face-overlay"
          viewBox={`0 0 ${artwork.width} ${artwork.height}`}
          aria-label={`Drag around the existing ${FACE_LABELS[region].toLowerCase()}`}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) {
              return;
            }
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            dragStart.current = pointFromEvent(event);
          }}
          onPointerMove={(event) => {
            if (
              dragStart.current === null ||
              !event.currentTarget.hasPointerCapture(event.pointerId)
            ) {
              return;
            }
            const next = setFaceRegion(
              stateRef.current,
              region,
              rectBetweenPoints(dragStart.current, pointFromEvent(event)),
            );
            stateRef.current = next;
            commit(next);
          }}
          onPointerUp={(event) => {
            dragStart.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => {
            dragStart.current = null;
          }}
        >
          {(Object.entries(state.faceRegions) as Array<[FaceRegionName, NormalizedRect]>).map(
            ([name, rect]) => (
              <rect
                key={name}
                className={name === region ? "is-selected" : undefined}
                x={rect.x * artwork.width}
                y={rect.y * artwork.height}
                width={rect.width * artwork.width}
                height={rect.height * artwork.height}
              />
            ),
          )}
        </svg>
      </div>
      <div className="dl-face-actions">
        <button type="button" onClick={markCentered}>
          Place a keyboard marker
        </button>
        <button
          type="button"
          disabled={state.faceRegions[region] === undefined}
          onClick={() => commit(setFaceRegion(stateRef.current, region, null))}
        >
          Clear {FACE_LABELS[region].toLowerCase()}
        </button>
      </div>
    </div>
  );
}

export function CorrectionPanel({
  artwork,
  automaticJoints = [],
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
    Object.values(value.armLayering).filter((mode) => mode !== "automatic").length;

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
            </div>
            <SkeletonEditor
              artwork={artwork}
              joints={automaticJoints}
              state={value}
              commit={commit}
            />
          </div>
        ) : null}

        {activeTab === "layering" ? (
          <div className="dl-layering-editor">
            <div className="dl-editor-copy">
              <p className="dl-step-number">03 · Layering</p>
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
              <p className="dl-step-number">04 · Face</p>
              <h3>Point to what is already there</h3>
              <p>Drag a box around an existing eye or mouth. This never draws a new feature.</p>
            </div>
            <FaceEditor
              artwork={artwork}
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
