export interface SourceOnlyFrame {
  readonly originalTexture: CanvasImageSource;
  readonly visualMask: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  readonly transform?: readonly [number, number, number, number, number, number];
}

export function drawOriginalTextureThroughVisualMask(
  context: CanvasRenderingContext2D,
  frame: SourceOnlyFrame,
): void {
  const transform = frame.transform ?? [1, 0, 0, 1, 0, 0];

  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  context.setTransform(...transform);
  context.imageSmoothingEnabled = true;
  context.globalCompositeOperation = "source-over";
  context.drawImage(frame.originalTexture, 0, 0, frame.width, frame.height);
  // destination-in changes alpha only; visible RGB remains sampled from the accepted texture.
  context.globalCompositeOperation = "destination-in";
  context.drawImage(frame.visualMask, 0, 0, frame.width, frame.height);
  context.restore();
}

export interface LocalExportCanvas {
  readonly width: number;
  readonly height: number;
  toBlob(callback: BlobCallback, type?: string, quality?: number): void;
  captureStream?(frameRate?: number): MediaStream;
}

export interface CanvasExportRecorder {
  readonly mimeType: string;
  readonly state: string;
  ondataavailable: ((event: { readonly data: Blob }) => void) | null;
  onerror: ((event: { readonly error?: Error }) => void) | null;
  onstop: (() => void) | null;
  start(): void;
  stop(): void;
}

export interface CanvasExportRecorderFactory {
  isTypeSupported(mimeType: string): boolean;
  create(stream: MediaStream, mimeType: string): CanvasExportRecorder;
}

export interface LocalCanvasExportOptions {
  readonly canvas: LocalExportCanvas;
  readonly sourceHash: string;
  readonly fileStem?: string;
  readonly durationMs?: number;
  readonly framesPerSecond?: number;
  readonly preferWebM?: boolean;
  readonly renderFrame: (frameIndex: number, timeMs: number) => void | Promise<void>;
}

export interface LocalCanvasExportDependencies {
  readonly recorderFactory?: CanvasExportRecorderFactory | null;
  readonly wait?: (durationMs: number) => Promise<void>;
}

export interface LocalExportManifest {
  readonly version: 1;
  readonly sourceHash: string;
  readonly sourcePixelContract: "originalTexture × visualMask";
  readonly localOnly: true;
  readonly networkRequests: 0;
  readonly format: "image/png" | "video/webm";
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  readonly framesPerSecond: number;
  readonly durationMs: number;
  readonly fixedTimeline: true;
  readonly encoder: "browser-png" | "browser-media-recorder";
}

export interface LocalCanvasExport {
  readonly kind: "static" | "video";
  readonly blob: Blob;
  readonly fileName: string;
  readonly manifest: LocalExportManifest;
}

const VIDEO_MIME_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"] as const;

function browserRecorderFactory(): CanvasExportRecorderFactory | null {
  if (globalThis.MediaRecorder === undefined) {
    return null;
  }
  return {
    isTypeSupported: (mimeType) => globalThis.MediaRecorder.isTypeSupported(mimeType),
    create: (stream, mimeType) =>
      new globalThis.MediaRecorder(stream, { mimeType }) as CanvasExportRecorder,
  };
}

function safeFileStem(fileStem: string | undefined): string {
  const normalized = (fileStem ?? "doodle-life")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized.length === 0 ? "doodle-life" : normalized;
}

function canvasToPng(canvas: LocalExportCanvas): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error("Canvas PNG export failed"));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

async function exportStatic(options: LocalCanvasExportOptions): Promise<LocalCanvasExport> {
  await options.renderFrame(0, 0);
  const blob = await canvasToPng(options.canvas);
  return {
    kind: "static",
    blob,
    fileName: `${safeFileStem(options.fileStem)}.png`,
    manifest: {
      version: 1,
      sourceHash: options.sourceHash,
      sourcePixelContract: "originalTexture × visualMask",
      localOnly: true,
      networkRequests: 0,
      format: "image/png",
      width: options.canvas.width,
      height: options.canvas.height,
      frameCount: 1,
      framesPerSecond: 0,
      durationMs: 0,
      fixedTimeline: true,
      encoder: "browser-png",
    },
  };
}

function stoppedRecording(recorder: CanvasExportRecorder): Promise<Blob> {
  const chunks: Blob[] = [];
  return new Promise((resolve, reject) => {
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data);
      }
    };
    recorder.onerror = (event) => reject(event.error ?? new Error("Canvas recording failed"));
    recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || "video/webm" }));
  });
}

async function exportWebM(
  options: LocalCanvasExportOptions,
  recorderFactory: CanvasExportRecorderFactory,
  mimeType: string,
  wait: (durationMs: number) => Promise<void>,
): Promise<LocalCanvasExport> {
  const framesPerSecond = options.framesPerSecond ?? 30;
  const durationMs = options.durationMs ?? 1_000;
  if (!Number.isFinite(framesPerSecond) || framesPerSecond <= 0) {
    throw new Error("Export frame rate must be positive");
  }
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error("Export duration must be positive");
  }

  const frameCount = Math.max(1, Math.round((framesPerSecond * durationMs) / 1000));
  const frameDurationMs = 1000 / framesPerSecond;
  const stream = options.canvas.captureStream?.(framesPerSecond);
  if (stream === undefined) {
    return exportStatic(options);
  }

  const recorder = recorderFactory.create(stream, mimeType);
  const completion = stoppedRecording(recorder);
  const videoTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;

  try {
    recorder.start();
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      const timeMs = frameIndex * frameDurationMs;
      await options.renderFrame(frameIndex, timeMs);
      videoTrack?.requestFrame();
      await wait(frameDurationMs);
    }
    recorder.stop();
    const blob = await completion;
    return {
      kind: "video",
      blob,
      fileName: `${safeFileStem(options.fileStem)}.webm`,
      manifest: {
        version: 1,
        sourceHash: options.sourceHash,
        sourcePixelContract: "originalTexture × visualMask",
        localOnly: true,
        networkRequests: 0,
        format: "video/webm",
        width: options.canvas.width,
        height: options.canvas.height,
        frameCount,
        framesPerSecond,
        durationMs,
        fixedTimeline: true,
        encoder: "browser-media-recorder",
      },
    };
  } catch (error) {
    if (recorder.state !== "inactive") {
      recorder.stop();
      await completion.catch(() => undefined);
    }
    throw error;
  } finally {
    stream.getTracks().forEach((track) => {
      track.stop();
    });
  }
}

export async function exportCanvasLocally(
  options: LocalCanvasExportOptions,
  dependencies: LocalCanvasExportDependencies = {},
): Promise<LocalCanvasExport> {
  const recorderFactory =
    dependencies.recorderFactory === undefined
      ? browserRecorderFactory()
      : dependencies.recorderFactory;
  const mimeType = VIDEO_MIME_TYPES.find((candidate) =>
    recorderFactory?.isTypeSupported(candidate),
  );

  if (
    options.preferWebM === false ||
    recorderFactory === null ||
    mimeType === undefined ||
    options.canvas.captureStream === undefined
  ) {
    return exportStatic(options);
  }

  const wait =
    dependencies.wait ??
    ((durationMs: number) =>
      new Promise<void>((resolve) => {
        globalThis.setTimeout(resolve, durationMs);
      }));
  return exportWebM(options, recorderFactory, mimeType, wait);
}
