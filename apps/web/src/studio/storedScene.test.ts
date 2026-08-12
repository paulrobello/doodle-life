import { describe, expect, it } from "vitest";

import { createCorrectionState } from "../components";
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
