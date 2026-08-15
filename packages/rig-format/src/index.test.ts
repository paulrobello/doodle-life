import { describe, expect, it } from "vitest";
import {
  HAND_AUTHORED_FIXTURE_RIG,
  HAND_AUTHORED_FIXTURE_SOURCE_HASH,
  HAND_AUTHORED_FIXTURE_TEXTURE_METADATA,
  HAND_AUTHORED_WAVE_CLIP,
} from "./fixture";
import {
  assertMotionCompatible,
  assertObservedSourceHash,
  ContractValidationError,
  createSourceOnlyRenderBinding,
  JOINT_MOTION_FORMAT_VERSION,
  normalizeMotionTime,
  parseJointMotionClip,
  parseMotionClip,
  parseVersionedMotionClip,
  parseRigArtifact,
  SOURCE_ONLY_RENDER_FORMULA,
  sampleMotionClip,
  sampleJointMotionClip,
  type JointMotionClip,
  type ValidationIssue,
  type ValidationResult,
  validateMotionClip,
  validateMotionCompatibility,
  validateRigArtifact,
} from "./index";

function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function requiredEntry<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined) {
    throw new Error(`Expected entry at index ${index}`);
  }
  return value;
}

function issuePaths(result: ValidationResult<unknown>): readonly string[] {
  return result.success ? [] : result.issues.map((issue: ValidationIssue) => issue.path);
}

describe("rig artifact contract", () => {
  it("accepts the explicitly hand-authored fixture", () => {
    const result = validateRigArtifact(HAND_AUTHORED_FIXTURE_RIG);

    expect(result.success).toBe(true);
    expect(HAND_AUTHORED_FIXTURE_RIG.provenance).toMatchObject({
      kind: "hand-authored-fixture",
    });
    expect(HAND_AUTHORED_FIXTURE_RIG.models).toEqual({
      detectorVersion: null,
      segmentationVersion: null,
      poseVersion: null,
    });
    expect(HAND_AUTHORED_FIXTURE_TEXTURE_METADATA.label).toContain("not model output");
  });

  it("rejects a source texture that is not bound to sourceHash", () => {
    const candidate = jsonClone(HAND_AUTHORED_FIXTURE_RIG) as unknown as {
      artifacts: { originalTexture: { contentHash: string } };
    };
    candidate.artifacts.originalTexture.contentHash =
      "sha256:0000000000000000000000000000000000000000000000000000000000000000";

    const result = validateRigArtifact(candidate);

    expect(result.success).toBe(false);
    expect(issuePaths(result)).toContain("$.artifacts.originalTexture.contentHash");
  });

  it("rejects mismatched masks and invalid mesh indices", () => {
    const candidate = jsonClone(HAND_AUTHORED_FIXTURE_RIG) as unknown as {
      artifacts: { supportMask: { width: number } };
      mesh: { triangleIndices: number[] };
    };
    candidate.artifacts.supportMask.width = 65;
    candidate.mesh.triangleIndices[0] = 999;

    const result = validateRigArtifact(candidate);

    expect(result.success).toBe(false);
    expect(issuePaths(result)).toEqual(
      expect.arrayContaining(["$.artifacts.supportMask", "$.mesh.triangleIndices[0]"]),
    );
  });

  it("validates normalized soft body-group memberships when a rig provides them", () => {
    const candidate = jsonClone(HAND_AUTHORED_FIXTURE_RIG) as unknown as {
      mesh: {
        bodyGroupMembershipsPerVertex: Array<Array<{ bodyGroup: string; weight: number }>>;
      };
    };
    candidate.mesh.bodyGroupMembershipsPerVertex[0] = [
      { bodyGroup: "head", weight: 0.7 },
      { bodyGroup: "head", weight: 0.2 },
    ];

    const result = validateRigArtifact(candidate);

    expect(result.success).toBe(false);
    expect(issuePaths(result)).toEqual(
      expect.arrayContaining([
        "$.mesh.bodyGroupMembershipsPerVertex[0][1].bodyGroup",
        "$.mesh.bodyGroupMembershipsPerVertex[0]",
      ]),
    );
  });

  it("rejects contradictory skeleton and face data", () => {
    const candidate = jsonClone(HAND_AUTHORED_FIXTURE_RIG) as unknown as {
      skeleton: {
        visibility: string[];
        enabledFlags: boolean[];
        parentIndices: number[];
      };
      faceControlRegions: Array<{ vertexIndices: number[] }>;
    };
    candidate.skeleton.visibility[4] = "absent";
    candidate.skeleton.enabledFlags[4] = true;
    candidate.skeleton.parentIndices[5] = 8;
    requiredEntry(candidate.faceControlRegions, 0).vertexIndices.push(999);

    const result = validateRigArtifact(candidate);

    expect(result.success).toBe(false);
    expect(issuePaths(result)).toEqual(
      expect.arrayContaining([
        "$.skeleton.enabledFlags[4]",
        "$.skeleton.parentIndices[5]",
        "$.faceControlRegions[0].vertexIndices[4]",
      ]),
    );
  });

  it("rejects duplicate and out-of-range face source pixels", () => {
    const candidate = jsonClone(HAND_AUTHORED_FIXTURE_RIG) as unknown as {
      artifacts: { originalTexture: { width: number; height: number } };
      faceControlRegions: Array<{ sourcePixelIndices: number[] }>;
    };
    const sourcePixelCount =
      candidate.artifacts.originalTexture.width * candidate.artifacts.originalTexture.height;
    requiredEntry(candidate.faceControlRegions, 0).sourcePixelIndices = [0, 0, sourcePixelCount];

    const result = validateRigArtifact(candidate);

    expect(result.success).toBe(false);
    expect(issuePaths(result)).toEqual(
      expect.arrayContaining([
        "$.faceControlRegions[0].sourcePixelIndices[1]",
        "$.faceControlRegions[0].sourcePixelIndices[2]",
      ]),
    );
  });

  it("accepts a persisted Line source-drawing action", () => {
    const candidate = jsonClone(HAND_AUTHORED_FIXTURE_RIG) as unknown as {
      sourceDrawing: {
        width: number;
        height: number;
        strokes: Array<{
          id: number;
          order: number;
          tool: string;
          color: string;
          size: number;
          points: Array<{ x: number; y: number; pressure: number }>;
        }>;
      };
    };
    candidate.sourceDrawing = {
      width: 64,
      height: 96,
      strokes: [
        {
          id: 1,
          order: 0,
          tool: "line",
          color: "#272038",
          size: 12,
          points: [
            { x: 10, y: 20, pressure: 0.5 },
            { x: 50, y: 60, pressure: 0.5 },
          ],
        },
      ],
    };

    const result = validateRigArtifact(candidate);

    expect(result.success).toBe(true);
  });

  it("throws a structured error when parsing invalid input", () => {
    expect(() => parseRigArtifact({})).toThrow(ContractValidationError);
  });

  it("deep-freezes fixture metadata so tests cannot silently rewrite provenance", () => {
    expect(Object.isFrozen(HAND_AUTHORED_FIXTURE_RIG)).toBe(true);
    expect(Object.isFrozen(HAND_AUTHORED_FIXTURE_RIG.artifacts.originalTexture)).toBe(true);
    expect(Object.isFrozen(HAND_AUTHORED_WAVE_CLIP.frames)).toBe(true);
  });
});

describe("source-only rendering contract", () => {
  it("exposes only originalTexture multiplied by visualMask", () => {
    const binding = createSourceOnlyRenderBinding(HAND_AUTHORED_FIXTURE_RIG);

    expect(binding.formula).toBe(SOURCE_ONLY_RENDER_FORMULA);
    expect(binding.sourceHash).toBe(HAND_AUTHORED_FIXTURE_SOURCE_HASH);
    expect(binding.originalTexture.role).toBe("original-texture");
    expect(binding.visualMask.role).toBe("visual-mask");
    expect(Object.keys(binding).sort()).toEqual([
      "formula",
      "originalTexture",
      "sourceHash",
      "visualMask",
    ]);
    expect("supportMask" in binding).toBe(false);
  });

  it("detects source bytes whose observed hash no longer matches", () => {
    expect(() =>
      assertObservedSourceHash(HAND_AUTHORED_FIXTURE_RIG, HAND_AUTHORED_FIXTURE_SOURCE_HASH),
    ).not.toThrow();
    expect(() => assertObservedSourceHash(HAND_AUTHORED_FIXTURE_RIG, "sha256:changed")).toThrow(
      ContractValidationError,
    );
  });
});

describe("motion clip contract", () => {
  it("accepts the hand-authored clip and verifies it against the fixture rig", () => {
    expect(validateMotionClip(HAND_AUTHORED_WAVE_CLIP).success).toBe(true);
    expect(
      validateMotionCompatibility(HAND_AUTHORED_WAVE_CLIP, HAND_AUTHORED_FIXTURE_RIG).success,
    ).toBe(true);
    expect(() =>
      assertMotionCompatible(HAND_AUTHORED_WAVE_CLIP, HAND_AUTHORED_FIXTURE_RIG),
    ).not.toThrow();
  });

  it("rejects non-monotonic frames and incomplete body depth metadata", () => {
    const candidate = jsonClone(HAND_AUTHORED_WAVE_CLIP) as unknown as {
      frames: Array<{ timeMs: number }>;
      bodyGroupDepth: Array<{ bodyGroup: string; depth: number }>;
    };
    requiredEntry(candidate.frames, 1).timeMs = 0;
    candidate.bodyGroupDepth.pop();

    const parsed = validateMotionClip(candidate);

    expect(parsed.success).toBe(false);
    expect(issuePaths(parsed)).toContain("$.frames[1].timeMs");
    if (!parsed.success) {
      expect(parsed.issues.some((issue) => issue.message.includes("strictly increasing"))).toBe(
        true,
      );
    }
  });

  it("rejects a clip paired with a different source rig", () => {
    const candidate = jsonClone(HAND_AUTHORED_WAVE_CLIP) as unknown as {
      rigSourceHash: `sha256:${string}`;
    };
    candidate.rigSourceHash =
      "sha256:0000000000000000000000000000000000000000000000000000000000000000";
    const clip = parseMotionClip(candidate);

    const result = validateMotionCompatibility(clip, HAND_AUTHORED_FIXTURE_RIG);

    expect(result.success).toBe(false);
    expect(issuePaths(result)).toContain("$.rigSourceHash");
  });

  it("loads a serialized legacy baked clip without migrating or rewriting it", () => {
    const serialized = JSON.stringify(HAND_AUTHORED_WAVE_CLIP);

    const parsed = parseVersionedMotionClip(JSON.parse(serialized));

    expect(parsed).toEqual(HAND_AUTHORED_WAVE_CLIP);
    expect(JSON.stringify(parsed)).toBe(serialized);
  });

  it("accepts rig-independent versioned joint-angle and root tracks", () => {
    const clip = fixtureJointClip();

    expect(parseVersionedMotionClip(jsonClone(clip))).toEqual(clip);
    expect(parseJointMotionClip(jsonClone(clip))).toEqual(clip);
    expect(() => parseMotionClip(jsonClone(clip))).toThrow(ContractValidationError);
  });

  it("rejects joint frames whose rotations do not match their named tracks", () => {
    const candidate = jsonClone(fixtureJointClip()) as unknown as {
      frames: Array<{ localRotations: number[] }>;
    };
    requiredEntry(candidate.frames, 1).localRotations.pop();

    expect(() => parseJointMotionClip(candidate)).toThrow(ContractValidationError);
  });
});

describe("deterministic motion sampling", () => {
  it("linearly interpolates baked vertex tracks without accumulated state", () => {
    const first = sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 250);
    const repeated = sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 250);
    const descendingHalf = sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 750);

    expect(first).toEqual(repeated);
    expect(first.vertexPositions[18]).toBe(58);
    expect(first.vertexPositions[19]).toBe(36);
    expect(descendingHalf.vertexPositions[18]).toBe(58);
    expect(descendingHalf.vertexPositions[19]).toBe(36);
    expect(first.rootTranslation).toEqual([0, 0]);
    expect(first.activeFootJoints).toEqual(["left-foot", "right-foot"]);
  });

  it("samples equivalently into a validated caller-owned Float32Array", () => {
    const expected = sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 250);
    const output = new Float32Array(HAND_AUTHORED_WAVE_CLIP.vertexCount * 2);
    const first = sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 250, output);

    expect(first.vertexPositions).toBe(output);
    expect(Array.from(first.vertexPositions)).toEqual(expected.vertexPositions);
    const repeated = sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 750, output);
    expect(repeated.vertexPositions).toBe(output);
    expect(() =>
      sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 250, new Float32Array(output.length - 1)),
    ).toThrow(new RegExp(`Float32Array with ${output.length} entries`, "u"));
    expect(() =>
      sampleMotionClip(
        HAND_AUTHORED_WAVE_CLIP,
        250,
        new Float64Array(output.length) as unknown as Float32Array,
      ),
    ).toThrow(new RegExp(`Float32Array with ${output.length} entries`, "u"));
  });

  it("finds the interpolation frames with logarithmic array access", () => {
    let frameReads = 0;
    const frames = new Proxy(
      Array.from({ length: 1_025 }, (_, timeMs) => ({
        timeMs,
        vertexPositions: [timeMs, timeMs * 2],
        rootTranslation: [0, 0] as const,
      })),
      {
        get(target, property, receiver) {
          if (typeof property === "string" && /^\d+$/u.test(property)) {
            frameReads += 1;
          }
          return Reflect.get(target, property, receiver);
        },
      },
    );
    const clip = {
      ...HAND_AUTHORED_WAVE_CLIP,
      vertexCount: 1,
      durationMs: 1_024,
      loop: false,
      frames,
    };

    expect(sampleMotionClip(clip, 600.5).vertexPositions).toEqual([600.5, 1_201]);
    expect(frameReads).toBeLessThan(20);
  });

  it("normalizes looped time, including negative elapsed time", () => {
    expect(normalizeMotionTime(HAND_AUTHORED_WAVE_CLIP, 1250)).toBe(250);
    expect(normalizeMotionTime(HAND_AUTHORED_WAVE_CLIP, -250)).toBe(750);
    expect(sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 1000).sourceTimeMs).toBe(0);
    expect(sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 1250)).toEqual(
      sampleMotionClip(HAND_AUTHORED_WAVE_CLIP, 250),
    );
  });

  it("clamps non-looping clips to their first and last frames", () => {
    const candidate = jsonClone(HAND_AUTHORED_WAVE_CLIP) as unknown as { loop: boolean };
    candidate.loop = false;
    const clip = parseMotionClip(candidate);

    expect(sampleMotionClip(clip, -1).vertexPositions).toEqual(
      requiredEntry(clip.frames, 0).vertexPositions,
    );
    expect(sampleMotionClip(clip, 1001).vertexPositions).toEqual(
      requiredEntry(clip.frames, clip.frames.length - 1).vertexPositions,
    );
  });

  it("samples joint rotations over the deterministic shortest angular arc", () => {
    const clip = fixtureJointClip();
    const rotations = new Float32Array(clip.jointNames.length);
    const root = new Float32Array(2);

    const sample = sampleJointMotionClip(clip, 500, rotations, root);

    expect(sample.localRotations).toBe(rotations);
    expect(sample.rootTranslation).toBe(root);
    expect(Math.abs(rotations[1] ?? 0)).toBeCloseTo(Math.PI, 5);
    expect(Array.from(root)).toEqual([12, -4]);
  });
});

function fixtureJointClip(): JointMotionClip {
  return {
    motionFormatVersion: JOINT_MOTION_FORMAT_VERSION,
    id: "joint-wave",
    name: "Joint wave",
    provenance: {
      kind: "hand-authored-fixture",
      description: "Rig-independent joint-angle fixture.",
    },
    jointNames: ["torso", "right-shoulder"],
    durationMs: 1000,
    loop: false,
    projection: { kind: "orthographic-2d", coordinateSpace: "character-normalized" },
    frames: [
      {
        timeMs: 0,
        localRotations: [0, (170 * Math.PI) / 180],
        rootTranslation: [0, 0],
      },
      {
        timeMs: 1000,
        localRotations: [0, (-170 * Math.PI) / 180],
        rootTranslation: [24, -8],
      },
    ],
    footContacts: [],
    bodyGroupDepth: [{ bodyGroup: "torso", depth: 0 }],
  };
}
