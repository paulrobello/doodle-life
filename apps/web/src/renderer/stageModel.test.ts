import type { MotionClip } from "@doodle-life/rig-format";
import {
  HAND_AUTHORED_FIXTURE_RIG,
  HAND_AUTHORED_WAVE_CLIP,
} from "@doodle-life/rig-format/fixture";
import { describe, expect, it } from "vitest";
import {
  applyVoiceDeformation,
  assertStageMotionCompatible,
  createPlaybackClock,
  createStageDiagnostics,
  groupRigTriangles,
  resolveBodyGroupDepth,
  samplePlaybackClock,
} from "./stageModel";

describe("renderer stage model", () => {
  it("partitions every rig triangle into exactly one body group", () => {
    const groups = groupRigTriangles(HAND_AUTHORED_FIXTURE_RIG);
    const indices = groups.flatMap((group) => Array.from(group.indices));

    expect(groups.map((group) => group.name)).toContain("right-arm");
    expect(indices).toHaveLength(HAND_AUTHORED_FIXTURE_RIG.mesh.triangleIndices.length);
  });

  it("applies explicit arm layering without changing automatic groups", () => {
    const overrides = { leftArm: "behind", rightArm: "front" } as const;
    expect(resolveBodyGroupDepth(HAND_AUTHORED_WAVE_CLIP, "left-arm", overrides)).toBe(-1000);
    expect(resolveBodyGroupDepth(HAND_AUTHORED_WAVE_CLIP, "right-arm", overrides)).toBe(1000);
    expect(resolveBodyGroupDepth(HAND_AUTHORED_WAVE_CLIP, "torso", overrides)).toBe(0);
  });

  it("diagnoses the source-only render contract", () => {
    expect(
      createStageDiagnostics(
        HAND_AUTHORED_FIXTURE_RIG,
        HAND_AUTHORED_WAVE_CLIP,
        "PixiJS 8 / WebGL",
        true,
        500,
      ),
    ).toMatchObject({
      renderer: "PixiJS 8 / WebGL",
      state: "playing",
      currentTimeMs: 500,
      sourcePixelContract: "originalTexture × visualMask",
      supportMaskRendered: false,
    });
  });

  it("freezes paused time and resumes without counting paused duration", () => {
    let sample = samplePlaybackClock(createPlaybackClock("wave"), "wave", false, 1_000);
    expect(sample.timeMs).toBe(0);

    sample = samplePlaybackClock(sample.clock, "wave", true, 2_000);
    expect(sample.timeMs).toBe(0);
    sample = samplePlaybackClock(sample.clock, "wave", true, 2_450);
    expect(sample.timeMs).toBe(450);

    sample = samplePlaybackClock(sample.clock, "wave", false, 2_500);
    expect(sample.timeMs).toBe(500);
    sample = samplePlaybackClock(sample.clock, "wave", false, 9_000);
    expect(sample.timeMs).toBe(500);

    sample = samplePlaybackClock(sample.clock, "wave", true, 10_000);
    sample = samplePlaybackClock(sample.clock, "wave", true, 10_250);
    expect(sample.timeMs).toBe(750);

    sample = samplePlaybackClock(sample.clock, "idle", true, 10_500);
    expect(sample.timeMs).toBe(0);
  });

  it("deforms only existing mouth vertices and uses body fallback when no mouth exists", () => {
    const source = HAND_AUTHORED_FIXTURE_RIG.mesh.restPositions;
    const mouth = new Set(
      HAND_AUTHORED_FIXTURE_RIG.faceControlRegions?.find((region) => region.name === "mouth")
        ?.vertexIndices ?? [],
    );
    const mouthResult = applyVoiceDeformation(HAND_AUTHORED_FIXTURE_RIG, source, 1);

    expect(mouthResult.mode).toBe("mouth");
    for (let vertexIndex = 0; vertexIndex < source.length / 2; vertexIndex += 1) {
      const sourcePair = source.slice(vertexIndex * 2, vertexIndex * 2 + 2);
      const resultPair = mouthResult.vertexPositions.slice(vertexIndex * 2, vertexIndex * 2 + 2);
      if (mouth.has(vertexIndex)) {
        expect(resultPair[0]).toBe(sourcePair[0]);
      } else {
        expect(resultPair).toEqual(sourcePair);
      }
    }
    expect(mouthResult.vertexPositions).not.toEqual(source);

    const bodyResult = applyVoiceDeformation(
      { ...HAND_AUTHORED_FIXTURE_RIG, faceControlRegions: undefined },
      source,
      1,
    );
    expect(bodyResult).toEqual({ vertexPositions: source, mode: "body" });
  });

  it("rejects a motion clip bound to another immutable source", () => {
    const incompatible = {
      ...HAND_AUTHORED_WAVE_CLIP,
      rigSourceHash: `sha256:${"0".repeat(64)}`,
    } as MotionClip;

    expect(() => assertStageMotionCompatible(HAND_AUTHORED_FIXTURE_RIG, incompatible)).toThrow(
      /rigSourceHash/,
    );
  });
});
