import { describe, expect, it } from "vitest";

import { addFacePaintStroke, addMeshPaintStroke, createCorrectionState } from "../components";
import { DEFAULT_SCENE_SETTINGS } from "./StudioControls";
import { parseStoredScene } from "./storedScene";

function validScene(): unknown {
  return {
    settings: DEFAULT_SCENE_SETTINGS,
    corrections: createCorrectionState(),
  };
}

describe("stored project scene validation", () => {
  it("reconstructs a valid local scene", () => {
    expect(parseStoredScene(validScene())).toEqual(validScene());
  });

  it("rejects malformed corrections before they reach the reveal", () => {
    const scene = validScene() as {
      corrections: { formatVersion: string };
    };
    scene.corrections.formatVersion = "broken";

    expect(() => parseStoredScene(scene)).toThrow(/corrections format version/u);
  });

  it("loads legacy box-only face corrections without painted strokes", () => {
    const scene = validScene() as {
      corrections: Record<string, unknown>;
    };
    delete scene.corrections.facePaintStrokes;
    delete scene.corrections.nextFacePaintStrokeId;
    delete scene.corrections.meshPaintStrokes;
    delete scene.corrections.nextMeshPaintStrokeId;

    expect(parseStoredScene(scene).corrections.facePaintStrokes).toEqual([]);
    expect(parseStoredScene(scene).corrections.nextFacePaintStrokeId).toBe(1);
    expect(parseStoredScene(scene).corrections.meshPaintStrokes).toEqual([]);
    expect(parseStoredScene(scene).corrections.nextMeshPaintStrokeId).toBe(1);
  });

  it("loads legacy scenes as neutral and validates saved mouth expressions", () => {
    const legacy = {
      ...(validScene() as object),
      settings: { ...DEFAULT_SCENE_SETTINGS } as Record<string, unknown>,
    };
    delete legacy.settings.mouthExpression;

    expect(parseStoredScene(legacy).settings.mouthExpression).toBe("neutral");
    expect(
      parseStoredScene({
        ...(validScene() as object),
        settings: { ...DEFAULT_SCENE_SETTINGS, mouthExpression: "frown" },
      }).settings.mouthExpression,
    ).toBe("frown");
    expect(() =>
      parseStoredScene({
        ...(validScene() as object),
        settings: { ...DEFAULT_SCENE_SETTINGS, mouthExpression: "surprised" },
      }),
    ).toThrow(/mouth expression/u);
  });

  it("round-trips painted face correction strokes", () => {
    const scene = {
      settings: DEFAULT_SCENE_SETTINGS,
      corrections: addFacePaintStroke(createCorrectionState(), "mouth", 0.04, {
        x: 0.5,
        y: 0.3,
      }),
    };

    expect(parseStoredScene(scene)).toEqual(scene);
  });

  it("round-trips mesh ownership paint strokes", () => {
    const scene = {
      settings: DEFAULT_SCENE_SETTINGS,
      corrections: addMeshPaintStroke(createCorrectionState(), "right-arm", 0.035, {
        x: 0.7,
        y: 0.25,
      }),
    };

    expect(parseStoredScene(scene)).toEqual(scene);
  });

  it("rejects invalid backdrop and voice assets", () => {
    expect(() =>
      parseStoredScene({
        ...(validScene() as object),
        backdrop: { mediaType: "image/jpeg", bytes: [] },
      }),
    ).toThrow(/canonical PNG/u);
    expect(() =>
      parseStoredScene({
        ...(validScene() as object),
        voice: {
          durationMs: 100,
          recordedAt: 200,
          envelope: {
            sampleRate: 48_000,
            windowSize: 1,
            windowDurationMs: 50,
            values: [1.5],
            peak: 1,
          },
        },
      }),
    ).toThrow(/envelope value/u);
  });
});
