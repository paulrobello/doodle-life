export interface DecodedPcm {
  readonly sampleRate: number;
  readonly channels: readonly Float32Array[];
}

export interface AmplitudeEnvelope {
  readonly sampleRate: number;
  readonly windowSize: number;
  readonly windowDurationMs: number;
  readonly values: readonly number[];
  readonly peak: number;
}

export interface AmplitudeAnalysisOptions {
  readonly windowDurationMs?: number;
  readonly precision?: number;
}

export function sampleAmplitudeEnvelope(
  envelope: AmplitudeEnvelope,
  playbackTimeMs: number,
): number {
  if (
    envelope.values.length === 0 ||
    envelope.peak <= 0 ||
    !Number.isFinite(playbackTimeMs) ||
    playbackTimeMs < 0
  ) {
    return 0;
  }
  const windowDurationMs = Math.max(1, envelope.windowDurationMs);
  const windowPosition = playbackTimeMs / windowDurationMs;
  const startIndex = Math.floor(windowPosition);
  if (startIndex >= envelope.values.length) {
    return 0;
  }
  const endIndex = Math.min(startIndex + 1, envelope.values.length - 1);
  const progress = windowPosition - startIndex;
  const start = envelope.values[startIndex] ?? 0;
  const end = envelope.values[endIndex] ?? start;
  const interpolated = start + (end - start) * progress;
  const noiseFloor = envelope.peak * 0.06;
  const speechRange = Math.max(0.02, envelope.peak * 0.72);
  return Math.max(0, Math.min(1, (interpolated - noiseFloor) / speechRange));
}

export type AudioBlobDecoder = (blob: Blob) => Promise<DecodedPcm>;

const DEFAULT_WINDOW_DURATION_MS = 50;
const DEFAULT_PRECISION = 6;

function rounded(value: number, precision: number): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

export function analyzePcmAmplitude(
  pcm: DecodedPcm,
  options: AmplitudeAnalysisOptions = {},
): AmplitudeEnvelope {
  const windowDurationMs = options.windowDurationMs ?? DEFAULT_WINDOW_DURATION_MS;
  const precision = options.precision ?? DEFAULT_PRECISION;

  if (!Number.isFinite(pcm.sampleRate) || pcm.sampleRate <= 0) {
    throw new Error("PCM sample rate must be positive");
  }
  if (!Number.isFinite(windowDurationMs) || windowDurationMs <= 0) {
    throw new Error("Amplitude window duration must be positive");
  }
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) {
    throw new Error("Amplitude precision must be an integer from 0 through 12");
  }

  const sampleCount = pcm.channels[0]?.length ?? 0;
  if (pcm.channels.some((channel) => channel.length !== sampleCount)) {
    throw new Error("PCM channels must contain the same number of samples");
  }

  const windowSize = Math.max(1, Math.round((pcm.sampleRate * windowDurationMs) / 1000));
  const values: number[] = [];

  for (let windowStart = 0; windowStart < sampleCount; windowStart += windowSize) {
    const windowEnd = Math.min(sampleCount, windowStart + windowSize);
    let squaredTotal = 0;
    let valueCount = 0;

    for (const channel of pcm.channels) {
      for (let sampleIndex = windowStart; sampleIndex < windowEnd; sampleIndex += 1) {
        const sample = channel[sampleIndex] ?? 0;
        squaredTotal += sample * sample;
        valueCount += 1;
      }
    }

    const rootMeanSquare = valueCount === 0 ? 0 : Math.sqrt(squaredTotal / valueCount);
    values.push(rounded(Math.min(1, rootMeanSquare), precision));
  }

  return {
    sampleRate: pcm.sampleRate,
    windowSize,
    windowDurationMs,
    values,
    peak: values.length === 0 ? 0 : Math.max(...values),
  };
}

export async function decodeAudioBlobWithWebAudio(blob: Blob): Promise<DecodedPcm> {
  const browserGlobal = globalThis as typeof globalThis & {
    webkitAudioContext?: typeof AudioContext;
  };
  const AudioContextConstructor = globalThis.AudioContext ?? browserGlobal.webkitAudioContext;
  if (AudioContextConstructor === undefined) {
    throw new Error("Web Audio decoding is unavailable in this browser");
  }

  const context = new AudioContextConstructor();
  try {
    const audioBuffer = await context.decodeAudioData(await blob.arrayBuffer());
    const channels = Array.from({ length: audioBuffer.numberOfChannels }, (_, channelIndex) =>
      audioBuffer.getChannelData(channelIndex).slice(),
    );
    return { sampleRate: audioBuffer.sampleRate, channels };
  } finally {
    await context.close();
  }
}

export async function analyzeBlobAmplitude(
  blob: Blob,
  options: AmplitudeAnalysisOptions = {},
  decode: AudioBlobDecoder = decodeAudioBlobWithWebAudio,
): Promise<AmplitudeEnvelope> {
  return analyzePcmAmplitude(await decode(blob), options);
}

export interface VoiceMediaStreamTrack {
  stop(): void;
}

export interface VoiceMediaStream {
  getTracks(): readonly VoiceMediaStreamTrack[];
}

export interface VoiceRecorderDataEvent {
  readonly data: Blob;
}

export interface VoiceRecorderErrorEvent {
  readonly error?: Error;
}

export interface VoiceMediaRecorder {
  readonly mimeType: string;
  readonly state: string;
  ondataavailable: ((event: VoiceRecorderDataEvent) => void) | null;
  onerror: ((event: VoiceRecorderErrorEvent) => void) | null;
  onstop: (() => void) | null;
  start(): void;
  stop(): void;
}

export interface VoiceCaptureDependencies {
  readonly getUserMedia: (constraints: MediaStreamConstraints) => Promise<VoiceMediaStream>;
  readonly createMediaRecorder: (stream: VoiceMediaStream) => VoiceMediaRecorder;
  readonly now: () => number;
}

export interface CapturedVoice {
  readonly blob: Blob;
  readonly durationMs: number;
  readonly recordedAt: number;
}

export type VoiceCaptureStatus = "idle" | "requesting-permission" | "recording" | "stopping";

const AUDIO_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/webm",
  "audio/mp4",
] as const;

function createBrowserVoiceCaptureDependencies(): VoiceCaptureDependencies {
  return {
    getUserMedia: async (constraints) => {
      if (globalThis.navigator?.mediaDevices?.getUserMedia === undefined) {
        throw new Error("Microphone capture is unavailable in this browser");
      }
      return globalThis.navigator.mediaDevices.getUserMedia(constraints);
    },
    createMediaRecorder: (stream) => {
      if (globalThis.MediaRecorder === undefined) {
        throw new Error("MediaRecorder is unavailable in this browser");
      }
      const mimeType = AUDIO_MIME_TYPES.find((candidate) =>
        globalThis.MediaRecorder.isTypeSupported(candidate),
      );
      const options = mimeType === undefined ? undefined : { mimeType };
      return new globalThis.MediaRecorder(stream as MediaStream, options) as VoiceMediaRecorder;
    },
    now: () => Date.now(),
  };
}

export class VoiceCapture {
  private readonly dependencies: VoiceCaptureDependencies;
  private captureStatus: VoiceCaptureStatus = "idle";
  private recorder: VoiceMediaRecorder | null = null;
  private stream: VoiceMediaStream | null = null;
  private recordingStartedAt = 0;
  private completion: Promise<CapturedVoice> | null = null;
  private cancellationRequested = false;

  constructor(dependencies: VoiceCaptureDependencies = createBrowserVoiceCaptureDependencies()) {
    this.dependencies = dependencies;
  }

  get status(): VoiceCaptureStatus {
    return this.captureStatus;
  }

  async start(): Promise<void> {
    if (this.captureStatus !== "idle") {
      throw new Error("Voice capture is already active");
    }

    this.captureStatus = "requesting-permission";
    this.cancellationRequested = false;
    let stream: VoiceMediaStream | null = null;
    try {
      // This explicit start path is the only place microphone permission may be requested.
      stream = await this.dependencies.getUserMedia({ audio: true, video: false });
      if (this.cancellationRequested) {
        stream.getTracks().forEach((track) => {
          track.stop();
        });
        stream = null;
        this.finishCapture();
        throw new DOMException("Voice capture was cancelled", "AbortError");
      }
      const recorder = this.dependencies.createMediaRecorder(stream);
      const chunks: Blob[] = [];
      this.stream = stream;
      this.recorder = recorder;
      this.recordingStartedAt = this.dependencies.now();

      this.completion = new Promise((resolve, reject) => {
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) {
            chunks.push(event.data);
          }
        };
        recorder.onerror = (event) => {
          this.finishCapture();
          reject(event.error ?? new Error("Voice capture failed"));
        };
        recorder.onstop = () => {
          const stoppedAt = this.dependencies.now();
          const mimeType = recorder.mimeType || chunks[0]?.type || "audio/webm";
          const result: CapturedVoice = {
            blob: new Blob(chunks, { type: mimeType }),
            durationMs: Math.max(0, Math.round(stoppedAt - this.recordingStartedAt)),
            recordedAt: Math.round(stoppedAt),
          };
          this.finishCapture();
          resolve(result);
        };
      });

      recorder.start();
      this.captureStatus = "recording";
    } catch (error) {
      if (this.stream === null) {
        stream?.getTracks().forEach((track) => {
          track.stop();
        });
      }
      this.finishCapture();
      throw error;
    }
  }

  async stop(): Promise<CapturedVoice> {
    if (this.captureStatus !== "recording" || this.recorder === null || this.completion === null) {
      throw new Error("Voice capture is not recording");
    }

    this.captureStatus = "stopping";
    const completion = this.completion;
    try {
      this.recorder.stop();
    } catch (error) {
      this.finishCapture();
      throw error;
    }
    return completion;
  }

  cancel(): void {
    this.cancellationRequested = true;
    if (this.captureStatus !== "recording" || this.recorder === null) {
      return;
    }
    try {
      this.captureStatus = "stopping";
      this.recorder.stop();
    } catch {
      this.finishCapture();
    }
  }

  private finishCapture(): void {
    this.stream?.getTracks().forEach((track) => {
      track.stop();
    });
    this.stream = null;
    this.recorder = null;
    this.completion = null;
    this.captureStatus = "idle";
  }
}

export interface VoiceRecording extends CapturedVoice {
  readonly envelope: AmplitudeEnvelope;
}

export type VoicePlaybackState = "stopped" | "playing" | "paused";

export type VoiceSessionState =
  | { readonly status: "empty" }
  | { readonly status: "recording"; readonly previous?: VoiceRecording }
  | {
      readonly status: "ready";
      readonly recording: VoiceRecording;
      readonly playback: VoicePlaybackState;
    };

export const EMPTY_VOICE_SESSION: VoiceSessionState = Object.freeze({ status: "empty" });

export function beginVoiceRecording(state: VoiceSessionState): VoiceSessionState {
  if (state.status === "recording") {
    return state;
  }
  return {
    status: "recording",
    previous: state.status === "ready" ? state.recording : undefined,
  };
}

export function finishVoiceRecording(
  state: VoiceSessionState,
  recording: VoiceRecording,
): VoiceSessionState {
  if (state.status !== "recording") {
    throw new Error("A voice recording can only finish from the recording state");
  }
  return { status: "ready", recording, playback: "stopped" };
}

export function cancelVoiceRecording(state: VoiceSessionState): VoiceSessionState {
  if (state.status !== "recording") {
    return state;
  }
  return state.previous === undefined
    ? EMPTY_VOICE_SESSION
    : { status: "ready", recording: state.previous, playback: "stopped" };
}

export function setVoicePlayback(
  state: VoiceSessionState,
  playback: VoicePlaybackState,
): VoiceSessionState {
  if (state.status !== "ready") {
    return state;
  }
  return { ...state, playback };
}

export function deleteVoiceRecording(): VoiceSessionState {
  return EMPTY_VOICE_SESSION;
}
