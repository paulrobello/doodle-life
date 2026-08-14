import type {
  CorrectionState,
  FacePaintStroke,
  FaceRegionName,
  MeshBodyGroup,
  MeshPaintStroke,
  NormalizedPoint,
  NormalizedRect,
  VisualMaskPaintMode,
} from "../components";
import type { VoiceRecording } from "../local/voice";
import type { SceneSettings } from "./StudioControls";

export interface BinarySceneAsset {
  readonly mediaType: string;
  readonly bytes: readonly number[];
}

export interface StoredVoiceMetadata {
  readonly durationMs: number;
  readonly recordedAt: number;
  readonly envelope: VoiceRecording["envelope"];
}

export interface StoredProjectScene {
  readonly settings: Omit<SceneSettings, "backdropUrl">;
  readonly corrections: CorrectionState;
  readonly backdrop?: BinarySceneAsset;
  readonly voice?: StoredVoiceMetadata;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function finiteNumber(value: unknown, label: string, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${label} must be a finite number from ${minimum} through ${maximum}.`);
  }
  return value;
}

function integer(value: unknown, label: string, minimum: number): number {
  const number = finiteNumber(value, label, minimum, Number.MAX_SAFE_INTEGER);
  if (!Number.isInteger(number)) {
    throw new Error(`${label} must be an integer.`);
  }
  return number;
}

function normalizedPoint(value: unknown, label: string): NormalizedPoint {
  const point = record(value, label);
  return {
    x: finiteNumber(point.x, `${label}.x`, 0, 1),
    y: finiteNumber(point.y, `${label}.y`, 0, 1),
  };
}

function normalizedRect(value: unknown, label: string): NormalizedRect {
  const rect = record(value, label);
  const point = normalizedPoint(rect, label);
  const width = finiteNumber(rect.width, `${label}.width`, 0, 1);
  const height = finiteNumber(rect.height, `${label}.height`, 0, 1);
  if (point.x + width > 1 || point.y + height > 1) {
    throw new Error(`${label} must fit inside the artwork.`);
  }
  return { ...point, width, height };
}

function sceneTransform(value: unknown, label: string) {
  const transform = record(value, label);
  return {
    x: finiteNumber(transform.x, `${label}.x`, -360, 360),
    y: finiteNumber(transform.y, `${label}.y`, -360, 360),
    scale: finiteNumber(transform.scale, `${label}.scale`, 0.25, 3),
  };
}

function parseSettings(value: unknown): Omit<SceneSettings, "backdropUrl"> {
  const settings = record(value, "Project scene settings");
  if (
    typeof settings.backgroundColor !== "string" ||
    !/^#[0-9a-f]{6}$/iu.test(settings.backgroundColor)
  ) {
    throw new Error("Project background color must be a six-digit hexadecimal color.");
  }
  if (typeof settings.caption !== "string" || settings.caption.length > 120) {
    throw new Error("Project caption must be a string of at most 120 characters.");
  }
  if (settings.shape !== "none" && settings.shape !== "sun" && settings.shape !== "star") {
    throw new Error("Project scene shape must be none, sun, or star.");
  }
  const mouthExpression = settings.mouthExpression ?? "neutral";
  if (mouthExpression !== "neutral" && mouthExpression !== "happy" && mouthExpression !== "frown") {
    throw new Error("Project mouth expression must be neutral, happy, or frown.");
  }
  if (
    settings.backdropName !== undefined &&
    (typeof settings.backdropName !== "string" || settings.backdropName.length > 120)
  ) {
    throw new Error("Project backdrop name must be a string of at most 120 characters.");
  }
  const character = record(settings.characterTransform, "Project character transform");
  return {
    backgroundColor: settings.backgroundColor,
    ...(settings.backdropName === undefined ? {} : { backdropName: settings.backdropName }),
    backdropTransform: sceneTransform(settings.backdropTransform, "Project backdrop transform"),
    characterTransform: {
      ...sceneTransform(character, "Project character transform"),
      rotationDegrees: finiteNumber(
        character.rotationDegrees,
        "Project character rotation",
        -180,
        180,
      ),
    },
    caption: settings.caption,
    shape: settings.shape,
    mouthExpression,
  };
}

function parseCorrections(value: unknown): CorrectionState {
  const corrections = record(value, "Project corrections");
  if (corrections.formatVersion !== "1") {
    throw new Error("Project corrections format version must be 1.");
  }
  if (!Array.isArray(corrections.visualMaskEdits)) {
    throw new Error("Project visual mask edits must be an array.");
  }
  const ids = new Set<number>();
  const visualMaskEdits = corrections.visualMaskEdits.map((value, editIndex) => {
    const label = `Project visual mask edit ${editIndex}`;
    const edit = record(value, label);
    const id = integer(edit.id, `${label}.id`, 1);
    if (ids.has(id)) {
      throw new Error("Project visual mask edit IDs must be unique.");
    }
    ids.add(id);
    if (edit.mode !== "foreground" && edit.mode !== "background") {
      throw new Error(`${label}.mode must be foreground or background.`);
    }
    const mode: VisualMaskPaintMode = edit.mode;
    if (!Array.isArray(edit.points) || edit.points.length === 0) {
      throw new Error(`${label}.points must contain at least one point.`);
    }
    return {
      id,
      mode,
      radius: finiteNumber(edit.radius, `${label}.radius`, 0, 1),
      points: edit.points.map((point, pointIndex) =>
        normalizedPoint(point, `${label}.points[${pointIndex}]`),
      ),
    };
  });

  const overrides = record(corrections.jointOverrides, "Project joint overrides");
  const jointOverrides = Object.fromEntries(
    Object.entries(overrides).map(([jointId, point]) => {
      if (!/^[a-z0-9_-]{1,80}$/iu.test(jointId)) {
        throw new Error(
          "Project joint override names must use letters, numbers, dashes, or underscores.",
        );
      }
      return [jointId, normalizedPoint(point, `Project joint override ${jointId}`)];
    }),
  );

  const layering = record(corrections.armLayering, "Project arm layering");
  const armMode = (value: unknown, label: string) => {
    if (value !== "automatic" && value !== "front" && value !== "behind") {
      throw new Error(`${label} must be automatic, front, or behind.`);
    }
    return value;
  };

  const regions = record(corrections.faceRegions, "Project face regions");
  const faceRegions: CorrectionState["faceRegions"] = Object.fromEntries(
    Object.entries(regions).map(([name, rect]) => {
      if (name !== "leftEye" && name !== "rightEye" && name !== "mouth") {
        throw new Error("Project face regions may contain only leftEye, rightEye, and mouth.");
      }
      return [name, normalizedRect(rect, `Project face region ${name}`)];
    }),
  );
  const facePaintStrokeValues = corrections.facePaintStrokes ?? [];
  if (!Array.isArray(facePaintStrokeValues)) {
    throw new Error("Project face paint strokes must be an array.");
  }
  const faceStrokeIds = new Set<number>();
  const facePaintStrokes: FacePaintStroke[] = facePaintStrokeValues.map((value, strokeIndex) => {
    const label = `Project face paint stroke ${strokeIndex}`;
    const stroke = record(value, label);
    const id = integer(stroke.id, `${label}.id`, 1);
    if (faceStrokeIds.has(id)) {
      throw new Error("Project face paint stroke IDs must be unique.");
    }
    faceStrokeIds.add(id);
    if (stroke.region !== "leftEye" && stroke.region !== "rightEye" && stroke.region !== "mouth") {
      throw new Error(`${label}.region must be leftEye, rightEye, or mouth.`);
    }
    if (!Array.isArray(stroke.points) || stroke.points.length === 0) {
      throw new Error(`${label}.points must contain at least one point.`);
    }
    return {
      id,
      region: stroke.region as FaceRegionName,
      radius: finiteNumber(stroke.radius, `${label}.radius`, 0, 1),
      points: stroke.points.map((point, pointIndex) =>
        normalizedPoint(point, `${label}.points[${pointIndex}]`),
      ),
    };
  });
  const nextVisualMaskEditId = integer(
    corrections.nextVisualMaskEditId,
    "Project next visual mask edit ID",
    1,
  );
  if (visualMaskEdits.some((edit) => edit.id >= nextVisualMaskEditId)) {
    throw new Error("Project next visual mask edit ID must follow every existing edit ID.");
  }
  const nextFacePaintStrokeId =
    corrections.nextFacePaintStrokeId === undefined && corrections.facePaintStrokes === undefined
      ? 1
      : integer(corrections.nextFacePaintStrokeId, "Project next face paint stroke ID", 1);
  if (facePaintStrokes.some((stroke) => stroke.id >= nextFacePaintStrokeId)) {
    throw new Error("Project next face paint stroke ID must follow every existing stroke ID.");
  }
  const meshPaintStrokeValues = corrections.meshPaintStrokes ?? [];
  if (!Array.isArray(meshPaintStrokeValues)) {
    throw new Error("Project mesh paint strokes must be an array.");
  }
  const meshStrokeIds = new Set<number>();
  const meshPaintStrokes: MeshPaintStroke[] = meshPaintStrokeValues.map((value, strokeIndex) => {
    const label = `Project mesh paint stroke ${strokeIndex}`;
    const stroke = record(value, label);
    const id = integer(stroke.id, `${label}.id`, 1);
    if (meshStrokeIds.has(id)) {
      throw new Error("Project mesh paint stroke IDs must be unique.");
    }
    meshStrokeIds.add(id);
    if (!Array.isArray(stroke.points) || stroke.points.length === 0) {
      throw new Error(`${label}.points must contain at least one point.`);
    }
    return {
      id,
      bodyGroup: meshBodyGroup(stroke.bodyGroup, `${label}.bodyGroup`),
      radius: finiteNumber(stroke.radius, `${label}.radius`, 0, 1),
      points: stroke.points.map((point, pointIndex) =>
        normalizedPoint(point, `${label}.points[${pointIndex}]`),
      ),
    };
  });
  const nextMeshPaintStrokeId =
    corrections.nextMeshPaintStrokeId === undefined && corrections.meshPaintStrokes === undefined
      ? 1
      : integer(corrections.nextMeshPaintStrokeId, "Project next mesh paint stroke ID", 1);
  if (meshPaintStrokes.some((stroke) => stroke.id >= nextMeshPaintStrokeId)) {
    throw new Error("Project next mesh paint stroke ID must follow every existing stroke ID.");
  }

  return {
    formatVersion: "1",
    visualMaskEdits,
    jointOverrides,
    armLayering: {
      leftArm: armMode(layering.leftArm, "Project left arm layering"),
      rightArm: armMode(layering.rightArm, "Project right arm layering"),
    },
    faceRegions,
    facePaintStrokes,
    meshPaintStrokes,
    nextVisualMaskEditId,
    nextFacePaintStrokeId,
    nextMeshPaintStrokeId,
  };
}

function meshBodyGroup(value: unknown, label: string): MeshBodyGroup {
  if (
    value !== "head" &&
    value !== "torso" &&
    value !== "left-arm" &&
    value !== "right-arm" &&
    value !== "left-leg" &&
    value !== "right-leg"
  ) {
    throw new Error(`${label} must name a supported body group.`);
  }
  return value;
}

function parseBackdrop(value: unknown): BinarySceneAsset {
  const backdrop = record(value, "Project backdrop");
  if (backdrop.mediaType !== "image/png") {
    throw new Error("Project backdrop must be a canonical PNG.");
  }
  const bytes = backdrop.bytes;
  if (
    !Array.isArray(bytes) ||
    bytes.some(
      (byte) => typeof byte !== "number" || !Number.isInteger(byte) || byte < 0 || byte > 255,
    ) ||
    PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)
  ) {
    throw new Error("Project backdrop must contain valid PNG bytes.");
  }
  return { mediaType: "image/png", bytes: bytes as number[] };
}

function parseVoice(value: unknown): StoredVoiceMetadata {
  const voice = record(value, "Project voice metadata");
  const envelope = record(voice.envelope, "Project voice envelope");
  if (!Array.isArray(envelope.values)) {
    throw new Error("Project voice envelope values must be an array.");
  }
  const values = envelope.values.map((level, index) =>
    finiteNumber(level, `Project voice envelope value ${index}`, 0, 1),
  );
  return {
    durationMs: finiteNumber(
      voice.durationMs,
      "Project voice duration",
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    recordedAt: finiteNumber(
      voice.recordedAt,
      "Project voice timestamp",
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    envelope: {
      sampleRate: finiteNumber(envelope.sampleRate, "Project voice sample rate", 1, 768_000),
      windowSize: integer(envelope.windowSize, "Project voice window size", 1),
      windowDurationMs: finiteNumber(
        envelope.windowDurationMs,
        "Project voice window duration",
        0.001,
        60_000,
      ),
      values,
      peak: finiteNumber(envelope.peak, "Project voice peak", 0, 1),
    },
  };
}

export function parseStoredScene(value: unknown): StoredProjectScene {
  const scene = record(value, "Project scene");
  return {
    settings: parseSettings(scene.settings),
    corrections: parseCorrections(scene.corrections),
    ...(scene.backdrop === undefined ? {} : { backdrop: parseBackdrop(scene.backdrop) }),
    ...(scene.voice === undefined ? {} : { voice: parseVoice(scene.voice) }),
  };
}
