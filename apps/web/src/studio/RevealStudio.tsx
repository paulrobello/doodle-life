import type { MotionClip, RigArtifact } from "@doodle-life/rig-format";
import { useMemo, useState } from "react";

import type { CanonicalArtwork, LocalArtworkAnalysis } from "../artwork";
import { CorrectionPanel, type CorrectionState, isCorrectionStateDirty } from "../components";
import type { VoiceSessionState } from "../local/voice";
import { PuppetStage } from "../renderer/PuppetStage";
import { createSourceOnlyCanvas } from "../renderer/sourceCanvas";
import type { StageDiagnostics } from "../renderer/stageModel";
import { correctionJointsFromRig } from "./projectState";
import { MotionControls, type SceneSettings, StudioControls } from "./StudioControls";
import { VoiceControls } from "./VoiceControls";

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
  readonly motions: readonly MotionClip[];
  readonly selectedMotion: string;
  readonly playing: boolean;
  readonly scene: SceneSettings;
  readonly corrections: CorrectionState;
  readonly voice: VoiceSessionState;
  readonly showCorrections: boolean;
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
  readonly onSave: () => void;
  readonly onExportRequest: () => void;
  readonly onOpenProject: (projectId: string) => void;
  readonly onDeleteProjectRequest: (projectId: string) => void;
  readonly onStartOver: () => void;
  readonly onCanvasReady: (canvas: HTMLCanvasElement | null) => void;
  readonly onDiagnostics: (diagnostics: StageDiagnostics) => void;
}

export function RevealStudio(props: RevealStudioProps) {
  const [showSkeletonDebug, setShowSkeletonDebug] = useState(false);
  const sourceCanvas = useMemo(
    () => createSourceOnlyCanvas(props.artwork, props.analysis.visualMask),
    [props.analysis.visualMask, props.artwork],
  );
  const clip =
    props.motions.find((motion) => motion.id === props.selectedMotion) ?? props.motions[0];
  if (clip === undefined) {
    throw new Error("The reveal studio requires at least one motion clip.");
  }
  const voiceLevel =
    props.voice.status === "ready" && props.voice.playback === "playing"
      ? props.voice.recording.envelope.peak
      : 0;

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
            backgroundColor={props.scene.backgroundColor}
            backdropUrl={props.scene.backdropUrl}
            backdropTransform={props.scene.backdropTransform}
            caption={props.scene.caption}
            shape={props.scene.shape}
            transform={props.scene.characterTransform}
            layerOverrides={props.corrections.armLayering}
            voiceLevel={voiceLevel}
            showSkeletonDebug={showSkeletonDebug}
            onCanvasReady={props.onCanvasReady}
            onDiagnostics={props.onDiagnostics}
          />

          <MotionControls
            motions={props.motions}
            selectedMotion={props.selectedMotion}
            playing={props.playing}
            showSkeletonDebug={showSkeletonDebug}
            onMotionChange={props.onSelectedMotionChange}
            onPlayingChange={props.onPlayingChange}
            onShowSkeletonDebugChange={setShowSkeletonDebug}
          />

          <div className="project-actions studio-card">
            <div>
              <p className="eyebrow">Keep the magic</p>
              <h2>Save or take it with you</h2>
              <p>Saving uses this browser. Export creates a grown-up-gated local project file.</p>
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

          <VoiceControls
            value={props.voice}
            onChange={props.onVoiceChange}
            onDeleteRequest={props.onDeleteVoiceRequest}
          />
        </div>

        <div className="controls-column">
          <StudioControls
            scene={props.scene}
            onSceneChange={props.onSceneChange}
            onBackdropFile={props.onBackdropFile}
          />
        </div>
      </div>

      {props.showCorrections ? (
        <CorrectionPanel
          artwork={props.artwork}
          automaticJoints={correctionJointsFromRig(props.rig, props.artwork)}
          value={props.corrections}
          onChange={props.onCorrectionsChange}
        />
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
