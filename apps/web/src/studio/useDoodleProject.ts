import {
  type JointMotionClip,
  parseRigArtifact,
  type RigArtifact,
  type SourceHash,
} from "@doodle-life/rig-format";
import {
  HAND_AUTHORED_FIXTURE_RIG,
  HAND_AUTHORED_FIXTURE_TEXTURE_METADATA,
} from "@doodle-life/rig-format/fixture";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  analyzeArtworkLocally,
  type CanonicalArtwork,
  type DrawingDocument,
  decodeArtworkBlob,
  type LocalArtworkAnalysis,
  measureCharacterMask,
  pixelsToPngBlob,
} from "../artwork";
import { type CorrectionState, createCorrectionState, isCorrectionStateDirty } from "../components";
import {
  cancelGuardianAction,
  consumeGuardianAuthorization,
  createLocalPrivacyDiagnostics,
  type GuardianAction,
  type GuardianGateState,
  LOCKED_GUARDIAN_GATE,
  requestGuardianAction,
} from "../local/guardian";
import { createLocalProjectStore, type LocalProjectRecord } from "../local/persistence";
import { deleteVoiceRecording, EMPTY_VOICE_SESSION, type VoiceSessionState } from "../local/voice";
import { createAutomaticRig, createCuratedJointMotionLibrary } from "../puppet";
import type { StageDiagnostics } from "../renderer/stageModel";
import { parseProjectBundle, serializeProjectBundle } from "./projectBundle";
import { createAcceptedCharacter } from "./projectState";
import { DEFAULT_SCENE_SETTINGS, type SceneSettings } from "./StudioControls";
import { parseStoredScene, type StoredProjectScene } from "./storedScene";

export type WorkspaceMode = "welcome" | "draw" | "preparing" | "reveal";

export interface DoodleProjectRecord extends LocalProjectRecord<RigArtifact, StoredProjectScene> {
  readonly sourceHash: SourceHash;
}

export interface ActiveDoodleProject {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly artwork: CanonicalArtwork;
  readonly automaticAnalysis: LocalArtworkAnalysis;
  readonly analysis: LocalArtworkAnalysis;
  readonly rig: RigArtifact;
  readonly motions: readonly JointMotionClip[];
  readonly fixture: boolean;
}

type ProtectedAction = () => void | Promise<void>;

const STORE = createLocalProjectStore<DoodleProjectRecord>();

export function useDoodleProject() {
  const [mode, setMode] = useState<WorkspaceMode>("welcome");
  const [project, setProject] = useState<ActiveDoodleProject | null>(null);
  const [selectedMotion, setSelectedMotion] = useState("wave");
  const [playing, setPlaying] = useState(true);
  const [scene, setScene] = useState<SceneSettings>(DEFAULT_SCENE_SETTINGS);
  const [corrections, setCorrections] = useState<CorrectionState>(createCorrectionState);
  const [voice, setVoice] = useState<VoiceSessionState>(EMPTY_VOICE_SESSION);
  const [backdropBlob, setBackdropBlob] = useState<Blob | null>(null);
  const [savedProjects, setSavedProjects] = useState<readonly DoodleProjectRecord[]>([]);
  const [showCorrections, setShowCorrections] = useState(false);
  const [confirmationRequired, setConfirmationRequired] = useState(false);
  const [gate, setGate] = useState<GuardianGateState>(LOCKED_GUARDIAN_GATE);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [stageDiagnostics, setStageDiagnostics] = useState<StageDiagnostics>();
  const protectedActionRef = useRef<ProtectedAction | null>(null);
  const fixtureStartedRef = useRef(false);

  const refreshSavedProjects = useCallback(async (): Promise<void> => {
    setSavedProjects(await STORE.list());
  }, []);

  useEffect(() => {
    void refreshSavedProjects();
  }, [refreshSavedProjects]);

  const artwork = project?.artwork;
  const automaticAnalysis = project?.automaticAnalysis;
  const fixture = project?.fixture;
  const rigProvenance = project?.rig.provenance.kind;
  useEffect(() => {
    if (
      artwork === undefined ||
      automaticAnalysis === undefined ||
      fixture === true ||
      (!isCorrectionStateDirty(corrections) && rigProvenance !== "guardian-corrected")
    ) {
      return;
    }
    let cancelled = false;
    const timer = globalThis.setTimeout(() => {
      void createAcceptedCharacter(artwork, automaticAnalysis, corrections)
        .then((accepted) => {
          if (cancelled) {
            return;
          }
          setProject((current) =>
            current === null || current.artwork !== artwork
              ? current
              : {
                  ...current,
                  analysis: accepted.analysis,
                  rig: accepted.rig,
                  motions: createCuratedJointMotionLibrary(),
                  updatedAt: Date.now(),
                },
          );
        })
        .catch((reason: unknown) => {
          if (!cancelled) {
            setError(reason instanceof Error ? reason.message : "That correction could not apply.");
          }
        });
    }, 90);
    return () => {
      cancelled = true;
      globalThis.clearTimeout(timer);
    };
  }, [artwork, automaticAnalysis, corrections, fixture, rigProvenance]);

  const setActiveArtwork = useCallback(
    async (
      nextArtwork: CanonicalArtwork & { readonly sourceDrawing?: DrawingDocument },
      name: string,
      fixture?: { readonly analysis: LocalArtworkAnalysis; readonly rig: RigArtifact },
    ): Promise<void> => {
      setMode("preparing");
      setError(undefined);
      setNotice("Finding the character, placing joints, and preparing a first wave…");
      try {
        const nextAnalysis = fixture?.analysis ?? analyzeArtworkLocally(nextArtwork);
        if (nextAnalysis.bounds === null) {
          throw new Error(
            "We could not find a visible character yet. Add a few more marks and try again.",
          );
        }
        const nextRig = fixture?.rig ?? (await createAutomaticRig(nextArtwork, nextAnalysis));
        const now = fixture === undefined ? Date.now() : 1_786_426_800_000;
        setProject({
          id: fixture === undefined ? globalThis.crypto.randomUUID() : "hand-authored-fixture",
          name,
          createdAt: now,
          updatedAt: now,
          artwork: nextArtwork,
          automaticAnalysis: nextAnalysis,
          analysis: nextAnalysis,
          rig: nextRig,
          motions: createCuratedJointMotionLibrary(),
          fixture: fixture !== undefined,
        });
        setCorrections(createCorrectionState());
        setVoice(EMPTY_VOICE_SESSION);
        replaceBackdrop(null, setBackdropBlob, setScene);
        setSelectedMotion("wave");
        setPlaying(true);
        setShowCorrections(false);
        setConfirmationRequired(fixture === undefined);
        setNotice(
          fixture === undefined
            ? "Automatic character ready to confirm. Your original pixels are unchanged."
            : "Automatic wave ready. Your original pixels are unchanged.",
        );
        setMode("reveal");
      } catch (reason) {
        setProject(null);
        setMode("welcome");
        setError(reason instanceof Error ? reason.message : "That artwork could not be prepared.");
      }
    },
    [],
  );

  const startUpload = useCallback(
    async (file: File): Promise<void> => {
      try {
        const decoded = await decodeArtworkBlob(file);
        await setActiveArtwork(decoded, "My Doodle");
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "That artwork could not be opened.");
      }
    },
    [setActiveArtwork],
  );

  const startFixture = useCallback(async (): Promise<void> => {
    const original = await decodeArtworkBlob(
      blobFromDataUri(HAND_AUTHORED_FIXTURE_TEXTURE_METADATA.originalTexture.uri),
    );
    const visual = await decodeArtworkBlob(
      blobFromDataUri(HAND_AUTHORED_FIXTURE_TEXTURE_METADATA.visualMask.uri),
    );
    const support = await decodeArtworkBlob(
      blobFromDataUri(HAND_AUTHORED_FIXTURE_TEXTURE_METADATA.supportMask.uri),
    );
    const visualMask = maskChannel(visual);
    const supportMask = maskChannel(support);
    const observedSourceHash = `sha256:${original.sourceHash}`;
    if (observedSourceHash !== HAND_AUTHORED_FIXTURE_RIG.sourceHash) {
      throw new Error(
        "The hand-authored fixture texture does not match its immutable source hash.",
      );
    }
    const characterGeometry = measureCharacterMask(visualMask, original.width, original.height);
    const analysis: LocalArtworkAnalysis = {
      mode: "source-alpha",
      bounds: characterGeometry.bounds,
      visualMask,
      supportMask,
      foregroundPixelCount: characterGeometry.foregroundPixelCount,
      estimatedBackground: null,
    };
    await setActiveArtwork(original, "Fixture Friend", {
      analysis,
      rig: HAND_AUTHORED_FIXTURE_RIG,
    });
  }, [setActiveArtwork]);

  useEffect(() => {
    const shouldStartFixture =
      globalThis.location.pathname === "/diagnostics" ||
      new URLSearchParams(globalThis.location.search).has("fixture");
    if (!shouldStartFixture || fixtureStartedRef.current) {
      return;
    }
    fixtureStartedRef.current = true;
    void startFixture().catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : "The fixture could not load.");
      setMode("welcome");
    });
  }, [startFixture]);

  const handleBackdropFile = useCallback((file: File): void => {
    void (async () => {
      try {
        const decoded = await decodeArtworkBlob(file);
        const sanitizedPng = await pixelsToPngBlob(decoded);
        const url = URL.createObjectURL(sanitizedPng);
        setScene((current) => {
          if (current.backdropUrl !== undefined) {
            URL.revokeObjectURL(current.backdropUrl);
          }
          return { ...current, backdropUrl: url, backdropName: "Backdrop image" };
        });
        setBackdropBlob(sanitizedPng);
        setNotice("Backdrop prepared locally with image metadata removed.");
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "That backdrop could not be opened.");
      }
    })();
  }, []);

  const applyScene = useCallback((next: SceneSettings): void => {
    setScene((current) => {
      if (current.backdropUrl !== undefined && next.backdropUrl === undefined) {
        URL.revokeObjectURL(current.backdropUrl);
        setBackdropBlob(null);
      }
      return next;
    });
  }, []);

  const buildRecord = useCallback(
    async (touchUpdatedAt: boolean): Promise<DoodleProjectRecord> => {
      if (project === null) {
        throw new Error("There is no active project to save.");
      }
      const storedScene = await serializeStoredScene(scene, corrections, voice, backdropBlob);
      const voiceRecording = voice.status === "ready" ? voice.recording.blob : undefined;
      const updatedAt = touchUpdatedAt ? Date.now() : project.updatedAt;
      return {
        id: project.id,
        name: project.name,
        sourceHash: project.rig.sourceHash,
        originalArtwork: await pixelsToPngBlob(project.artwork),
        acceptedRig: project.rig,
        selectedMotion,
        scene: storedScene,
        ...(voiceRecording === undefined ? {} : { voiceRecording }),
        createdAt: project.createdAt,
        updatedAt,
      };
    },
    [backdropBlob, corrections, project, scene, selectedMotion, voice],
  );

  const saveProject = useCallback(async (): Promise<void> => {
    try {
      const record = await buildRecord(true);
      await STORE.put(record);
      setProject((current) =>
        current === null ? null : { ...current, updatedAt: record.updatedAt },
      );
      await refreshSavedProjects();
      setNotice(`Saved “${record.name}” in this browser.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The project could not be saved.");
    }
  }, [buildRecord, refreshSavedProjects]);

  const restoreRecord = useCallback(async (record: DoodleProjectRecord): Promise<boolean> => {
    setMode("preparing");
    try {
      const acceptedRig = parseRigArtifact(record.acceptedRig);
      const decoded = await decodeArtworkBlob(record.originalArtwork);
      if (`sha256:${decoded.sourceHash}` !== record.sourceHash) {
        throw new Error("The saved artwork no longer matches its immutable source hash.");
      }
      if (acceptedRig.sourceHash !== record.sourceHash) {
        throw new Error("The saved rig no longer matches its immutable source hash.");
      }
      const storedScene = parseStoredScene(record.scene);
      if ((record.voiceRecording === undefined) !== (storedScene.voice === undefined)) {
        throw new Error("The saved voice recording and its metadata must appear together.");
      }
      const motions = createCuratedJointMotionLibrary();
      if (!motions.some((motion) => motion.id === record.selectedMotion)) {
        throw new Error("The saved motion is not available for this character.");
      }
      const restoredScene = await hydrateStoredScene(storedScene);
      const restoredArtwork = restoreSourceDrawing(decoded, acceptedRig);
      const automatic = analyzeArtworkLocally(restoredArtwork);
      setProject({
        id: record.id,
        name: record.name,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        artwork: restoredArtwork,
        automaticAnalysis: automatic,
        analysis: automatic,
        rig: acceptedRig,
        motions,
        fixture: acceptedRig.provenance.kind === "hand-authored-fixture",
      });
      replaceBackdrop(
        restoredScene.backdropBlob,
        setBackdropBlob,
        setScene,
        restoredScene.settings,
      );
      setCorrections(storedScene.corrections);
      setSelectedMotion(record.selectedMotion);
      setVoice(restoreVoice(record));
      setShowCorrections(false);
      setConfirmationRequired(false);
      setPlaying(true);
      setNotice(`Opened “${record.name}” from this browser.`);
      setMode("reveal");
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The saved project could not be opened.");
      setMode("welcome");
      return false;
    }
  }, []);

  const openProject = useCallback(
    async (projectId: string): Promise<void> => {
      const record = await STORE.get(projectId);
      if (record === undefined) {
        setError("That saved project is no longer in this browser.");
        await refreshSavedProjects();
        return;
      }
      await restoreRecord(record);
    },
    [refreshSavedProjects, restoreRecord],
  );

  const importProject = useCallback(
    async (file: File): Promise<void> => {
      try {
        const imported = parseProjectBundle(await file.arrayBuffer(), parseStoredScene);
        if (!(await restoreRecord(imported))) {
          return;
        }
        await STORE.put(imported);
        await refreshSavedProjects();
        setNotice(`Imported “${imported.name}” locally. Nothing was uploaded.`);
      } catch (reason) {
        setError(
          reason instanceof Error ? reason.message : "That project file could not be opened.",
        );
      }
    },
    [refreshSavedProjects, restoreRecord],
  );

  const runProtected = useCallback((action: GuardianAction, task: ProtectedAction): void => {
    protectedActionRef.current = task;
    setGate(requestGuardianAction(action, `${action}-${Date.now()}`));
  }, []);

  const requestExport = useCallback((): void => {
    void (async () => {
      const record = await buildRecord(false);
      const bytes = await serializeProjectBundle(record);
      const blob = new Blob([new Uint8Array(bytes).buffer], {
        type: "application/vnd.doodle-life.project+json",
      });
      downloadBlob(blob, `${safeFileName(record.name)}.doodle.json`);
      setNotice("Exported a deterministic, local-only project file.");
    })().catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : "The project could not be exported.");
    });
  }, [buildRecord]);

  const requestDeleteVoice = useCallback((): void => {
    const activeProjectId = project?.id;
    runProtected("delete-recording", async () => {
      setVoice(deleteVoiceRecording());
      if (activeProjectId !== undefined) {
        const stored = await STORE.get(activeProjectId);
        if (stored !== undefined) {
          const { voice: _voice, ...scene } = stored.scene;
          const { voiceRecording: _voiceRecording, ...withoutVoice } = stored;
          await STORE.put({ ...withoutVoice, scene });
          await refreshSavedProjects();
        }
      }
      setNotice("The voice recording was deleted from this project.");
    });
  }, [project?.id, refreshSavedProjects, runProtected]);

  const requestDeleteProject = useCallback(
    (projectId: string): void => {
      runProtected("delete-project", async () => {
        await STORE.delete(projectId);
        await refreshSavedProjects();
        setNotice("The saved copy was deleted from this browser.");
      });
    },
    [refreshSavedProjects, runProtected],
  );

  const clearWorkspace = useCallback((): void => {
    replaceBackdrop(null, setBackdropBlob, setScene);
    setProject(null);
    setVoice(EMPTY_VOICE_SESSION);
    setCorrections(createCorrectionState());
    setMode("welcome");
    setShowCorrections(false);
    setConfirmationRequired(false);
    setStageDiagnostics(undefined);
    setNotice(undefined);
  }, []);

  const requestStartOver = useCallback((): void => {
    runProtected("delete-project", clearWorkspace);
  }, [clearWorkspace, runProtected]);

  const authorizeGate = useCallback((authorized: GuardianGateState): void => {
    if (authorized.status !== "authorized") {
      return;
    }
    const result = consumeGuardianAuthorization(authorized, authorized.action, Date.now());
    setGate(result.state);
    const task = protectedActionRef.current;
    protectedActionRef.current = null;
    if (result.allowed && task !== null) {
      void Promise.resolve(task()).catch((reason: unknown) => {
        setError(
          reason instanceof Error ? reason.message : "The requested action could not finish.",
        );
      });
    }
  }, []);

  const cancelGate = useCallback((): void => {
    protectedActionRef.current = null;
    setGate(cancelGuardianAction());
  }, []);

  const handleDiagnostics = useCallback((next: StageDiagnostics): void => {
    setStageDiagnostics((current) =>
      current?.currentTimeMs === next.currentTimeMs &&
      current.clip === next.clip &&
      current.state === next.state &&
      current.renderer === next.renderer
        ? current
        : next,
    );
  }, []);

  const diagnosticDump = useMemo(
    () => ({
      app: "Doodle Life MVP",
      workspace: mode,
      project:
        project === null
          ? null
          : {
              id: project.id,
              name: project.name,
              sourceHash: project.rig.sourceHash,
              rigFormatVersion: project.rig.rigFormatVersion,
              rigProvenance: project.rig.provenance,
              selectedMotion,
              motionCount: project.motions.length,
              acceptance: isCorrectionStateDirty(corrections) ? "corrected" : "no-correction",
              fixture: project.fixture,
            },
      renderer: stageDiagnostics ?? null,
      privacy: createLocalPrivacyDiagnostics({
        sourceHash: project?.rig.sourceHash,
        storageBackend: STORE.backend,
        voicePresent: voice.status === "ready",
        microphoneStatus: voice.status === "recording" ? "recording" : "idle",
      }),
    }),
    [corrections, mode, project, selectedMotion, stageDiagnostics, voice.status],
  );

  return {
    mode,
    project,
    selectedMotion,
    playing,
    scene,
    corrections,
    voice,
    savedProjects,
    showCorrections,
    confirmationRequired,
    gate,
    notice,
    error,
    diagnosticDump,
    startUpload,
    startDrawing: () => {
      setError(undefined);
      setMode("draw" as const);
    },
    acceptDrawing: (nextArtwork: CanonicalArtwork & { readonly sourceDrawing: DrawingDocument }) =>
      setActiveArtwork(nextArtwork, "My Doodle"),
    startFixture: () =>
      startFixture().catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "The fixture could not load.");
      }),
    importProject,
    setSelectedMotion,
    setPlaying,
    setScene: applyScene,
    setCorrections,
    setVoice,
    handleBackdropFile,
    toggleCorrections: () => setShowCorrections((visible) => !visible),
    completeConfirmation: () => {
      setConfirmationRequired(false);
      setNotice("Character confirmed. Your original pixels are unchanged.");
    },
    saveProject,
    requestExport,
    openProject,
    requestDeleteProject,
    requestDeleteVoice,
    requestStartOver,
    authorizeGate,
    cancelGate,
    handleDiagnostics,
    dismissError: () => setError(undefined),
  };
}

function restoreSourceDrawing(
  artwork: CanonicalArtwork,
  rig: RigArtifact,
): CanonicalArtwork & { readonly sourceDrawing?: DrawingDocument } {
  if (rig.sourceDrawing === undefined) {
    return artwork;
  }
  return {
    ...artwork,
    sourceDrawing: {
      width: rig.sourceDrawing.width,
      height: rig.sourceDrawing.height,
      strokes: rig.sourceDrawing.strokes.map((stroke) => ({
        id: stroke.id,
        tool: stroke.tool,
        color: stroke.color,
        size: stroke.size,
        points: stroke.points.map((point) => ({ ...point })),
      })),
    },
  };
}

function maskChannel(artwork: CanonicalArtwork): Uint8ClampedArray {
  const mask = new Uint8ClampedArray(artwork.width * artwork.height);
  for (let index = 0; index < mask.length; index += 1) {
    const offset = index * 4;
    const intensity = Math.max(
      artwork.data[offset] ?? 0,
      artwork.data[offset + 1] ?? 0,
      artwork.data[offset + 2] ?? 0,
    );
    mask[index] = Math.round((intensity * (artwork.data[offset + 3] ?? 0)) / 255);
  }
  return mask;
}

function blobFromDataUri(uri: string): Blob {
  const match = /^data:([^;,]+);base64,(.+)$/u.exec(uri);
  if (match === null) {
    throw new Error("The fixture artifact must be a base64 data URI.");
  }
  const mediaType = match[1] ?? "application/octet-stream";
  const encoded = match[2] ?? "";
  const decoded = globalThis.atob(encoded);
  const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  return new Blob([bytes.buffer], { type: mediaType });
}

async function serializeStoredScene(
  scene: SceneSettings,
  corrections: CorrectionState,
  voice: VoiceSessionState,
  backdrop: Blob | null,
): Promise<StoredProjectScene> {
  const { backdropUrl: _backdropUrl, ...settings } = scene;
  const backdropAsset =
    backdrop === null
      ? undefined
      : {
          mediaType: backdrop.type,
          bytes: Array.from(new Uint8Array(await backdrop.arrayBuffer())),
        };
  const voiceMetadata =
    voice.status === "ready"
      ? {
          durationMs: voice.recording.durationMs,
          recordedAt: voice.recording.recordedAt,
          envelope: voice.recording.envelope,
        }
      : undefined;
  return {
    settings,
    corrections,
    ...(backdropAsset === undefined ? {} : { backdrop: backdropAsset }),
    ...(voiceMetadata === undefined ? {} : { voice: voiceMetadata }),
  };
}

async function hydrateStoredScene(scene: StoredProjectScene): Promise<{
  readonly settings: SceneSettings;
  readonly backdropBlob: Blob | null;
}> {
  if (scene.backdrop === undefined) {
    return { settings: scene.settings, backdropBlob: null };
  }
  const bytes = new Uint8Array(scene.backdrop.bytes);
  const blob = new Blob([bytes.buffer], { type: scene.backdrop.mediaType });
  return {
    settings: { ...scene.settings, backdropUrl: URL.createObjectURL(blob) },
    backdropBlob: blob,
  };
}

function restoreVoice(record: DoodleProjectRecord): VoiceSessionState {
  if (record.voiceRecording === undefined || record.scene.voice === undefined) {
    return EMPTY_VOICE_SESSION;
  }
  return {
    status: "ready",
    recording: { blob: record.voiceRecording, ...record.scene.voice },
    playback: "stopped",
  };
}

function replaceBackdrop(
  blob: Blob | null,
  setBlob: (blob: Blob | null) => void,
  setSettings: (scene: SceneSettings | ((current: SceneSettings) => SceneSettings)) => void,
  settings: SceneSettings = DEFAULT_SCENE_SETTINGS,
): void {
  setSettings((current) => {
    if (current.backdropUrl !== undefined) {
      URL.revokeObjectURL(current.backdropUrl);
    }
    return settings;
  });
  setBlob(blob);
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function safeFileName(name: string): string {
  const safe = name
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return safe.length === 0 ? "doodle-life" : safe.toLowerCase();
}
