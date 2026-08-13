import { type MotionClip, sampleMotionClip } from "@doodle-life/rig-format";
import {
  HAND_AUTHORED_FIXTURE_RIG,
  HAND_AUTHORED_WAVE_CLIP,
} from "@doodle-life/rig-format/fixture";
import { describe, expect, it, vi } from "vitest";
import { createCuratedJointMotionLibrary } from "../puppet/motionLibrary";
import {
  ARM_LAYER_OVERRIDE_DEPTH,
  applyBlinkDeformation,
  applyVoiceDeformation,
  assertStageMotionCompatible,
  BLINK_TIMING,
  bindSkeletonToMesh,
  blendJointMotionTransition,
  blendMotionTransition,
  createBlinkCycle,
  createBlinkPlayback,
  createBodyGroupDepthLookup,
  createPlaybackClock,
  createStageDiagnostics,
  deformMouthPlane,
  FACE_LAYER_DEPTH_OFFSET,
  groupRigTriangles,
  MESH_DEBUG_BODY_GROUP_STYLES,
  MOTION_CROSS_FADE_DURATION_MS,
  resolveBodyGroupDepth,
  resolveBodyVoiceTransform,
  resolveFaceLayerDepth,
  resolveFacePose,
  resolveSkeletonDebugJointPositions,
  resolveSkeletonJointPositions,
  sampleBlinkLevel,
  sampleBlinkPlayback,
  samplePlaybackClock,
  UNLISTED_BODY_GROUP_DEPTH,
  uploadSampledVertexPositions,
} from "./stageModel";

describe("renderer stage model", () => {
  it("assigns a distinct debug color to every canonical mesh body group", () => {
    expect(MESH_DEBUG_BODY_GROUP_STYLES.map(({ bodyGroup }) => bodyGroup)).toEqual([
      "head",
      "torso",
      "left-arm",
      "right-arm",
      "left-leg",
      "right-leg",
    ]);
    expect(new Set(MESH_DEBUG_BODY_GROUP_STYLES.map(({ color }) => color))).toHaveLength(6);
  });

  it("partitions every rig triangle into exactly one body group", () => {
    const groups = groupRigTriangles(HAND_AUTHORED_FIXTURE_RIG);
    const indices = groups.flatMap((group) => Array.from(group.indices));

    expect(groups.map((group) => group.name)).toContain("right-arm");
    expect(indices).toHaveLength(HAND_AUTHORED_FIXTURE_RIG.mesh.triangleIndices.length);
  });

  it("applies explicit arm layering without changing automatic groups", () => {
    const overrides = { leftArm: "behind", rightArm: "front" } as const;
    const depths = createBodyGroupDepthLookup(HAND_AUTHORED_WAVE_CLIP);
    expect(resolveBodyGroupDepth(depths, "left-arm", overrides)).toBe(-ARM_LAYER_OVERRIDE_DEPTH);
    expect(resolveBodyGroupDepth(depths, "right-arm", overrides)).toBe(ARM_LAYER_OVERRIDE_DEPTH);
    expect(resolveBodyGroupDepth(depths, "torso", overrides)).toBe(0);
    expect(resolveBodyGroupDepth(depths, "unknown-cape", overrides)).toBe(
      UNLISTED_BODY_GROUP_DEPTH,
    );
  });

  it("places face sprites above the actual frontmost head or present arm", () => {
    const overrides = { leftArm: "automatic", rightArm: "front" } as const;
    const depths = createBodyGroupDepthLookup(HAND_AUTHORED_WAVE_CLIP);
    const faceDepth = resolveFaceLayerDepth(depths, overrides);

    expect(faceDepth).toBe(ARM_LAYER_OVERRIDE_DEPTH + FACE_LAYER_DEPTH_OFFSET);
    expect(faceDepth).toBeGreaterThan(resolveBodyGroupDepth(depths, "right-arm", overrides));

    const withoutRightArm = new Map(depths);
    withoutRightArm.delete("right-arm");
    expect(resolveFaceLayerDepth(withoutRightArm, overrides)).toBe(
      Math.max(depths.get("head") ?? 0, depths.get("left-arm") ?? 0) + FACE_LAYER_DEPTH_OFFSET,
    );
  });

  it("precomputes clip depths before repeated body-group lookups", () => {
    let depthReads = 0;
    const bodyGroupDepth = HAND_AUTHORED_WAVE_CLIP.bodyGroupDepth.map(
      (entry) =>
        new Proxy(entry, {
          get(target, property, receiver) {
            depthReads += 1;
            return Reflect.get(target, property, receiver);
          },
        }),
    );
    const depths = createBodyGroupDepthLookup({ ...HAND_AUTHORED_WAVE_CLIP, bodyGroupDepth });
    const readsAfterPrecompute = depthReads;
    const expectedDepth = HAND_AUTHORED_WAVE_CLIP.bodyGroupDepth.find(
      (entry) => entry.bodyGroup === "right-arm",
    )?.depth;

    for (let index = 0; index < 100; index += 1) {
      expect(
        resolveBodyGroupDepth(depths, "right-arm", {
          leftArm: "automatic",
          rightArm: "automatic",
        }),
      ).toBe(expectedDepth);
    }
    expect(readsAfterPrecompute).toBeGreaterThan(0);
    expect(depthReads).toBe(readsAfterPrecompute);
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

  it("cross-fades the first switched frame from the last rendered pose", () => {
    const fromPositions = new Float32Array([8, 12, 16, 20]);
    const targetPositions = new Float32Array([0, 2, 4, 6]);
    const root = new Float32Array(2);

    expect(blendMotionTransition(fromPositions, targetPositions, [10, -4], [0, 0], 0, root)).toBe(
      0,
    );
    expect(targetPositions).toEqual(fromPositions);
    expect(root).toEqual(new Float32Array([10, -4]));

    targetPositions.set([0, 2, 4, 6]);
    expect(
      blendMotionTransition(
        fromPositions,
        targetPositions,
        [10, -4],
        [0, 0],
        MOTION_CROSS_FADE_DURATION_MS / 2,
        root,
      ),
    ).toBeCloseTo(0.5, 8);
    expect(targetPositions).toEqual(new Float32Array([4, 7, 10, 13]));
    expect(root).toEqual(new Float32Array([5, -2]));

    targetPositions.set([0, 2, 4, 6]);
    expect(
      blendMotionTransition(
        fromPositions,
        targetPositions,
        [10, -4],
        [0, 0],
        MOTION_CROSS_FADE_DURATION_MS,
        root,
      ),
    ).toBe(1);
    expect(targetPositions).toEqual(new Float32Array([0, 2, 4, 6]));
    expect(root).toEqual(new Float32Array([0, 0]));
  });

  it("cross-fades joint tracks through the deterministic shortest angular arc", () => {
    const fromRotations = new Float32Array([(170 * Math.PI) / 180, 0.25]);
    const targetRotations = new Float32Array([(-170 * Math.PI) / 180, -0.25]);
    const root = new Float32Array(2);

    const progress = blendJointMotionTransition(
      fromRotations,
      targetRotations,
      new Float32Array([0.1, -0.2]),
      new Float32Array([0.3, 0.2]),
      MOTION_CROSS_FADE_DURATION_MS / 2,
      root,
    );

    expect(progress).toBeCloseTo(0.5, 8);
    expect(Math.abs(targetRotations[0] ?? 0)).toBeCloseTo(Math.PI, 5);
    expect(targetRotations[1]).toBeCloseTo(0, 5);
    expect(Array.from(root)).toEqual([0.20000000298023224, 0]);
  });

  it("selects the live mouth and body voice transformations", () => {
    const mouthResult = applyVoiceDeformation(HAND_AUTHORED_FIXTURE_RIG, 1);
    const bodyResult = applyVoiceDeformation(
      { ...HAND_AUTHORED_FIXTURE_RIG, faceControlRegions: undefined },
      1,
    );

    expect(mouthResult).toEqual({ mode: "mouth" });
    expect(resolveBodyVoiceTransform(mouthResult.mode, 1)).toEqual({
      scaleX: 1,
      scaleY: 1,
      yOffset: 0,
    });
    expect(bodyResult).toEqual({ mode: "body" });
    expect(resolveBodyVoiceTransform(bodyResult.mode, 1)).toEqual({
      scaleX: 1.018,
      scaleY: 0.972,
      yOffset: -7,
    });
  });

  it("opens and curves a mouth plane without moving its horizontal coordinates", () => {
    const rest = new Float32Array([0, 0, 5, 0, 10, 0, 0, 4, 5, 4, 10, 4]);
    const neutral = deformMouthPlane(rest, 10, 4, "neutral", 0);
    const talking = deformMouthPlane(rest, 10, 4, "neutral", 1);
    const happy = deformMouthPlane(rest, 10, 4, "happy", 0);
    const frown = deformMouthPlane(rest, 10, 4, "frown", 0);

    expect(neutral).toEqual(rest);
    expect(talking[1]).toBeLessThan(rest[1] ?? 0);
    expect(talking[7]).toBeGreaterThan(rest[7] ?? 0);
    expect(happy[3]).toBeGreaterThan(happy[1] ?? 0);
    expect(happy[3]).toBeGreaterThan(happy[5] ?? 0);
    expect(frown[3]).toBeLessThan(frown[1] ?? 0);
    expect(frown[3]).toBeLessThan(frown[5] ?? 0);
    for (let index = 0; index < rest.length; index += 2) {
      expect(talking[index]).toBe(rest[index]);
      expect(happy[index]).toBe(rest[index]);
      expect(frown[index]).toBe(rest[index]);
    }
  });

  it("uses a deterministic but newly seeded schedule after each blink cycle", () => {
    const first = createBlinkCycle(HAND_AUTHORED_FIXTURE_RIG.sourceHash);
    const repeated = createBlinkCycle(HAND_AUTHORED_FIXTURE_RIG.sourceHash);
    const next = createBlinkCycle(HAND_AUTHORED_FIXTURE_RIG.sourceHash, 1);
    const other = createBlinkCycle(`sha256:${"b".repeat(64)}`);
    const blinkDurationMs = BLINK_TIMING.closingMs + BLINK_TIMING.holdMs + BLINK_TIMING.openingMs;
    const openEyeGaps = first.startsMs.map((startMs, index) =>
      index === 0 ? startMs : startMs - (first.startsMs[index - 1] ?? 0) - blinkDurationMs,
    );

    expect(first).toEqual(repeated);
    expect(next.startsMs).not.toEqual(first.startsMs);
    expect(first.startsMs).not.toEqual(other.startsMs);
    expect(first.startsMs).toHaveLength(BLINK_TIMING.blinksPerCycle);
    for (const gapMs of openEyeGaps) {
      expect(gapMs).toBeGreaterThanOrEqual(BLINK_TIMING.minimumGapMs);
      expect(gapMs).toBeLessThanOrEqual(BLINK_TIMING.maximumGapMs);
    }

    const firstStartMs = first.startsMs[0] ?? 0;
    const peakMs = firstStartMs + BLINK_TIMING.closingMs;
    expect(sampleBlinkLevel(first, firstStartMs)).toBe(0);
    expect(sampleBlinkLevel(first, peakMs)).toBe(1);
    expect(sampleBlinkLevel(first, first.durationMs + peakMs)).toBe(0);

    const nextPeakMs = first.durationMs + (next.startsMs[0] ?? 0) + BLINK_TIMING.closingMs;
    const advanced = sampleBlinkPlayback(
      createBlinkPlayback(HAND_AUTHORED_FIXTURE_RIG.sourceHash),
      HAND_AUTHORED_FIXTURE_RIG.sourceHash,
      false,
      0,
      nextPeakMs,
    );
    expect(advanced.playback.cycleIndex).toBe(1);
    expect(advanced.playback.cycle).toEqual(next);
    expect(advanced.level).toBe(1);
  });

  it("freezes blink timing while playback is paused and resumes from that instant", () => {
    const sourceHash = HAND_AUTHORED_FIXTURE_RIG.sourceHash;
    const firstBlinkPeakMs =
      (createBlinkCycle(sourceHash).startsMs[0] ?? 0) + BLINK_TIMING.closingMs;
    let sample = sampleBlinkPlayback(createBlinkPlayback(sourceHash), sourceHash, true, 0);
    sample = sampleBlinkPlayback(sample.playback, sourceHash, true, firstBlinkPeakMs);
    expect(sample.level).toBe(1);

    sample = sampleBlinkPlayback(sample.playback, sourceHash, false, firstBlinkPeakMs);
    const pausedTimeMs = sample.timeMs;
    sample = sampleBlinkPlayback(sample.playback, sourceHash, false, firstBlinkPeakMs + 5_000);
    expect(sample.timeMs).toBe(pausedTimeMs);
    expect(sample.level).toBe(1);

    sample = sampleBlinkPlayback(sample.playback, sourceHash, true, firstBlinkPeakMs + 6_000);
    sample = sampleBlinkPlayback(sample.playback, sourceHash, true, firstBlinkPeakMs + 6_195);
    expect(sample.timeMs).toBe(pausedTimeMs + 195);
    expect(sample.level).toBeLessThan(1);
  });

  it("positions and closes configured eye sprites without changing source vertices", () => {
    const source = HAND_AUTHORED_FIXTURE_RIG.mesh.restPositions;
    const rigWithOneEye = {
      ...HAND_AUTHORED_FIXTURE_RIG,
      faceControlRegions: [
        { name: "left-eye", vertexIndices: [0, 2, 3] },
        { name: "mouth", vertexIndices: [2] },
      ],
    } as const;
    const blink = applyBlinkDeformation(rigWithOneEye, 1);
    const transformed = source.map((coordinate, index) =>
      index % 2 === 0 ? coordinate * 2 + 5 : coordinate * 2 - 3,
    );
    const pose = resolveFacePose(
      rigWithOneEye,
      rigWithOneEye.faceControlRegions[0],
      transformed,
      10,
      15,
    );

    expect(blink.mode).toBe("eyes");
    expect(blink.level).toBe(1);
    expect(pose).toEqual({ x: 25, y: 27, a: 2, b: 0, c: 0, d: 2 });
    expect(source).toEqual(HAND_AUTHORED_FIXTURE_RIG.mesh.restPositions);

    const mouthOnly = applyBlinkDeformation(HAND_AUTHORED_FIXTURE_RIG, 1);
    expect(mouthOnly).toEqual({ mode: "none", level: 0 });
  });

  it("binds skeleton joints to the animated mesh without changing source vertices", () => {
    const bindings = bindSkeletonToMesh(HAND_AUTHORED_FIXTURE_RIG);
    const restVertices = [...HAND_AUTHORED_FIXTURE_RIG.mesh.restPositions];
    const restPose = resolveSkeletonJointPositions(bindings, restVertices);
    const wavePose = resolveSkeletonJointPositions(
      bindings,
      sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 500).vertexPositions,
    );
    const rightHandIndex = HAND_AUTHORED_FIXTURE_RIG.skeleton.jointNames.indexOf("right-hand");

    expect(bindings).toHaveLength(HAND_AUTHORED_FIXTURE_RIG.skeleton.jointNames.length);
    for (const [
      coordinateIndex,
      expected,
    ] of HAND_AUTHORED_FIXTURE_RIG.skeleton.restPositions.entries()) {
      expect(restPose[coordinateIndex]).toBeCloseTo(expected, 8);
    }
    expect(wavePose.slice(rightHandIndex * 2, rightHandIndex * 2 + 2)).toEqual([60, 24]);
    expect(restVertices).toEqual(HAND_AUTHORED_FIXTURE_RIG.mesh.restPositions);
  });

  it("rejects skeleton bindings that point outside the animated mesh", () => {
    expect(() =>
      resolveSkeletonJointPositions(
        [{ jointIndex: 0, vertexIndices: [99, 99, 99], weights: [1, 0, 0] }],
        HAND_AUTHORED_FIXTURE_RIG.mesh.restPositions,
      ),
    ).toThrow(/missing mesh vertex 99/);
  });

  it("does not resolve skeleton joints while the debug overlay is off", () => {
    const invalidBindings = [
      { jointIndex: 0, vertexIndices: [99, 99, 99], weights: [1, 0, 0] },
    ] as const;

    expect(
      resolveSkeletonDebugJointPositions(
        false,
        invalidBindings,
        HAND_AUTHORED_FIXTURE_RIG.mesh.restPositions,
      ),
    ).toBeUndefined();
    expect(() =>
      resolveSkeletonDebugJointPositions(
        true,
        invalidBindings,
        HAND_AUTHORED_FIXTURE_RIG.mesh.restPositions,
      ),
    ).toThrow(/missing mesh vertex 99/);
  });

  it("reuses one motion sample and each body-group position buffer across frames", () => {
    const sampledPositions = new Float32Array(HAND_AUTHORED_WAVE_CLIP.vertexCount * 2);
    const storages = [
      new Float32Array(sampledPositions.length),
      new Float32Array(sampledPositions.length),
    ];
    const buffers = storages.map((data) => ({ data, update: vi.fn() }));

    const first = sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 250, sampledPositions);
    buffers.forEach((buffer) => {
      uploadSampledVertexPositions(buffer, first.vertexPositions);
    });
    const repeated = sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 500, sampledPositions);
    buffers.forEach((buffer) => {
      uploadSampledVertexPositions(buffer, repeated.vertexPositions);
    });

    expect(first.vertexPositions).toBe(sampledPositions);
    expect(repeated.vertexPositions).toBe(sampledPositions);
    for (const [index, buffer] of buffers.entries()) {
      expect(buffer.data).toBe(storages[index]);
      expect(Array.from(buffer.data)).toEqual(Array.from(sampledPositions));
      expect(buffer.update).toHaveBeenCalledTimes(2);
    }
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

  it("accepts rig-independent joint clips and derives target-rig layer depth", () => {
    const wave = createCuratedJointMotionLibrary().find(({ id }) => id === "wave");
    if (wave === undefined) {
      throw new Error("Missing joint Wave fixture");
    }

    expect(() => assertStageMotionCompatible(HAND_AUTHORED_FIXTURE_RIG, wave)).not.toThrow();
    expect(createBodyGroupDepthLookup(wave, HAND_AUTHORED_FIXTURE_RIG).get("right-arm")).toBe(20);
  });
});
