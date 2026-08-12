import { useId } from "react";

import { DrawingStudio } from "./components";
import { GuardianGateDialog } from "./studio/GuardianGateDialog";
import { RevealStudio } from "./studio/RevealStudio";
import { useDoodleProject } from "./studio/useDoodleProject";

export function App() {
  const uploadId = useId();
  const importId = useId();
  const app = useDoodleProject();
  const params = new URLSearchParams(globalThis.location.search);
  const deterministicTimeMs = params.has("deterministic")
    ? Number(params.get("time") ?? 500)
    : undefined;
  const diagnosticsRoute = globalThis.location.pathname === "/diagnostics";

  return (
    <main className="app-shell">
      <header className="topbar">
        <button
          className="brand"
          type="button"
          onClick={() => {
            if (app.mode !== "welcome") {
              app.requestStartOver();
            }
          }}
        >
          <span className="brand-mark" aria-hidden="true">
            D
          </span>
          <span>
            <strong>Doodle Life</strong>
            <small>your marks, in motion</small>
          </span>
        </button>
        <p className="privacy-note">
          <span aria-hidden="true">●</span> Stays in this browser
        </p>
      </header>

      {app.error === undefined ? null : (
        <div className="error-banner" role="alert">
          <span>{app.error}</span>
          <button type="button" onClick={app.dismissError} aria-label="Dismiss message">
            ×
          </button>
        </div>
      )}

      {app.mode === "welcome" ? (
        <Welcome
          uploadId={uploadId}
          importId={importId}
          savedProjects={app.savedProjects}
          onUpload={(file) => void app.startUpload(file)}
          onImport={(file) => void app.importProject(file)}
          onDraw={app.startDrawing}
          onDemo={() => void app.startFixture()}
          onOpen={(id) => void app.openProject(id)}
          onDelete={app.requestDeleteProject}
        />
      ) : null}

      {app.mode === "draw" ? (
        <section className="drawing-workspace">
          <button className="back-button" type="button" onClick={app.requestStartOver}>
            ← Back
          </button>
          <DrawingStudio onAnimate={app.acceptDrawing} />
        </section>
      ) : null}

      {app.mode === "preparing" ? (
        <section className="preparing-card" aria-live="polite">
          <div className="preparing-doodle" aria-hidden="true">
            ✦
          </div>
          <p className="eyebrow">Working in this browser</p>
          <h1>
            Waking up <em>your drawing…</em>
          </h1>
          <p>Finding the complete character, placing its joints, and preparing a wave.</p>
        </section>
      ) : null}

      {app.mode === "reveal" && app.project !== null ? (
        <RevealStudio
          projectName={app.project.name}
          artwork={app.project.artwork}
          analysis={app.project.analysis}
          rig={app.project.rig}
          motions={app.project.motions}
          selectedMotion={app.selectedMotion}
          playing={app.playing}
          scene={app.scene}
          corrections={app.corrections}
          voice={app.voice}
          showCorrections={app.showCorrections}
          confirmationRequired={app.confirmationRequired}
          savedProjects={app.savedProjects}
          deterministicTimeMs={deterministicTimeMs}
          notice={app.notice}
          onSelectedMotionChange={app.setSelectedMotion}
          onPlayingChange={app.setPlaying}
          onSceneChange={app.setScene}
          onBackdropFile={app.handleBackdropFile}
          onCorrectionsChange={app.setCorrections}
          onVoiceChange={app.setVoice}
          onDeleteVoiceRequest={app.requestDeleteVoice}
          onToggleCorrections={app.toggleCorrections}
          onConfirmationComplete={app.completeConfirmation}
          onSave={() => void app.saveProject()}
          onExportRequest={app.requestExport}
          onOpenProject={(id) => void app.openProject(id)}
          onDeleteProjectRequest={app.requestDeleteProject}
          onStartOver={app.requestStartOver}
          onCanvasReady={() => undefined}
          onDiagnostics={app.handleDiagnostics}
        />
      ) : null}

      {diagnosticsRoute ? (
        <section className="diagnostics-panel" aria-labelledby="diagnostics-title">
          <h2 id="diagnostics-title">Local renderer diagnostics</h2>
          <pre data-testid="diagnostic-json">{JSON.stringify(app.diagnosticDump, null, 2)}</pre>
        </section>
      ) : null}

      <GuardianGateDialog
        gate={app.gate}
        onAuthorize={app.authorizeGate}
        onCancel={app.cancelGate}
        actionLabels={{
          "delete-project":
            app.mode === "welcome" ? "Deleting this saved project" : "Starting over or deleting",
        }}
      />
    </main>
  );
}

interface WelcomeProps {
  readonly uploadId: string;
  readonly importId: string;
  readonly savedProjects: readonly {
    readonly id: string;
    readonly name: string;
    readonly updatedAt: number;
  }[];
  readonly onUpload: (file: File) => void;
  readonly onImport: (file: File) => void;
  readonly onDraw: () => void;
  readonly onDemo: () => void;
  readonly onOpen: (projectId: string) => void;
  readonly onDelete: (projectId: string) => void;
}

function Welcome(props: WelcomeProps) {
  return (
    <>
      <section className="welcome" aria-labelledby="welcome-title">
        <div className="hero-copy">
          <p className="eyebrow">The little paper theater</p>
          <h1 id="welcome-title">
            Your drawing,
            <em> ready to move.</em>
          </h1>
          <p className="lede">
            Give us one full-body character. We move the exact marks you made—scruffy edges, wobbly
            legs, brilliant ideas and all.
          </p>
          <fieldset className="entry-actions">
            <legend className="sr-only">Choose how to start</legend>
            <label className="entry-card upload-card" htmlFor={props.uploadId}>
              <span className="entry-icon" aria-hidden="true">
                ↥
              </span>
              <span>
                <strong>Upload a photo</strong>
                <small>PNG, JPEG or WebP</small>
              </span>
              <input
                id={props.uploadId}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file !== undefined) {
                    props.onUpload(file);
                  }
                }}
              />
            </label>
            <button className="entry-card draw-card" type="button" onClick={props.onDraw}>
              <span className="entry-icon" aria-hidden="true">
                ✎
              </span>
              <span>
                <strong>Draw it here</strong>
                <small>Finger, pencil or mouse</small>
              </span>
            </button>
          </fieldset>
          <div className="welcome-secondary-actions">
            <button type="button" onClick={props.onDemo}>
              Try the hand-authored demo
            </button>
            <label htmlFor={props.importId}>
              Open a project file
              <input
                id={props.importId}
                type="file"
                accept=".json,.doodle.json,application/vnd.doodle-life.project+json"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file !== undefined) {
                    props.onImport(file);
                  }
                }}
              />
            </label>
          </div>
          <p className="kind-tip">
            <span aria-hidden="true">✦</span> Arms and legs you can see work best. Every kind of
            line is welcome.
          </p>
        </div>

        <div
          className="paper-stage"
          role="img"
          aria-label="A hand-drawn character waiting on a paper stage"
        >
          <div className="tape tape-left" aria-hidden="true" />
          <div className="tape tape-right" aria-hidden="true" />
          <div className="fixture-label">hand-authored demo doodle</div>
          <div className="doodle-person" aria-hidden="true">
            <span className="doodle-head" />
            <span className="doodle-body" />
            <span className="doodle-arm arm-left" />
            <span className="doodle-arm arm-right" />
            <span className="doodle-leg leg-left" />
            <span className="doodle-leg leg-right" />
          </div>
          <p>Tap in. We’ll take it from here.</p>
        </div>
      </section>

      {props.savedProjects.length === 0 ? null : (
        <section className="welcome-projects" aria-labelledby="welcome-projects-title">
          <h2 id="welcome-projects-title">Saved in this browser</h2>
          <ul>
            {props.savedProjects.map((project) => (
              <li key={project.id}>
                <span>
                  <strong>{project.name}</strong>
                  <small>{new Date(project.updatedAt).toLocaleString()}</small>
                </span>
                <button type="button" onClick={() => props.onOpen(project.id)}>
                  Open
                </button>
                <button type="button" onClick={() => props.onDelete(project.id)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
