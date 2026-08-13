import { describe, expect, it } from "vitest";
import {
  type CanvasExportRecorder,
  drawOriginalTextureThroughVisualMask,
  exportCanvasLocally,
} from "./export";
import {
  authorizeGuardianAction,
  consumeGuardianAuthorization,
  createLocalPrivacyDiagnostics,
  requestGuardianAction,
} from "./guardian";
import {
  createLocalProjectStore,
  type LocalProjectRecord,
  type LocalProjectStore,
} from "./persistence";
import {
  analyzeBlobAmplitude,
  analyzePcmAmplitude,
  beginVoiceRecording,
  cancelVoiceRecording,
  deleteVoiceRecording,
  EMPTY_VOICE_SESSION,
  finishVoiceRecording,
  sampleAmplitudeEnvelope,
  setVoicePlayback,
  VoiceCapture,
  type VoiceMediaRecorder,
  type VoiceRecording,
} from "./voice";

interface TestProject
  extends LocalProjectRecord<{ readonly version: 1 }, { readonly color: string }> {}

function testProject(id: string, updatedAt: number): TestProject {
  return {
    id,
    name: `Project ${id}`,
    sourceHash: `sha256:${id}`,
    originalArtwork: new Blob([id], { type: "image/png" }),
    acceptedRig: { version: 1 },
    selectedMotion: "wave",
    scene: { color: "#ffffff" },
    createdAt: 1,
    updatedAt,
  };
}

describe("local project persistence", () => {
  it("uses a typed in-memory fallback with cloned, deterministic results", async () => {
    const store: LocalProjectStore<TestProject> = createLocalProjectStore<TestProject>({
      indexedDBFactory: null,
    });
    const older = testProject("older", 10);
    const newer = testProject("newer", 20);

    await store.put(older);
    await store.put(newer);
    const fetched = await store.get("older");

    expect(store.backend).toBe("memory");
    expect(fetched).toEqual(older);
    expect(fetched).not.toBe(older);
    expect((await store.list()).map((project) => project.id)).toEqual(["newer", "older"]);
    expect(await store.delete("older")).toBe(true);
    expect(await store.delete("older")).toBe(false);
  });
});

describe("voice capture and analysis", () => {
  it("requests microphone permission only when start is explicitly called", async () => {
    let permissionRequests = 0;
    let trackStopped = false;
    let now = 100;
    const recorder: VoiceMediaRecorder = {
      mimeType: "audio/webm",
      state: "inactive",
      ondataavailable: null,
      onerror: null,
      onstop: null,
      start() {},
      stop() {
        this.ondataavailable?.({ data: new Blob(["voice"], { type: "audio/webm" }) });
        this.onstop?.();
      },
    };
    const capture = new VoiceCapture({
      getUserMedia: async (constraints) => {
        permissionRequests += 1;
        expect(constraints).toEqual({ audio: true, video: false });
        return { getTracks: () => [{ stop: () => (trackStopped = true) }] };
      },
      createMediaRecorder: () => recorder,
      now: () => now,
    });

    expect(permissionRequests).toBe(0);
    await capture.start();
    expect(permissionRequests).toBe(1);
    expect(capture.status).toBe("recording");

    now = 350;
    const recording = await capture.stop();
    expect(recording.durationMs).toBe(250);
    expect(recording.blob.type).toBe("audio/webm");
    expect(trackStopped).toBe(true);
    expect(capture.status).toBe("idle");
  });

  it("releases a microphone stream acquired after pending capture is cancelled", async () => {
    let resolvePermission: (stream: { getTracks(): readonly { stop(): void }[] }) => void = () => {
      throw new Error("Permission resolver was not initialized");
    };
    let trackStopCount = 0;
    const capture = new VoiceCapture({
      getUserMedia: () =>
        new Promise((resolve) => {
          resolvePermission = resolve;
        }),
      createMediaRecorder: () => {
        throw new Error("A cancelled capture must not create a recorder");
      },
      now: () => 0,
    });

    const start = capture.start();
    expect(capture.status).toBe("requesting-permission");
    capture.cancel();
    resolvePermission({ getTracks: () => [{ stop: () => (trackStopCount += 1) }] });

    await expect(start).rejects.toMatchObject({ name: "AbortError" });
    expect(trackStopCount).toBe(1);
    expect(capture.status).toBe("idle");
  });

  it("produces a deterministic RMS envelope from PCM and decoded blobs", async () => {
    const pcm = { sampleRate: 4, channels: [new Float32Array([1, -1, 0, 0])] };
    expect(analyzePcmAmplitude(pcm, { windowDurationMs: 500 })).toEqual({
      sampleRate: 4,
      windowSize: 2,
      windowDurationMs: 500,
      values: [1, 0],
      peak: 1,
    });

    const fromBlob = await analyzeBlobAmplitude(
      new Blob(["encoded audio"]),
      { windowDurationMs: 500 },
      async () => pcm,
    );
    expect(fromBlob.values).toEqual([1, 0]);
  });

  it("samples and normalizes the amplitude envelope over playback time", () => {
    const envelope = {
      sampleRate: 1_000,
      windowSize: 100,
      windowDurationMs: 100,
      values: [0, 0.2, 0.8, 0.2, 0],
      peak: 0.8,
    } as const;

    expect(sampleAmplitudeEnvelope(envelope, 0)).toBe(0);
    expect(sampleAmplitudeEnvelope(envelope, 100)).toBeGreaterThan(0);
    expect(sampleAmplitudeEnvelope(envelope, 150)).toBeGreaterThan(
      sampleAmplitudeEnvelope(envelope, 100),
    );
    expect(sampleAmplitudeEnvelope(envelope, 200)).toBe(1);
    expect(sampleAmplitudeEnvelope(envelope, 350)).toBeLessThan(
      sampleAmplitudeEnvelope(envelope, 300),
    );
    expect(sampleAmplitudeEnvelope(envelope, 500)).toBe(0);
    expect(sampleAmplitudeEnvelope({ ...envelope, values: [], peak: 0 }, 100)).toBe(0);
  });

  it("keeps the previous take during rerecord and supports playback and deletion", () => {
    const recording: VoiceRecording = {
      blob: new Blob(["voice"]),
      durationMs: 250,
      recordedAt: 350,
      envelope: {
        sampleRate: 4,
        windowSize: 2,
        windowDurationMs: 500,
        values: [1, 0],
        peak: 1,
      },
    };
    const ready = finishVoiceRecording(beginVoiceRecording(EMPTY_VOICE_SESSION), recording);
    const playing = setVoicePlayback(ready, "playing");
    const rerecording = beginVoiceRecording(playing);

    expect(playing.status === "ready" && playing.playback).toBe("playing");
    expect(cancelVoiceRecording(rerecording)).toEqual({
      status: "ready",
      recording,
      playback: "stopped",
    });
    expect(deleteVoiceRecording()).toBe(EMPTY_VOICE_SESSION);
  });
});

describe("guardian gating and privacy diagnostics", () => {
  it("grants one matching, unexpired guardian action", () => {
    const pending = requestGuardianAction("export", "request-1");
    const authorized = authorizeGuardianAction(pending, 1_000, 500);

    expect(consumeGuardianAuthorization(authorized, "share", 1_100).allowed).toBe(false);
    expect(consumeGuardianAuthorization(authorized, "export", 1_501).allowed).toBe(false);
    expect(consumeGuardianAuthorization(authorized, "export", 1_500)).toEqual({
      allowed: true,
      state: { status: "locked" },
    });
  });

  it("reports every enabled flow as browser-local with no training use", () => {
    expect(
      createLocalPrivacyDiagnostics({
        sourceHash: "sha256:artwork",
        storageBackend: "indexeddb",
        voicePresent: true,
        microphoneStatus: "idle",
        exportFormat: "image/png",
      }),
    ).toMatchObject({
      localOnly: true,
      network: { requests: 0, destinations: [] },
      artwork: {
        sourceHash: "sha256:artwork",
        immutableSource: true,
        visiblePixelContract: "originalTexture × visualMask",
        storage: "indexeddb",
      },
      voice: { amplitudeAnalysis: "browser-local", trainingUse: false },
      export: { destination: "local-download", guardianGateRequired: false },
      cloudProcessing: false,
      cloudSaving: false,
      publicSharing: false,
      researchContribution: false,
    });
  });
});

describe("local canvas export", () => {
  it("clips the immutable texture with mask alpha without drawing mask RGB", () => {
    const originalTexture = {} as CanvasImageSource;
    const visualMask = {} as CanvasImageSource;
    const draws: Array<[string, GlobalCompositeOperation]> = [];
    let operation: GlobalCompositeOperation = "source-over";
    const context = {
      canvas: { width: 320, height: 240 },
      imageSmoothingEnabled: false,
      get globalCompositeOperation() {
        return operation;
      },
      set globalCompositeOperation(value: GlobalCompositeOperation) {
        operation = value;
      },
      save() {},
      restore() {},
      setTransform() {},
      clearRect() {},
      drawImage(image: CanvasImageSource) {
        draws.push([image === originalTexture ? "texture" : "mask", operation]);
      },
    } as unknown as CanvasRenderingContext2D;

    drawOriginalTextureThroughVisualMask(context, {
      originalTexture,
      visualMask,
      width: 320,
      height: 240,
    });

    expect(draws).toEqual([
      ["texture", "source-over"],
      ["mask", "destination-in"],
    ]);
  });

  it("falls back to a fixed static PNG without a recorder", async () => {
    const rendered: Array<[number, number]> = [];
    const canvas = {
      width: 320,
      height: 240,
      toBlob(callback: BlobCallback, type?: string) {
        callback(new Blob(["png"], { type }));
      },
    };

    const result = await exportCanvasLocally(
      {
        canvas,
        sourceHash: "sha256:source",
        fileStem: "My Doodle!",
        renderFrame: (frame, timeMs) => {
          rendered.push([frame, timeMs]);
        },
      },
      { recorderFactory: null },
    );

    expect(rendered).toEqual([[0, 0]]);
    expect(result.kind).toBe("static");
    expect(result.fileName).toBe("My-Doodle.png");
    expect(result.manifest).toMatchObject({
      sourceHash: "sha256:source",
      sourcePixelContract: "originalTexture × visualMask",
      localOnly: true,
      networkRequests: 0,
      format: "image/png",
      frameCount: 1,
      fixedTimeline: true,
    });
  });

  it("renders a fixed WebM frame timeline when MediaRecorder is available", async () => {
    const rendered: Array<[number, number]> = [];
    const waits: number[] = [];
    let requestedFrames = 0;
    let stoppedTracks = 0;
    const stream = {
      getTracks: () => [{ stop: () => (stoppedTracks += 1) }],
      getVideoTracks: () => [{ requestFrame: () => (requestedFrames += 1) }],
    } as unknown as MediaStream;
    const recorder: CanvasExportRecorder = {
      mimeType: "video/webm",
      state: "inactive",
      ondataavailable: null,
      onerror: null,
      onstop: null,
      start() {},
      stop() {
        this.ondataavailable?.({ data: new Blob(["webm"], { type: "video/webm" }) });
        this.onstop?.();
      },
    };
    const canvas = {
      width: 320,
      height: 240,
      toBlob() {},
      captureStream: () => stream,
    };

    const result = await exportCanvasLocally(
      {
        canvas,
        sourceHash: "sha256:source",
        durationMs: 1_000,
        framesPerSecond: 2,
        renderFrame: (frame, timeMs) => {
          rendered.push([frame, timeMs]);
        },
      },
      {
        recorderFactory: {
          isTypeSupported: (mimeType) => mimeType === "video/webm",
          create: () => recorder,
        },
        wait: async (durationMs) => {
          waits.push(durationMs);
        },
      },
    );

    expect(rendered).toEqual([
      [0, 0],
      [1, 500],
    ]);
    expect(waits).toEqual([500, 500]);
    expect(requestedFrames).toBe(2);
    expect(stoppedTracks).toBe(1);
    expect(result.kind).toBe("video");
    expect(result.manifest).toMatchObject({
      format: "video/webm",
      frameCount: 2,
      framesPerSecond: 2,
      durationMs: 1_000,
      networkRequests: 0,
    });
  });
});
