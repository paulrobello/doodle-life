import { HAND_AUTHORED_FIXTURE_RIG } from "@doodle-life/rig-format/fixture";
import { describe, expect, it } from "vitest";

import { parseProjectBundle, type ShareableProject, serializeProjectBundle } from "./projectBundle";

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

interface TestScene {
  readonly backdrop: string;
  readonly controlPoints: Uint16Array | readonly number[];
  readonly placement: { readonly x: number; readonly y: number };
}

function project(scene: TestScene, withVoice = true): ShareableProject<TestScene> {
  return {
    id: "project-1",
    name: "Dancing Doodle",
    sourceHash: HAND_AUTHORED_FIXTURE_RIG.sourceHash,
    originalArtwork: new Blob([PNG_BYTES], { type: "image/png" }),
    acceptedRig: HAND_AUTHORED_FIXTURE_RIG,
    selectedMotion: "happy-dance",
    scene,
    ...(withVoice
      ? { voiceRecording: new Blob([new Uint8Array([9, 8, 7])], { type: "audio/webm" }) }
      : {}),
    createdAt: 100,
    updatedAt: 200,
  };
}

function decode(bytes: Uint8Array): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

function encode(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

describe("project bundle serialization", () => {
  it("round-trips immutable artwork, accepted rig, scene, motion, and voice bytes", async () => {
    const source = project({
      backdrop: "sunset",
      controlPoints: new Uint16Array([13, 21, 34]),
      placement: { x: 12, y: 8 },
    });
    const bytes = await serializeProjectBundle(source);
    const restored = parseProjectBundle(bytes, (scene) => scene as TestScene);

    expect(restored).toMatchObject({
      id: source.id,
      name: source.name,
      sourceHash: source.sourceHash,
      acceptedRig: source.acceptedRig,
      selectedMotion: "happy-dance",
      scene: {
        backdrop: "sunset",
        controlPoints: [13, 21, 34],
        placement: { x: 12, y: 8 },
      },
      createdAt: 100,
      updatedAt: 200,
    });
    expect(Array.from(new Uint8Array(await restored.originalArtwork.arrayBuffer()))).toEqual(
      Array.from(PNG_BYTES),
    );
    expect(restored.originalArtwork.type).toBe("image/png");
    expect(restored.voiceRecording?.type).toBe("audio/webm");
    await expect(restored.voiceRecording?.arrayBuffer()).resolves.toEqual(
      new Uint8Array([9, 8, 7]).buffer,
    );
  });

  it("produces byte-identical canonical JSON and omits absent voice data", async () => {
    const first = project(
      {
        placement: { y: 8, x: 12 },
        controlPoints: new Uint16Array([13, 21, 34]),
        backdrop: "sunset",
      },
      false,
    );
    const second = project(
      {
        backdrop: "sunset",
        controlPoints: [13, 21, 34],
        placement: { x: 12, y: 8 },
      },
      false,
    );

    const firstBytes = await serializeProjectBundle(first);
    const secondBytes = await serializeProjectBundle(second);

    expect(firstBytes).toEqual(secondBytes);
    expect(new TextDecoder().decode(firstBytes)).toMatch(/^\{"kind":"doodle-life-project"/u);
    expect((decode(firstBytes).project as Record<string, unknown>).voiceRecording).toBeUndefined();
  });
});

describe("project bundle validation", () => {
  it("rejects invalid JSON and unsupported versions", async () => {
    expect(() => parseProjectBundle("not-json")).toThrow(/must be valid JSON/u);

    const value = decode(
      await serializeProjectBundle(
        project({ backdrop: "plain", controlPoints: [1], placement: { x: 0, y: 0 } }),
      ),
    );
    value.version = 2;
    expect(() => parseProjectBundle(encode(value))).toThrow(/\$\.version: must be 1/u);
  });

  it("rejects malformed or mismatched immutable source hashes", async () => {
    const value = decode(
      await serializeProjectBundle(
        project({ backdrop: "plain", controlPoints: [1], placement: { x: 0, y: 0 } }),
      ),
    );
    const bundledProject = value.project as Record<string, unknown>;

    bundledProject.sourceHash = "sha256:not-a-digest";
    expect(() => parseProjectBundle(encode(value))).toThrow(/64 lowercase hex/u);

    bundledProject.sourceHash = `sha256:${"a".repeat(64)}`;
    expect(() => parseProjectBundle(encode(value))).toThrow(/must equal acceptedRig.sourceHash/u);
  });

  it("rejects a bundle whose accepted rig fails the rig contract", async () => {
    const value = decode(
      await serializeProjectBundle(
        project({ backdrop: "plain", controlPoints: [1], placement: { x: 0, y: 0 } }),
      ),
    );
    const bundledProject = value.project as Record<string, unknown>;
    bundledProject.acceptedRig = { rigFormatVersion: "broken" };

    expect(() => parseProjectBundle(encode(value))).toThrow(/acceptedRig/u);
  });
});
