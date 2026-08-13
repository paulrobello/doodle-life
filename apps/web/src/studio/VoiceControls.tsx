import { type CSSProperties, useEffect, useId, useRef, useState } from "react";

import {
  type AmplitudeEnvelope,
  analyzeBlobAmplitude,
  beginVoiceRecording,
  type CapturedVoice,
  cancelVoiceRecording,
  finishVoiceRecording,
  setVoicePlayback,
  VoiceCapture,
  type VoiceCaptureStatus,
  type VoiceRecording,
  type VoiceSessionState,
} from "../local/voice";
import type { MouthExpression } from "../renderer/stageModel";
import { MouthExpressionControls } from "./StudioControls";

export type VoiceControlStatus =
  | "idle"
  | "requesting-permission"
  | "recording"
  | "stopping"
  | "analyzing"
  | "permission-denied"
  | "error";

export interface VoiceCaptureController {
  readonly status: VoiceCaptureStatus;
  start(): Promise<void>;
  stop(): Promise<CapturedVoice>;
  cancel(): void;
}

export interface VoiceAudioPlayer {
  currentTime: number;
  onended: ((event: Event) => void) | null;
  play(): Promise<void>;
  pause(): void;
}

export interface VoiceControlDependencies {
  readonly createCapture: () => VoiceCaptureController;
  readonly analyzeAmplitude: (blob: Blob) => Promise<AmplitudeEnvelope>;
  readonly createAudio: (sourceUrl: string) => VoiceAudioPlayer;
  readonly createObjectUrl: (blob: Blob) => string;
  readonly revokeObjectUrl: (sourceUrl: string) => void;
}

export type VoiceExpression = "rest" | "happy";

export interface VoiceControlsProps {
  readonly value: VoiceSessionState;
  readonly onChange: (next: VoiceSessionState) => void;
  readonly onDeleteRequest: (recording: VoiceRecording) => void;
  readonly onContinue: () => void;
  readonly onExpressionChange: (expression: VoiceExpression) => void;
  readonly mouthExpression: MouthExpression;
  readonly mouthAvailable: boolean;
  readonly onMouthExpressionChange: (expression: MouthExpression) => void;
  readonly onPlaybackTimeChange?: (playbackTimeMs: number) => void;
  readonly notice?: string;
  readonly dependencies?: VoiceControlDependencies;
  readonly className?: string;
}

const BROWSER_DEPENDENCIES: VoiceControlDependencies = {
  createCapture: () => new VoiceCapture(),
  analyzeAmplitude: (blob) => analyzeBlobAmplitude(blob),
  createAudio: (sourceUrl) => new Audio(sourceUrl),
  createObjectUrl: (blob) => URL.createObjectURL(blob),
  revokeObjectUrl: (sourceUrl) => URL.revokeObjectURL(sourceUrl),
};

const AMPLITUDE_BAR_COUNT = 32;
const AMPLITUDE_BAR_IDS = Array.from(
  { length: AMPLITUDE_BAR_COUNT },
  (_, index) => `voice-amplitude-${index + 1}`,
);
const QUIET_BAR_IDS = Array.from({ length: 16 }, (_, index) => `voice-quiet-${index + 1}`);

export function deterministicAmplitudeBars(
  envelope: AmplitudeEnvelope,
  barCount = AMPLITUDE_BAR_COUNT,
): readonly number[] {
  if (!Number.isInteger(barCount) || barCount <= 0) {
    throw new RangeError("Amplitude bar count must be a positive integer");
  }
  if (envelope.values.length === 0) {
    return Array.from({ length: barCount }, () => 0);
  }

  return Array.from({ length: barCount }, (_, barIndex) => {
    const start = Math.floor((barIndex * envelope.values.length) / barCount);
    const end = Math.max(
      start + 1,
      Math.floor(((barIndex + 1) * envelope.values.length) / barCount),
    );
    let peak = 0;
    for (let valueIndex = start; valueIndex < end; valueIndex += 1) {
      peak = Math.max(peak, envelope.values[Math.min(valueIndex, envelope.values.length - 1)] ?? 0);
    }
    return Math.min(1, Math.max(0, peak));
  });
}

export function formatVoiceDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function operationCopy(
  operation: VoiceControlStatus,
  value: VoiceSessionState,
): { readonly title: string; readonly detail: string } {
  switch (operation) {
    case "requesting-permission":
      return {
        title: "Waiting for microphone permission",
        detail: "Choose Allow to begin recording.",
      };
    case "recording":
      return { title: "Recording now", detail: "Speak, sing, make a sound—then press Stop." };
    case "stopping":
      return { title: "Finishing your take", detail: "Closing the microphone safely…" };
    case "analyzing":
      return { title: "Making movement bars", detail: "Amplitude is analyzed in this browser." };
    case "permission-denied":
      return {
        title: "Microphone permission was not granted",
        detail: "Nothing was recorded. You can try Record again when ready.",
      };
    case "error":
      return {
        title: "That take did not finish",
        detail: "Your previous take is still safe. Try recording again.",
      };
    case "idle":
      if (value.status === "ready") {
        return {
          title: "Voice take ready",
          detail: `${formatVoiceDuration(value.recording.durationMs)} · saved only in this project`,
        };
      }
      if (value.status === "recording") {
        return {
          title: "Recording session unavailable",
          detail: "Return to the recording control that started this take.",
        };
      }
      return {
        title: "Microphone is off",
        detail: "Permission appears only after you press Record.",
      };
  }
}

function isPermissionDenied(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "NotAllowedError" || error.name === "SecurityError")
  );
}

export function VoiceControls({
  value,
  onChange,
  onDeleteRequest,
  onContinue,
  onExpressionChange,
  mouthExpression,
  mouthAvailable,
  onMouthExpressionChange,
  onPlaybackTimeChange,
  notice,
  dependencies = BROWSER_DEPENDENCIES,
  className = "",
}: VoiceControlsProps) {
  const titleId = useId();
  const captureRef = useRef<VoiceCaptureController | null>(null);
  const audioRef = useRef<VoiceAudioPlayer | null>(null);
  const operationRef = useRef<VoiceControlStatus>("idle");
  const mountedRef = useRef(false);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const [operation, setOperation] = useState<VoiceControlStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [expression, setExpression] = useState<VoiceExpression>("rest");
  valueRef.current = value;
  onChangeRef.current = onChange;

  const updateOperation = (next: VoiceControlStatus): void => {
    operationRef.current = next;
    setOperation(next);
  };

  const emit = (next: VoiceSessionState): void => {
    valueRef.current = next;
    onChangeRef.current(next);
  };

  const recordingBlob = value.status === "ready" ? value.recording.blob : null;

  useEffect(() => {
    if (recordingBlob === null) {
      audioRef.current = null;
      return;
    }

    const sourceUrl = dependencies.createObjectUrl(recordingBlob);
    const audio = dependencies.createAudio(sourceUrl);
    audio.onended = () => {
      onPlaybackTimeChange?.(0);
      const next = setVoicePlayback(valueRef.current, "stopped");
      valueRef.current = next;
      onChangeRef.current(next);
    };
    audioRef.current = audio;

    return () => {
      audio.onended = null;
      audio.pause();
      if (audioRef.current === audio) {
        audioRef.current = null;
      }
      dependencies.revokeObjectUrl(sourceUrl);
    };
  }, [dependencies, onPlaybackTimeChange, recordingBlob]);

  useEffect(() => {
    if (
      onPlaybackTimeChange === undefined ||
      value.status !== "ready" ||
      value.playback !== "playing"
    ) {
      return;
    }
    let frameId = 0;
    const updatePlaybackTime = (): void => {
      const audio = audioRef.current;
      if (audio !== null) {
        onPlaybackTimeChange(audio.currentTime * 1_000);
      }
      frameId = requestAnimationFrame(updatePlaybackTime);
    };
    frameId = requestAnimationFrame(updatePlaybackTime);
    return () => cancelAnimationFrame(frameId);
  }, [onPlaybackTimeChange, value]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const capture = captureRef.current;
      captureRef.current = null;
      capture?.cancel();
    };
  }, []);

  const startRecording = async (): Promise<void> => {
    if (captureRef.current !== null) {
      return;
    }

    audioRef.current?.pause();
    onPlaybackTimeChange?.(0);
    const recordingState = beginVoiceRecording(valueRef.current);
    emit(recordingState);
    setErrorMessage(null);
    updateOperation("requesting-permission");

    const capture = dependencies.createCapture();
    captureRef.current = capture;
    try {
      // VoiceCapture.start is intentionally reached only from this explicit user action.
      await capture.start();
      if (!mountedRef.current || captureRef.current !== capture) {
        capture.cancel();
        return;
      }
      updateOperation("recording");
    } catch (error) {
      if (!mountedRef.current || captureRef.current !== capture) {
        return;
      }
      captureRef.current = null;
      emit(cancelVoiceRecording(valueRef.current));
      updateOperation(isPermissionDenied(error) ? "permission-denied" : "error");
      setErrorMessage(error instanceof Error ? error.message : "Microphone capture failed");
    }
  };

  const stopRecording = async (): Promise<void> => {
    const capture = captureRef.current;
    if (capture === null || capture.status !== "recording") {
      return;
    }

    updateOperation("stopping");
    setErrorMessage(null);
    try {
      const captured = await capture.stop();
      if (!mountedRef.current || captureRef.current !== capture) {
        return;
      }
      updateOperation("analyzing");
      const envelope = await dependencies.analyzeAmplitude(captured.blob);
      if (!mountedRef.current || captureRef.current !== capture) {
        return;
      }
      const recording: VoiceRecording = { ...captured, envelope };
      emit(finishVoiceRecording(valueRef.current, recording));
      updateOperation("idle");
    } catch (error) {
      if (!mountedRef.current || captureRef.current !== capture) {
        return;
      }
      emit(cancelVoiceRecording(valueRef.current));
      updateOperation("error");
      setErrorMessage(error instanceof Error ? error.message : "Voice processing failed");
    } finally {
      if (captureRef.current === capture) {
        captureRef.current = null;
      }
    }
  };

  const togglePlayback = async (): Promise<void> => {
    const current = valueRef.current;
    const audio = audioRef.current;
    if (current.status !== "ready" || audio === null) {
      return;
    }

    setErrorMessage(null);
    if (current.playback === "playing") {
      audio.pause();
      emit(setVoicePlayback(current, "paused"));
      updateOperation("idle");
      return;
    }

    if (current.playback === "stopped") {
      audio.currentTime = 0;
      onPlaybackTimeChange?.(0);
    }
    try {
      await audio.play();
      emit(setVoicePlayback(current, "playing"));
      updateOperation("idle");
    } catch (error) {
      updateOperation("error");
      setErrorMessage(error instanceof Error ? error.message : "Voice playback failed");
    }
  };

  const chooseExpression = (next: VoiceExpression): void => {
    setExpression(next);
    onExpressionChange(next);
  };

  const leaveWorkspace = (): void => {
    const capture = captureRef.current;
    if (capture !== null) {
      captureRef.current = null;
      capture.cancel();
      emit(cancelVoiceRecording(valueRef.current));
      updateOperation("idle");
    }
    const current = valueRef.current;
    if (current.status === "ready" && current.playback !== "stopped") {
      audioRef.current?.pause();
      onPlaybackTimeChange?.(0);
      emit(setVoicePlayback(current, "stopped"));
    }
    onContinue();
  };

  const copy = operationCopy(operation, value);
  const classes = ["voice-controls", className].filter(Boolean).join(" ");
  const isBusy =
    operation === "requesting-permission" || operation === "stopping" || operation === "analyzing";
  const amplitudeBars =
    value.status === "ready" ? deterministicAmplitudeBars(value.recording.envelope) : [];

  return (
    <section className={classes} aria-labelledby={titleId}>
      <header className="voice-controls__heading">
        <button className="voice-controls__back" type="button" onClick={leaveWorkspace}>
          <span aria-hidden="true">←</span>
          <span className="sr-only">Back to the animated studio</span>
        </button>
        <h2 id={titleId}>Make them talk</h2>
        <button className="voice-controls__close" type="button" onClick={leaveWorkspace}>
          <span aria-hidden="true">×</span>
          <span className="sr-only">Close voice step</span>
        </button>
      </header>

      <fieldset className="voice-expressions">
        <legend>Preview motion</legend>
        <div className="voice-expressions__choices">
          <button
            className="voice-expression"
            type="button"
            aria-label="Rest preview motion"
            aria-pressed={expression === "rest"}
            onClick={() => chooseExpression("rest")}
          >
            <span className="voice-expression__portrait" data-expression="rest" aria-hidden="true">
              <span className="voice-expression__eyes" />
              <span className="voice-expression__mouth" />
            </span>
            <span>Rest</span>
          </button>
          <button
            className="voice-expression"
            type="button"
            aria-label="Happy preview motion"
            aria-pressed={expression === "happy"}
            onClick={() => chooseExpression("happy")}
          >
            <span className="voice-expression__portrait" data-expression="happy" aria-hidden="true">
              <span className="voice-expression__eyes" />
              <span className="voice-expression__mouth" />
            </span>
            <span>Happy</span>
          </button>
        </div>
      </fieldset>

      <div className="voice-mouth-expressions">
        <MouthExpressionControls
          expression={mouthExpression}
          disabled={!mouthAvailable}
          onExpressionChange={onMouthExpressionChange}
        />
      </div>

      <p className="voice-controls__prompt">
        Use your real voice. Your character moves with the sound.
      </p>

      <div className="voice-take">
        {value.status === "ready" ? (
          <button
            className="voice-take__play"
            type="button"
            disabled={isBusy}
            aria-label={value.playback === "playing" ? "Pause voice" : "Play voice"}
            onClick={() => void togglePlayback()}
          >
            <span aria-hidden="true">{value.playback === "playing" ? "Ⅱ" : "▶"}</span>
            <span className="sr-only">{value.playback === "playing" ? "Pause" : "Play"}</span>
          </button>
        ) : (
          <span className="voice-take__record-dot" aria-hidden="true">
            ●
          </span>
        )}

        <div className="voice-take__timeline">
          {value.status === "ready" ? (
            <div
              className="voice-waveform"
              role="img"
              aria-label={`Deterministic local amplitude envelope, peak ${Math.round(value.recording.envelope.peak * 100)} percent`}
            >
              {AMPLITUDE_BAR_IDS.map((barId, index) => {
                const level = amplitudeBars[index] ?? 0;
                return (
                  <span
                    key={barId}
                    className="voice-waveform__bar"
                    style={
                      {
                        "--voice-level": level,
                        height: `${Math.round(12 + level * 88)}%`,
                      } as CSSProperties
                    }
                  />
                );
              })}
            </div>
          ) : (
            <div className="voice-waveform voice-waveform--quiet" aria-hidden="true">
              {QUIET_BAR_IDS.map((barId) => (
                <span key={barId} className="voice-waveform__bar" />
              ))}
            </div>
          )}

          <div className="voice-take__timing" aria-hidden={value.status !== "ready"}>
            <strong>
              {value.status === "ready" ? formatVoiceDuration(value.recording.durationMs) : "0:00"}{" "}
              kept
            </strong>
            <span>
              {value.status === "ready" ? formatVoiceDuration(value.recording.durationMs) : "0:00"}{" "}
              take
            </span>
          </div>
        </div>
      </div>

      <div className="voice-status" data-status={operation} role="status" aria-live="polite">
        <span className="voice-status__light" aria-hidden="true" />
        <span>
          <strong>{copy.title}</strong>
          <small>{errorMessage ?? copy.detail}</small>
        </span>
      </div>

      {notice === undefined ? null : (
        <p className="voice-workspace__notice" role="status">
          {notice}
        </p>
      )}

      <div className="voice-actions">
        {operation === "recording" ? (
          <button
            className="voice-action voice-action--stop"
            type="button"
            onClick={() => void stopRecording()}
          >
            <span aria-hidden="true">■</span> Stop recording
          </button>
        ) : null}

        {value.status === "empty" && operation !== "recording" ? (
          <button
            className="voice-action voice-action--record"
            type="button"
            disabled={isBusy}
            onClick={() => void startRecording()}
          >
            <span aria-hidden="true">●</span> Record voice
          </button>
        ) : null}

        {value.status === "ready" ? (
          <>
            <button
              className="voice-action voice-action--rerecord"
              type="button"
              disabled={isBusy}
              onClick={() => void startRecording()}
            >
              <span aria-hidden="true">↺</span> Record again
            </button>
            <button
              className="voice-action voice-action--delete"
              type="button"
              disabled={isBusy}
              onClick={() => onDeleteRequest(value.recording)}
            >
              <span aria-hidden="true">×</span> Remove voice
            </button>
          </>
        ) : null}
      </div>

      <p className="voice-privacy-note">
        <span aria-hidden="true">✦</span> Amplitude is analyzed locally for movement. Voice is never
        training data or sent for speech recognition.
      </p>

      <button className="voice-continue" type="button" onClick={leaveWorkspace}>
        Continue
      </button>
    </section>
  );
}
