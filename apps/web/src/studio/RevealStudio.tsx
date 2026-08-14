import type { JointMotionClip, RigArtifact } from "@doodle-life/rig-format";
import { useEffect, useMemo, useRef, useState } from "react";

import { type CanonicalArtwork, type LocalArtworkAnalysis, writePixelsToCanvas } from "../artwork";
import { CorrectionPanel, type CorrectionState, isCorrectionStateDirty } from "../components";
import { sampleAmplitudeEnvelope, setVoicePlayback, type VoiceSessionState } from "../local/voice";
import { PuppetStage } from "../renderer/PuppetStage";
import { createSourceOnlyCanvas } from "../renderer/sourceCanvas";
import type { StageDiagnostics } from "../renderer/stageModel";
import { correctionJointsFromRig } from "./projectState";
import { MotionControls, type SceneSettings, StudioControls } from "./StudioControls";
import { VoiceControls, type VoiceExpression } from "./VoiceControls";

export interface SavedProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: number;
}

export interface RevealStudioProps {
  readonly projectName: string;
  readonly artwork: CanonicalArtwork;
  readonly analysis: LocalArtworkAnalysis;
  readonly rig: RigArtifact;
  readonly motions: readonly JointMotionClip[];
  readonly selectedMotion: string;
  readonly playing: boolean;
  readonly scene: SceneSettings;
  readonly corrections: CorrectionState;
  readonly voice: VoiceSessionState;
  readonly showCorrections: boolean;
  readonly confirmationRequired: boolean;
  readonly savedProjects: readonly SavedProjectSummary[];
  readonly deterministicTimeMs?: number;
  readonly notice?: string;
  readonly onSelectedMotionChange: (motionId: string) => void;
  readonly onPlayingChange: (playing: boolean) => void;
  readonly onSceneChange: (scene: SceneSettings) => void;
  readonly onBackdropFile: (file: File) => void;
  readonly onCorrectionsChange: (corrections: CorrectionState) => void;
  readonly onVoiceChange: (voice: VoiceSessionState) => void;
  readonly onDeleteVoiceRequest: () => void;
  readonly onToggleCorrections: () => void;
  readonly onConfirmationComplete: () => void;
  readonly onSave: () => void;
  readonly onExportRequest: () => void;
  readonly onOpenProject: (projectId: string) => void;
  readonly onDeleteProjectRequest: (projectId: string) => void;
  readonly onStartOver: () => void;
  readonly onCanvasReady: (canvas: HTMLCanvasElement | null) => void;
  readonly onDiagnostics: (diagnostics: StageDiagnostics) => void;
}

const VOICE_PREVIEW_STAGE_SIZE = 720;
const REPORTING_FRAME_RATE = 60;

function reportingFrameCount(clip: JointMotionClip): number {
  const sampledFrames = Math.max(1, Math.round((clip.durationMs * REPORTING_FRAME_RATE) / 1_000));
  return clip.loop ? sampledFrames : sampledFrames + 1;
}

function reportingFrameIndex(clip: JointMotionClip, timeMs: number): number {
  const frameCount = reportingFrameCount(clip);
  const sourceTimeMs = clip.loop
    ? ((timeMs % clip.durationMs) + clip.durationMs) % clip.durationMs
    : Math.min(clip.durationMs, Math.max(0, timeMs));
  const progress = sourceTimeMs / clip.durationMs;
  return Math.min(frameCount - 1, Math.floor(progress * (clip.loop ? frameCount : frameCount - 1)));
}

function reportingFrameTimeMs(clip: JointMotionClip, frameIndex: number): number {
  const frameCount = reportingFrameCount(clip);
  const divisor = clip.loop ? frameCount : Math.max(1, frameCount - 1);
  return (Math.min(frameCount - 1, Math.max(0, frameIndex)) / divisor) * clip.durationMs;
}

export function voicePreviewTransform(
  rig: RigArtifact,
  sceneTransform: SceneSettings["characterTransform"],
): SceneSettings["characterTransform"] {
  const headIndex = rig.skeleton.jointNames.indexOf("head");
  const sourceWidth = rig.artifacts.originalTexture.width;
  const sourceHeight = rig.artifacts.originalTexture.height;
  const headX = rig.skeleton.restPositions[headIndex * 2] ?? sourceWidth / 2;
  const headY = rig.skeleton.restPositions[headIndex * 2 + 1] ?? sourceHeight * 0.25;
  const baseScale = Math.min(
    (VOICE_PREVIEW_STAGE_SIZE * 0.68) / sourceWidth,
    (VOICE_PREVIEW_STAGE_SIZE * 0.68) / sourceHeight,
  );
  const scale = Math.min(3.8, Math.max(2.8, sceneTransform.scale * 3.4));

  return {
    x: -(headX - sourceWidth / 2) * baseScale * scale,
    y: -(headY - sourceHeight / 2) * baseScale * scale,
    scale,
    rotationDegrees: 0,
  };
}

export function RevealStudio(props: RevealStudioProps) {
  const [showSkeletonDebug, setShowSkeletonDebug] = useState(false);
  const [showMeshDebug, setShowMeshDebug] = useState(false);
  const [showVoiceWorkspace, setShowVoiceWorkspace] = useState(false);
  const [voiceExpression, setVoiceExpression] = useState<VoiceExpression>("rest");
  const [voicePlaybackTimeMs, setVoicePlaybackTimeMs] = useState(0);
  const [voicePlaybackError, setVoicePlaybackError] = useState<string | null>(null);
  const mainVoiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const correctionPanelRef = useRef<HTMLDivElement | null>(null);
  const voiceRef = useRef(props.voice);
  const onVoiceChangeRef = useRef(props.onVoiceChange);
  voiceRef.current = props.voice;
  onVoiceChangeRef.current = props.onVoiceChange;
  const sourceCanvas = useMemo(
    () => createSourceOnlyCanvas(props.artwork, props.analysis.visualMask),
    [props.analysis.visualMask, props.artwork],
  );
  const clip =
    props.motions.find((motion) => motion.id === props.selectedMotion) ?? props.motions[0];
  if (clip === undefined) {
    throw new Error("The reveal studio requires at least one motion clip.");
  }
  const [currentFrameIndex, setCurrentFrameIndex] = useState(() =>
    reportingFrameIndex(clip, props.deterministicTimeMs ?? 0),
  );
  const [seekTimeMs, setSeekTimeMs] = useState<number>();
  const frameCount = reportingFrameCount(clip);
  const displayedFrameIndex = Math.min(frameCount - 1, currentFrameIndex);
  const recordingBlob = props.voice.status === "ready" ? props.voice.recording.blob : null;

  useEffect(() => {
    setCurrentFrameIndex(reportingFrameIndex(clip, props.deterministicTimeMs ?? 0));
    setSeekTimeMs(undefined);
  }, [clip, props.deterministicTimeMs]);

  useEffect(() => {
    if (recordingBlob === null) {
      mainVoiceAudioRef.current = null;
      return;
    }

    const sourceUrl = URL.createObjectURL(recordingBlob);
    const audio = new Audio(sourceUrl);
    audio.onended = () => {
      setVoicePlaybackTimeMs(0);
      const current = voiceRef.current;
      if (current.status === "ready") {
        onVoiceChangeRef.current(setVoicePlayback(current, "stopped"));
      }
    };
    mainVoiceAudioRef.current = audio;

    return () => {
      audio.onended = null;
      audio.pause();
      if (mainVoiceAudioRef.current === audio) {
        mainVoiceAudioRef.current = null;
      }
      URL.revokeObjectURL(sourceUrl);
    };
  }, [recordingBlob]);

  useEffect(() => {
    if (
      showVoiceWorkspace ||
      props.voice.status !== "ready" ||
      props.voice.playback !== "playing"
    ) {
      return;
    }
    let frameId = 0;
    const updatePlaybackTime = (): void => {
      const audio = mainVoiceAudioRef.current;
      if (audio !== null) {
        setVoicePlaybackTimeMs(audio.currentTime * 1_000);
      }
      frameId = requestAnimationFrame(updatePlaybackTime);
    };
    frameId = requestAnimationFrame(updatePlaybackTime);
    return () => cancelAnimationFrame(frameId);
  }, [props.voice, showVoiceWorkspace]);

  useEffect(() => {
    if (showVoiceWorkspace) {
      window.scrollTo({ top: 0, left: 0 });
    }
  }, [showVoiceWorkspace]);

  useEffect(() => {
    if (!props.showCorrections) {
      return;
    }
    const frameId = requestAnimationFrame(() => {
      const panel = correctionPanelRef.current;
      if (panel === null) {
        return;
      }
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      panel.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      panel.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frameId);
  }, [props.showCorrections]);

  const toggleMainVoicePlayback = async (): Promise<void> => {
    const current = voiceRef.current;
    const audio = mainVoiceAudioRef.current;
    if (current.status !== "ready" || audio === null) {
      return;
    }

    setVoicePlaybackError(null);
    if (current.playback === "playing") {
      audio.pause();
      props.onVoiceChange(setVoicePlayback(current, "paused"));
      return;
    }

    if (current.playback === "stopped") {
      audio.currentTime = 0;
    }
    try {
      await audio.play();
      props.onVoiceChange(setVoicePlayback(current, "playing"));
    } catch (error) {
      setVoicePlaybackError(error instanceof Error ? error.message : "Voice playback failed");
    }
  };

  const openVoiceWorkspace = (): void => {
    const current = voiceRef.current;
    mainVoiceAudioRef.current?.pause();
    setVoicePlaybackTimeMs(0);
    if (current.status === "ready" && current.playback !== "stopped") {
      props.onVoiceChange(setVoicePlayback(current, "stopped"));
    }
    setVoicePlaybackError(null);
    setShowVoiceWorkspace(true);
  };

  if (props.confirmationRequired) {
    return (
      <CharacterConfirmation
        artwork={props.artwork}
        analysis={props.analysis}
        rig={props.rig}
        corrections={props.corrections}
        onCorrectionsChange={props.onCorrectionsChange}
        onComplete={props.onConfirmationComplete}
        onStartOver={props.onStartOver}
      />
    );
  }
  const voiceLevel =
    props.voice.status === "ready" && props.voice.playback === "playing"
      ? sampleAmplitudeEnvelope(props.voice.recording.envelope, voicePlaybackTimeMs)
      : 0;
  const mouthAvailable =
    props.rig.faceControlRegions?.some((region) => region.name === "mouth") ?? false;
  const focusedVoiceTransform = voicePreviewTransform(props.rig, props.scene.characterTransform);
  const changeMotion = (motionId: string): void => {
    setCurrentFrameIndex(0);
    setSeekTimeMs(undefined);
    props.onSelectedMotionChange(motionId);
  };
  const changeFrame = (frameIndex: number): void => {
    const nextFrameIndex = Math.min(frameCount - 1, Math.max(0, frameIndex));
    setCurrentFrameIndex(nextFrameIndex);
    setSeekTimeMs(reportingFrameTimeMs(clip, nextFrameIndex));
    props.onPlayingChange(false);
  };
  const changePlaying = (playing: boolean): void => {
    if (playing) {
      setSeekTimeMs(undefined);
    }
    props.onPlayingChange(playing);
  };
  const updateDisplayedFrame = (timeMs: number): void => {
    const nextFrameIndex = reportingFrameIndex(clip, timeMs);
    setCurrentFrameIndex((current) => (current === nextFrameIndex ? current : nextFrameIndex));
  };

  if (showVoiceWorkspace) {
    return (
      <section className="voice-workspace" aria-label="Make them talk">
        <div className="voice-workspace__preview">
          <div className="voice-workspace__artwork">
            <PuppetStage
              rig={props.rig}
              clip={clip}
              sourceCanvas={sourceCanvas}
              playing={voiceExpression === "happy" && props.playing}
              deterministicTimeMs={props.deterministicTimeMs}
              backgroundColor={props.scene.backgroundColor}
              backdropTransform={props.scene.backdropTransform}
              caption=""
              shape="none"
              transform={focusedVoiceTransform}
              layerOverrides={props.corrections.armLayering}
              voiceLevel={voiceLevel}
              mouthExpression={props.scene.mouthExpression}
              onCanvasReady={props.onCanvasReady}
              onDiagnostics={props.onDiagnostics}
            />
          </div>
          <p className="voice-workspace__original-note">
            <span aria-hidden="true">✦</span> Original artwork close-up · no new pixels
          </p>
        </div>

        <aside className="voice-workspace__panel">
          <VoiceControls
            value={props.voice}
            onChange={props.onVoiceChange}
            onDeleteRequest={props.onDeleteVoiceRequest}
            onContinue={() => setShowVoiceWorkspace(false)}
            onExpressionChange={setVoiceExpression}
            mouthExpression={props.scene.mouthExpression}
            mouthAvailable={mouthAvailable}
            onMouthExpressionChange={(mouthExpression) =>
              props.onSceneChange({ ...props.scene, mouthExpression })
            }
            onPlaybackTimeChange={setVoicePlaybackTimeMs}
            notice={props.notice?.toLowerCase().includes("voice") ? props.notice : undefined}
          />
        </aside>
      </section>
    );
  }

  return (
    <section className="reveal-studio" aria-labelledby="reveal-title">
      <header className="reveal-heading">
        <div>
          <p className="eyebrow">Automatic reveal</p>
          <h1 id="reveal-title">
            Meet <em>{props.projectName}</em>
          </h1>
          <p>The exact marks you supplied are moving through geometry. No pixels were redrawn.</p>
        </div>
        <div className="reveal-heading__actions">
          <button className="secondary-action" type="button" onClick={props.onStartOver}>
            ← Start over
          </button>
          <button
            className="secondary-action"
            type="button"
            aria-expanded={props.showCorrections}
            aria-controls="fix-character-area"
            onClick={props.onToggleCorrections}
          >
            {props.showCorrections ? "Close fixes" : "Fix character"}
          </button>
        </div>
      </header>

      <div className="reveal-layout">
        <div className="stage-column">
          <PuppetStage
            rig={props.rig}
            clip={clip}
            sourceCanvas={sourceCanvas}
            playing={props.playing}
            deterministicTimeMs={props.deterministicTimeMs}
            seekTimeMs={seekTimeMs}
            backgroundColor={props.scene.backgroundColor}
            backdropUrl={props.scene.backdropUrl}
            backdropTransform={props.scene.backdropTransform}
            caption={props.scene.caption}
            shape={props.scene.shape}
            transform={props.scene.characterTransform}
            layerOverrides={props.corrections.armLayering}
            voiceLevel={voiceLevel}
            mouthExpression={props.scene.mouthExpression}
            showSkeletonDebug={showSkeletonDebug}
            showMeshDebug={showMeshDebug}
            showRendererBadge={false}
            onCanvasReady={props.onCanvasReady}
            onDiagnostics={props.onDiagnostics}
            onPlaybackTimeChange={updateDisplayedFrame}
          />

          <MotionControls
            motions={props.motions}
            selectedMotion={props.selectedMotion}
            frameIndex={displayedFrameIndex}
            frameCount={frameCount}
            playing={props.playing}
            showSkeletonDebug={showSkeletonDebug}
            showMeshDebug={showMeshDebug}
            onMotionChange={changeMotion}
            onFrameChange={changeFrame}
            onPlayingChange={changePlaying}
            onShowSkeletonDebugChange={setShowSkeletonDebug}
            onShowMeshDebugChange={setShowMeshDebug}
          />

          <div
            className={`voice-launcher studio-card${
              props.voice.status === "ready" ? " voice-launcher--ready" : ""
            }`}
          >
            <div className="voice-launcher__copy">
              <span className="voice-launcher__icon" aria-hidden="true">
                ●
              </span>
              <div>
                <p className="eyebrow">Real voice</p>
                <h2>Make them talk</h2>
                <p>
                  {props.voice.status === "ready"
                    ? `${Math.max(1, Math.round(props.voice.recording.durationMs / 1000))} second take ready in this project.`
                    : "Record a sound and preview it on your character’s original face."}
                </p>
              </div>
            </div>
            {props.voice.status === "ready" ? (
              <div className="voice-launcher__actions">
                <button type="button" onClick={toggleMainVoicePlayback}>
                  {props.voice.playback === "playing" ? "Pause voice" : "Play voice"}
                </button>
                <button type="button" onClick={openVoiceWorkspace}>
                  Edit voice take
                </button>
              </div>
            ) : (
              <button type="button" onClick={openVoiceWorkspace}>
                Open voice step
              </button>
            )}
            {voicePlaybackError === null ? null : (
              <p className="voice-launcher__error" role="alert">
                {voicePlaybackError}
              </p>
            )}
          </div>

          <div className="project-actions studio-card">
            <div>
              <p className="eyebrow">Keep the magic</p>
              <h2>Save or take it with you</h2>
              <p>Saving uses this browser. Export downloads a local project file directly.</p>
            </div>
            <div className="project-actions__buttons">
              <button type="button" onClick={props.onSave}>
                Save in this browser
              </button>
              <button type="button" onClick={props.onExportRequest}>
                Export project
              </button>
            </div>
            {props.notice === undefined ? null : (
              <p className="studio-notice" role="status">
                {props.notice}
              </p>
            )}
          </div>
        </div>

        <div className="controls-column">
          <StudioControls
            scene={props.scene}
            mouthAvailable={mouthAvailable}
            onSceneChange={props.onSceneChange}
            onBackdropFile={props.onBackdropFile}
          />
        </div>
      </div>

      {props.showCorrections ? (
        <div
          ref={correctionPanelRef}
          id="fix-character-area"
          className="fix-character-anchor"
          tabIndex={-1}
        >
          <CorrectionPanel
            artwork={props.artwork}
            automaticJoints={correctionJointsFromRig(props.rig, props.artwork)}
            automaticFaceRegions={props.rig.faceControlRegions}
            mesh={props.rig.mesh}
            value={props.corrections}
            onChange={props.onCorrectionsChange}
          />
        </div>
      ) : null}

      {props.savedProjects.length === 0 ? null : (
        <section className="saved-projects studio-card" aria-labelledby="saved-projects-title">
          <div>
            <p className="eyebrow">This browser</p>
            <h2 id="saved-projects-title">Saved projects</h2>
          </div>
          <ul>
            {props.savedProjects.map((project) => (
              <li key={project.id}>
                <span>
                  <strong>{project.name}</strong>
                  <small>{new Date(project.updatedAt).toLocaleString()}</small>
                </span>
                <button type="button" onClick={() => props.onOpenProject(project.id)}>
                  Open
                </button>
                <button type="button" onClick={() => props.onDeleteProjectRequest(project.id)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="accepted-result-note">
        {isCorrectionStateDirty(props.corrections)
          ? "Showing your accepted corrections. The automatic result remains resettable."
          : "Automatic result accepted with no corrections."}
      </p>
    </section>
  );
}

type ConfirmationStep = "frame" | "outline" | "joints";

const CONFIRMATION_STEPS: ReadonlyArray<{
  readonly id: ConfirmationStep;
  readonly label: string;
  readonly title: string;
  readonly description: string;
}> = [
  {
    id: "frame",
    label: "Frame",
    title: "Frame the whole character",
    description: "Make sure the dotted frame holds the head, hands, body, and both feet.",
  },
  {
    id: "outline",
    label: "Outline",
    title: "Check what belongs to the character",
    description:
      "The automatic cutout is ready. Paint only if a mark was missed or paper slipped in.",
  },
  {
    id: "joints",
    label: "Joints",
    title: "Check where the character bends",
    description: "Drag a dot only when it misses a shoulder, elbow, hip, knee, or heel.",
  },
];

interface CharacterConfirmationProps {
  readonly artwork: CanonicalArtwork;
  readonly analysis: LocalArtworkAnalysis;
  readonly rig: RigArtifact;
  readonly corrections: CorrectionState;
  readonly onCorrectionsChange: (corrections: CorrectionState) => void;
  readonly onComplete: () => void;
  readonly onStartOver: () => void;
}

function CharacterConfirmation(props: CharacterConfirmationProps) {
  const [step, setStep] = useState<ConfirmationStep>("frame");
  const stepIndex = CONFIRMATION_STEPS.findIndex((candidate) => candidate.id === step);
  const currentStep = CONFIRMATION_STEPS[stepIndex];
  if (currentStep === undefined) {
    throw new Error("Character confirmation requires a known step.");
  }

  const goBack = (): void => {
    const previous = CONFIRMATION_STEPS[stepIndex - 1];
    if (previous !== undefined) {
      setStep(previous.id);
    }
  };
  const goForward = (): void => {
    const next = CONFIRMATION_STEPS[stepIndex + 1];
    if (next === undefined) {
      props.onComplete();
    } else {
      setStep(next.id);
    }
  };

  return (
    <section className="character-confirmation" aria-labelledby="confirmation-title">
      <header className="confirmation-heading">
        <div>
          <p className="eyebrow">Three quick checks</p>
          <h1 id="confirmation-title">Confirm your character</h1>
          <p>
            The computer made its best guess. Check it, fix only what is off, then bring it to life.
          </p>
        </div>
        <button className="secondary-action" type="button" onClick={props.onStartOver}>
          Start over
        </button>
      </header>

      <div className="confirmation-layout">
        <div className="confirmation-workspace">
          {step === "frame" ? (
            <DetectedFramePreview artwork={props.artwork} analysis={props.analysis} />
          ) : (
            <CorrectionPanel
              key={step}
              className="confirmation-editor"
              artwork={props.artwork}
              automaticJoints={correctionJointsFromRig(props.rig, props.artwork)}
              automaticFaceRegions={props.rig.faceControlRegions}
              mesh={props.rig.mesh}
              value={props.corrections}
              onChange={props.onCorrectionsChange}
              initialTab={step === "outline" ? "cutout" : "skeleton"}
            />
          )}
        </div>

        <aside className="confirmation-sidebar" aria-label={`${currentStep.label} instructions`}>
          <ol className="confirmation-steps" aria-label="Character confirmation steps">
            {CONFIRMATION_STEPS.map((candidate, index) => {
              const status =
                index < stepIndex ? "complete" : index === stepIndex ? "current" : "next";
              return (
                <li key={candidate.id} data-status={status}>
                  <button
                    type="button"
                    aria-label={candidate.label}
                    aria-current={status === "current" ? "step" : undefined}
                    disabled={index > stepIndex}
                    onClick={() => setStep(candidate.id)}
                  >
                    <span aria-hidden="true">{status === "complete" ? "✓" : index + 1}</span>
                    {candidate.label}
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="confirmation-instructions">
            <span className={`confirmation-step-icon is-${step}`} aria-hidden="true" />
            <p className="confirmation-step-count">Step {stepIndex + 1} of 3</p>
            <h2>{currentStep.title}</h2>
            <p>{currentStep.description}</p>
            {step === "frame" ? (
              <p className="confirmation-tip">
                If any part is outside the frame, start over and include the full character.
              </p>
            ) : null}
          </div>

          <div className="confirmation-actions">
            <button
              className="secondary-action"
              type="button"
              disabled={stepIndex === 0}
              onClick={goBack}
            >
              {step === "joints" ? "Back to outline" : "Back to frame"}
            </button>
            <button className="primary-action" type="button" onClick={goForward}>
              {step === "frame"
                ? "Continue to outline"
                : step === "outline"
                  ? "Continue to joints"
                  : "Bring my character to life"}
            </button>
          </div>
        </aside>
      </div>
    </section>
  );
}

function DetectedFramePreview({
  artwork,
  analysis,
}: {
  readonly artwork: CanonicalArtwork;
  readonly analysis: LocalArtworkAnalysis;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvasRef.current !== null) {
      writePixelsToCanvas(canvasRef.current, artwork);
    }
  }, [artwork]);

  const bounds = analysis.bounds ?? { x: 0, y: 0, width: artwork.width, height: artwork.height };
  return (
    <div className="confirmation-frame-preview">
      <div className="confirmation-artwork-sheet">
        <canvas
          ref={canvasRef}
          width={artwork.width}
          height={artwork.height}
          role="img"
          aria-label="Detected character frame"
        />
        <span
          className="confirmation-detected-frame"
          style={{
            left: `${(bounds.x / artwork.width) * 100}%`,
            top: `${(bounds.y / artwork.height) * 100}%`,
            width: `${(bounds.width / artwork.width) * 100}%`,
            height: `${(bounds.height / artwork.height) * 100}%`,
          }}
          aria-hidden="true"
        />
      </div>
      <p>
        <span aria-hidden="true">✦</span> We found one complete character inside the dotted frame.
      </p>
    </div>
  );
}
