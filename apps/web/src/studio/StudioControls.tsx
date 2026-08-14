import { type CSSProperties, useId } from "react";

import { MESH_DEBUG_BODY_GROUP_STYLES, type MouthExpression } from "../renderer/stageModel";

export type SceneShape = "none" | "star" | "sun";

export interface SceneTransform {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface CharacterTransform extends SceneTransform {
  readonly rotationDegrees: number;
}

export interface SceneSettings {
  readonly backgroundColor: string;
  readonly backdropUrl?: string;
  readonly backdropName?: string;
  readonly backdropTransform: SceneTransform;
  readonly characterTransform: CharacterTransform;
  readonly caption: string;
  readonly shape: SceneShape;
  readonly mouthExpression: MouthExpression;
}

export const DEFAULT_SCENE_SETTINGS: SceneSettings = Object.freeze({
  backgroundColor: "#fffaf0",
  backdropTransform: Object.freeze({ x: 0, y: 0, scale: 1 }),
  characterTransform: Object.freeze({ x: 0, y: 0, scale: 1, rotationDegrees: 0 }),
  caption: "",
  shape: "none",
  mouthExpression: "neutral",
});

export interface StudioMotionOption {
  readonly id: string;
  readonly name: string;
}

export interface MotionControlsProps {
  readonly motions: readonly StudioMotionOption[];
  readonly selectedMotion: string;
  readonly frameIndex: number;
  readonly frameCount: number;
  readonly playing: boolean;
  readonly showSkeletonDebug: boolean;
  readonly showMeshDebug: boolean;
  readonly onMotionChange: (motionId: string) => void;
  readonly onFrameChange: (frameIndex: number) => void;
  readonly onPlayingChange: (playing: boolean) => void;
  readonly onShowSkeletonDebugChange: (visible: boolean) => void;
  readonly onShowMeshDebugChange: (visible: boolean) => void;
}

export interface StudioControlsProps {
  readonly scene: SceneSettings;
  readonly onSceneChange: (scene: SceneSettings) => void;
  readonly onBackdropFile: (file: File) => void;
  readonly mouthAvailable?: boolean;
}

const TOUCH_TARGET_STYLE = { minHeight: 44, minWidth: 44 } satisfies CSSProperties;
const TOUCH_LABEL_STYLE = {
  alignItems: "center",
  display: "inline-flex",
  gap: 8,
  minHeight: 44,
} satisfies CSSProperties;
const RANGE_STYLE = { minHeight: 44, width: "100%" } satisfies CSSProperties;

const BACKGROUND_PRESETS = [
  { name: "Paper", color: "#fffaf0" },
  { name: "Sky", color: "#bde7f7" },
  { name: "Sunshine", color: "#ffe373" },
  { name: "Mint", color: "#ccebdc" },
  { name: "Lavender", color: "#ddd2f2" },
] as const;

const SHAPES = [
  { id: "none", name: "None" },
  { id: "sun", name: "Sun" },
  { id: "star", name: "Star" },
] as const satisfies readonly { readonly id: SceneShape; readonly name: string }[];

const MOUTH_EXPRESSIONS = [
  { id: "neutral", name: "Neutral" },
  { id: "happy", name: "Happy" },
  { id: "frown", name: "Frown" },
] as const satisfies readonly { readonly id: MouthExpression; readonly name: string }[];

interface MouthExpressionControlsProps {
  readonly expression: MouthExpression;
  readonly disabled?: boolean;
  readonly onExpressionChange: (expression: MouthExpression) => void;
}

export function MouthExpressionControls({
  expression,
  disabled = false,
  onExpressionChange,
}: MouthExpressionControlsProps) {
  return (
    <fieldset className="mouth-expression-controls">
      <legend>Mouth expression</legend>
      {MOUTH_EXPRESSIONS.map((option) => (
        <button
          key={option.id}
          type="button"
          data-mouth-expression={option.id}
          aria-pressed={expression === option.id}
          disabled={disabled}
          style={TOUCH_TARGET_STYLE}
          onClick={() => onExpressionChange(option.id)}
        >
          {option.name}
        </button>
      ))}
      {disabled ? (
        <small>Detect or paint a mouth in Fix character to use expressions.</small>
      ) : null}
    </fieldset>
  );
}

interface RangeControlProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit?: string;
  readonly onChange: (value: number) => void;
}

function RangeControl({ label, value, min, max, step, unit = "", onChange }: RangeControlProps) {
  const id = useId();
  return (
    <label htmlFor={id}>
      <span>{label}</span> <output htmlFor={id}>{`${value}${unit}`}</output>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={`${value}${unit}`}
        style={RANGE_STYLE}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

export function MotionControls({
  motions,
  selectedMotion,
  frameIndex,
  frameCount,
  playing,
  showSkeletonDebug,
  showMeshDebug,
  onMotionChange,
  onFrameChange,
  onPlayingChange,
  onShowSkeletonDebugChange,
  onShowMeshDebugChange,
}: MotionControlsProps) {
  const scrubberId = useId();
  const frameNumber = frameIndex + 1;
  const frameText = `Frame ${frameNumber} of ${frameCount}`;
  return (
    <aside className="motion-controls studio-controls studio-card" aria-label="Motion controls">
      <fieldset>
        <legend>{`Motions (${motions.length})`}</legend>
        {motions.map((motion) => (
          <button
            key={motion.id}
            type="button"
            data-motion-id={motion.id}
            aria-pressed={motion.id === selectedMotion}
            style={TOUCH_TARGET_STYLE}
            onClick={() => onMotionChange(motion.id)}
          >
            {motion.name}
          </button>
        ))}
        <label
          htmlFor={scrubberId}
          style={{
            display: "grid",
            width: "100%",
            gridTemplateColumns: "1fr auto",
            alignItems: "center",
            gap: "4px 10px",
            color: "var(--muted)",
            fontSize: 13,
            fontWeight: 700,
          }}
        >
          <span>Animation frame</span>
          <output data-testid="animation-frame-number" htmlFor={scrubberId}>
            {frameText}
          </output>
          <input
            id={scrubberId}
            data-animation-scrubber="true"
            type="range"
            min={1}
            max={frameCount}
            step={1}
            value={frameNumber}
            aria-label="Animation frame"
            aria-valuetext={frameText}
            style={{ ...RANGE_STYLE, gridColumn: "1 / -1" }}
            onChange={(event) => onFrameChange(Number(event.currentTarget.value) - 1)}
          />
        </label>
        <button
          type="button"
          data-playback-control="true"
          aria-pressed={playing}
          aria-label={playing ? "Pause animation" : "Play animation"}
          style={TOUCH_TARGET_STYLE}
          onClick={() => onPlayingChange(!playing)}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          data-skeleton-debug-control="true"
          aria-pressed={showSkeletonDebug}
          aria-label={showSkeletonDebug ? "Hide skeleton overlay" : "Show skeleton overlay"}
          style={TOUCH_TARGET_STYLE}
          onClick={() => onShowSkeletonDebugChange(!showSkeletonDebug)}
        >
          Skeleton debug
        </button>
        <button
          type="button"
          data-mesh-debug-control="true"
          aria-pressed={showMeshDebug}
          aria-label={showMeshDebug ? "Hide mesh overlay" : "Show mesh overlay"}
          style={TOUCH_TARGET_STYLE}
          onClick={() => onShowMeshDebugChange(!showMeshDebug)}
        >
          Mesh debug
        </button>
        {showMeshDebug ? (
          <div data-mesh-debug-legend="true" style={{ marginTop: 8 }}>
            <strong>Mesh ownership</strong>
            <ul
              aria-label="Mesh ownership colors"
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "6px 12px",
                listStyle: "none",
                margin: "6px 0 0",
                padding: 0,
              }}
            >
              {MESH_DEBUG_BODY_GROUP_STYLES.map(({ bodyGroup, label, cssColor }) => (
                <li
                  key={bodyGroup}
                  style={{ alignItems: "center", display: "inline-flex", gap: 5 }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      backgroundColor: cssColor,
                      border: "1px solid rgba(255, 255, 255, 0.72)",
                      borderRadius: 999,
                      height: 10,
                      width: 10,
                    }}
                  />
                  {label}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </fieldset>
    </aside>
  );
}

export function StudioControls({
  scene,
  onSceneChange,
  onBackdropFile,
  mouthAvailable = true,
}: StudioControlsProps) {
  const customColorId = useId();
  const backdropFileId = useId();
  const captionId = useId();

  const updateBackdropTransform = (next: Partial<SceneTransform>): void => {
    onSceneChange({
      ...scene,
      backdropTransform: { ...scene.backdropTransform, ...next },
    });
  };
  const updateCharacterTransform = (next: Partial<CharacterTransform>): void => {
    onSceneChange({
      ...scene,
      characterTransform: { ...scene.characterTransform, ...next },
    });
  };

  return (
    <aside className="studio-controls studio-card" aria-label="Scene controls">
      <fieldset>
        <legend>Background color</legend>
        {BACKGROUND_PRESETS.map((preset) => (
          <button
            key={preset.color}
            type="button"
            data-background-color={preset.color}
            aria-pressed={scene.backgroundColor.toLowerCase() === preset.color}
            aria-label={`Use ${preset.name} background`}
            style={{ ...TOUCH_TARGET_STYLE, backgroundColor: preset.color }}
            onClick={() => onSceneChange({ ...scene, backgroundColor: preset.color })}
          >
            {preset.name}
          </button>
        ))}
        <label htmlFor={customColorId} style={TOUCH_LABEL_STYLE}>
          Custom color
          <input
            id={customColorId}
            type="color"
            value={scene.backgroundColor}
            aria-label="Custom background color"
            style={TOUCH_TARGET_STYLE}
            onChange={(event) =>
              onSceneChange({ ...scene, backgroundColor: event.currentTarget.value })
            }
          />
        </label>
      </fieldset>

      <fieldset>
        <legend>Local image backdrop</legend>
        <label htmlFor={backdropFileId} style={TOUCH_LABEL_STYLE}>
          Choose an image
          <input
            id={backdropFileId}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-describedby={`${backdropFileId}-privacy`}
            style={TOUCH_TARGET_STYLE}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file !== undefined) {
                onBackdropFile(file);
                event.currentTarget.value = "";
              }
            }}
          />
        </label>
        <small id={`${backdropFileId}-privacy`}>The selected image stays in this browser.</small>
        {scene.backdropName !== undefined ? <p>{scene.backdropName}</p> : null}
        <button
          type="button"
          disabled={scene.backdropUrl === undefined && scene.backdropName === undefined}
          style={TOUCH_TARGET_STYLE}
          onClick={() =>
            onSceneChange({
              backgroundColor: scene.backgroundColor,
              backdropTransform: scene.backdropTransform,
              characterTransform: scene.characterTransform,
              caption: scene.caption,
              shape: scene.shape,
              mouthExpression: scene.mouthExpression,
            })
          }
        >
          Remove backdrop
        </button>
        <RangeControl
          label="Backdrop horizontal position"
          value={scene.backdropTransform.x}
          min={-360}
          max={360}
          step={1}
          unit="px"
          onChange={(x) => updateBackdropTransform({ x })}
        />
        <RangeControl
          label="Backdrop vertical position"
          value={scene.backdropTransform.y}
          min={-360}
          max={360}
          step={1}
          unit="px"
          onChange={(y) => updateBackdropTransform({ y })}
        />
        <RangeControl
          label="Backdrop scale"
          value={scene.backdropTransform.scale}
          min={0.25}
          max={3}
          step={0.05}
          onChange={(scale) => updateBackdropTransform({ scale })}
        />
      </fieldset>

      <fieldset>
        <legend>Character placement</legend>
        <RangeControl
          label="Character horizontal position"
          value={scene.characterTransform.x}
          min={-360}
          max={360}
          step={1}
          unit="px"
          onChange={(x) => updateCharacterTransform({ x })}
        />
        <RangeControl
          label="Character vertical position"
          value={scene.characterTransform.y}
          min={-360}
          max={360}
          step={1}
          unit="px"
          onChange={(y) => updateCharacterTransform({ y })}
        />
        <RangeControl
          label="Character scale"
          value={scene.characterTransform.scale}
          min={0.25}
          max={3}
          step={0.05}
          onChange={(scale) => updateCharacterTransform({ scale })}
        />
        <RangeControl
          label="Character rotation"
          value={scene.characterTransform.rotationDegrees}
          min={-180}
          max={180}
          step={1}
          unit="°"
          onChange={(rotationDegrees) => updateCharacterTransform({ rotationDegrees })}
        />
      </fieldset>

      <MouthExpressionControls
        expression={scene.mouthExpression}
        disabled={!mouthAvailable}
        onExpressionChange={(mouthExpression) => onSceneChange({ ...scene, mouthExpression })}
      />

      <label htmlFor={captionId}>
        Caption
        <input
          id={captionId}
          type="text"
          value={scene.caption}
          maxLength={120}
          style={TOUCH_TARGET_STYLE}
          onChange={(event) => onSceneChange({ ...scene, caption: event.currentTarget.value })}
        />
      </label>

      <fieldset>
        <legend>Scene shape</legend>
        {SHAPES.map((shape) => (
          <button
            key={shape.id}
            type="button"
            data-scene-shape={shape.id}
            aria-pressed={scene.shape === shape.id}
            style={TOUCH_TARGET_STYLE}
            onClick={() => onSceneChange({ ...scene, shape: shape.id })}
          >
            {shape.name}
          </button>
        ))}
      </fieldset>
    </aside>
  );
}
