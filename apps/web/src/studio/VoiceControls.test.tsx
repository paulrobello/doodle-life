import { act, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  type AmplitudeEnvelope,
  EMPTY_VOICE_SESSION,
  type VoiceCaptureStatus,
  type VoiceRecording,
  type VoiceSessionState,
} from "../local/voice";
import {
  deterministicAmplitudeBars,
  formatVoiceDuration,
  type VoiceAudioPlayer,
  type VoiceCaptureController,
  type VoiceControlDependencies,
  VoiceControls,
} from "./VoiceControls";

const ENVELOPE: AmplitudeEnvelope = {
  sampleRate: 20,
  windowSize: 1,
  windowDurationMs: 50,
  values: [0, 0.25, 0.5, 1],
  peak: 1,
};

const RECORDING: VoiceRecording = {
  blob: new Blob(["child voice"], { type: "audio/webm" }),
  durationMs: 2_450,
  recordedAt: 12_000,
  envelope: ENVELOPE,
};

interface TestRig {
  readonly dependencies: VoiceControlDependencies;
  readonly captureStart: ReturnType<typeof vi.fn>;
  readonly captureStop: ReturnType<typeof vi.fn>;
  readonly captureCancel: ReturnType<typeof vi.fn>;
  readonly analyzeAmplitude: ReturnType<typeof vi.fn>;
  readonly audio: VoiceAudioPlayer;
  readonly play: ReturnType<typeof vi.fn>;
  readonly pause: ReturnType<typeof vi.fn>;
}

function createTestRig(): TestRig {
  let captureStatus: VoiceCaptureStatus = "idle";
  const captureStart = vi.fn(async () => {
    captureStatus = "recording";
  });
  const captureStop = vi.fn(async () => {
    captureStatus = "idle";
    return {
      blob: RECORDING.blob,
      durationMs: RECORDING.durationMs,
      recordedAt: RECORDING.recordedAt,
    };
  });
  const captureCancel = vi.fn(() => {
    captureStatus = "idle";
  });
  const capture: VoiceCaptureController = {
    get status() {
      return captureStatus;
    },
    start: captureStart,
    stop: captureStop,
    cancel: captureCancel,
  };
  const play = vi.fn(async () => undefined);
  const pause = vi.fn();
  const audio: VoiceAudioPlayer = { currentTime: 0, onended: null, play, pause };
  const analyzeAmplitude = vi.fn(async () => ENVELOPE);
  const dependencies: VoiceControlDependencies = {
    createCapture: vi.fn(() => capture),
    analyzeAmplitude,
    createAudio: vi.fn(() => audio),
    createObjectUrl: vi.fn(() => "blob:test-voice"),
    revokeObjectUrl: vi.fn(),
  };
  return {
    dependencies,
    captureStart,
    captureStop,
    captureCancel,
    analyzeAmplitude,
    audio,
    play,
    pause,
  };
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find((candidate) =>
    candidate.textContent?.includes(label),
  );
  if (!(match instanceof HTMLButtonElement)) {
    throw new Error(`Could not find button containing ${label}`);
  }
  return match;
}

function ControlledVoice({
  initial,
  dependencies,
  onState,
  onDeleteRequest,
  onContinue,
  onExpressionChange,
}: {
  readonly initial: VoiceSessionState;
  readonly dependencies: VoiceControlDependencies;
  readonly onState: (state: VoiceSessionState) => void;
  readonly onDeleteRequest: (recording: VoiceRecording) => void;
  readonly onContinue: () => void;
  readonly onExpressionChange: (expression: "rest" | "happy") => void;
}) {
  const [voice, setVoice] = useState(initial);
  return (
    <VoiceControls
      value={voice}
      dependencies={dependencies}
      onChange={(next) => {
        onState(next);
        setVoice(next);
      }}
      onDeleteRequest={onDeleteRequest}
      onContinue={onContinue}
      onExpressionChange={onExpressionChange}
      mouthExpression="neutral"
      mouthAvailable={true}
      onMouthExpressionChange={() => undefined}
    />
  );
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeAll(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  if (root !== null) {
    await act(async () => root?.unmount());
  }
  container?.remove();
  root = null;
  container = null;
});

async function renderControlledVoice(
  initial: VoiceSessionState,
  rig: TestRig,
  onState: (state: VoiceSessionState) => void,
  onDeleteRequest = vi.fn(),
  onContinue = vi.fn(),
  onExpressionChange = vi.fn(),
): Promise<HTMLDivElement> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <ControlledVoice
        initial={initial}
        dependencies={rig.dependencies}
        onState={onState}
        onDeleteRequest={onDeleteRequest}
        onContinue={onContinue}
        onExpressionChange={onExpressionChange}
      />,
    );
  });
  return container;
}

describe("VoiceControls", () => {
  it("presents the focused talk workspace and changes the preview expression", async () => {
    const rig = createTestRig();
    const onExpressionChange = vi.fn();
    const view = await renderControlledVoice(
      EMPTY_VOICE_SESSION,
      rig,
      () => undefined,
      vi.fn(),
      vi.fn(),
      onExpressionChange,
    );

    expect(view.querySelector("h2")?.textContent).toBe("Make them talk");
    expect(view.textContent).toContain("Preview motion");
    expect(view.textContent).toContain("Mouth expression");
    expect(button(view, "Rest").getAttribute("aria-pressed")).toBe("true");
    expect(button(view, "Happy").getAttribute("aria-pressed")).toBe("false");

    await act(async () => button(view, "Happy").click());

    expect(button(view, "Happy").getAttribute("aria-pressed")).toBe("true");
    expect(onExpressionChange).toHaveBeenCalledWith("happy");
  });

  it("keeps an explicit recording alive through React Strict Mode effect checks", async () => {
    const rig = createTestRig();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <StrictMode>
          <ControlledVoice
            initial={EMPTY_VOICE_SESSION}
            dependencies={rig.dependencies}
            onState={() => undefined}
            onDeleteRequest={() => undefined}
            onContinue={() => undefined}
            onExpressionChange={() => undefined}
          />
        </StrictMode>,
      );
    });

    await act(async () => {
      button(container as HTMLDivElement, "Record voice").click();
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Recording now");
    expect(rig.captureStart).toHaveBeenCalledTimes(1);
    expect(rig.captureStop).not.toHaveBeenCalled();
  });

  it("never creates or starts capture before the explicit Record action", async () => {
    const rig = createTestRig();
    let current: VoiceSessionState = EMPTY_VOICE_SESSION;
    const view = await renderControlledVoice(EMPTY_VOICE_SESSION, rig, (next) => {
      current = next;
    });

    expect(rig.dependencies.createCapture).not.toHaveBeenCalled();
    expect(rig.captureStart).not.toHaveBeenCalled();
    expect(view.textContent).toContain("Permission appears only after you press Record");

    await act(async () => {
      button(view, "Record voice").click();
      await Promise.resolve();
    });

    expect(rig.dependencies.createCapture).toHaveBeenCalledTimes(1);
    expect(rig.captureStart).toHaveBeenCalledTimes(1);
    expect(current.status).toBe("recording");
    expect(view.textContent).toContain("Recording now");
  });

  it("cancels microphone capture when the controls unmount", async () => {
    const rig = createTestRig();
    const view = await renderControlledVoice(EMPTY_VOICE_SESSION, rig, () => undefined);

    await act(async () => {
      button(view, "Record voice").click();
      await Promise.resolve();
    });
    await act(async () => root?.unmount());
    root = null;

    expect(rig.captureCancel).toHaveBeenCalledTimes(1);
  });

  it("stops capture, analyzes amplitude locally, and emits a ready recording", async () => {
    const rig = createTestRig();
    let current: VoiceSessionState = EMPTY_VOICE_SESSION;
    const view = await renderControlledVoice(EMPTY_VOICE_SESSION, rig, (next) => {
      current = next;
    });

    await act(async () => {
      button(view, "Record voice").click();
      await Promise.resolve();
    });
    await act(async () => {
      button(view, "Stop recording").click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(rig.captureStop).toHaveBeenCalledTimes(1);
    expect(rig.analyzeAmplitude).toHaveBeenCalledWith(RECORDING.blob);
    expect(current).toMatchObject({ status: "ready", playback: "stopped" });
    expect(current.status === "ready" && current.recording.envelope).toBe(ENVELOPE);
    expect(view.querySelectorAll(".voice-waveform__bar")).toHaveLength(32);
    expect(view.textContent).toContain("Amplitude is analyzed locally");
  });

  it("plays, pauses, records again, removes, and continues without deleting state", async () => {
    const rig = createTestRig();
    const ready: VoiceSessionState = {
      status: "ready",
      recording: RECORDING,
      playback: "stopped",
    };
    let current = ready;
    const onDeleteRequest = vi.fn();
    const onContinue = vi.fn();
    const view = await renderControlledVoice(
      ready,
      rig,
      (next) => {
        current = next as typeof ready;
      },
      onDeleteRequest,
      onContinue,
    );

    expect(view.textContent).toContain("0:02 kept");
    expect(view.textContent).toContain("0:02 take");

    await act(async () => {
      button(view, "Play").click();
      await Promise.resolve();
    });
    expect(rig.play).toHaveBeenCalledTimes(1);
    expect(current.playback).toBe("playing");

    await act(async () => button(view, "Pause").click());
    expect(rig.pause).toHaveBeenCalled();
    expect(current.playback).toBe("paused");

    await act(async () => button(view, "Remove voice").click());
    expect(onDeleteRequest).toHaveBeenCalledWith(RECORDING);
    expect(current.status).toBe("ready");

    await act(async () => button(view, "Continue").click());
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(current.playback).toBe("stopped");

    await act(async () => {
      button(view, "Record again").click();
      await Promise.resolve();
    });
    expect(rig.captureStart).toHaveBeenCalledTimes(1);
    expect(current).toEqual({ status: "recording", previous: RECORDING });
  });

  it("moves playback to stopped when browser audio ends", async () => {
    const rig = createTestRig();
    let current: VoiceSessionState = {
      status: "ready",
      recording: RECORDING,
      playback: "playing",
    };
    await renderControlledVoice(current, rig, (next) => {
      current = next;
    });

    await act(async () => rig.audio.onended?.(new Event("ended")));

    expect(current).toMatchObject({ status: "ready", playback: "stopped" });
  });
});

describe("voice display helpers", () => {
  it("builds deterministic peak-preserving amplitude bars", () => {
    expect(deterministicAmplitudeBars(ENVELOPE, 4)).toEqual([0, 0.25, 0.5, 1]);
    expect(deterministicAmplitudeBars(ENVELOPE, 2)).toEqual([0.25, 1]);
    expect(deterministicAmplitudeBars({ ...ENVELOPE, values: [] }, 3)).toEqual([0, 0, 0]);
  });

  it("formats recorded duration consistently", () => {
    expect(formatVoiceDuration(2_450)).toBe("0:02");
    expect(formatVoiceDuration(61_000)).toBe("1:01");
  });
});
