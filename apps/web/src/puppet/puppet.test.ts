import {
  type MotionClip,
  type RigArtifact,
  validateMotionClip,
  validateMotionCompatibility,
  validateRigArtifact,
} from "@doodle-life/rig-format";
import { describe, expect, it } from "vitest";

import { analyzeArtworkLocally } from "../artwork/analysis";
import { type CanonicalArtwork, createCanonicalArtwork } from "../artwork/core";
import { createAutomaticRig, normalizeSourceHash } from "./automaticRig";
import { CURATED_MOTION_IDS, createCuratedMotionLibrary } from "./motionLibrary";

const SOURCE_DIGEST = "a".repeat(64);

describe("automatic puppet rig", () => {
  it("constructs a deterministic valid grid rig from immutable artwork and masks", async () => {
    const artwork = await createPersonArtwork(40, 60);
    const analysis = analyzeArtworkLocally(artwork);

    const first = await createAutomaticRig(artwork, analysis);
    const second = await createAutomaticRig(artwork, analysis);

    expect(validateRigArtifact(first)).toEqual({ success: true, value: first });
    expect(second).toEqual(first);
    expect(first.sourceHash).toBe(`sha256:${artwork.sourceHash}`);
    expect(first.artifacts.originalTexture.contentHash).toBe(first.sourceHash);
    expect(first.artifacts.visualMask.contentHash).not.toBe(first.sourceHash);
    expect(first.artifacts.supportMask.contentHash).not.toBe(first.sourceHash);
    expect(first.artifacts.visualMask.contentHash).not.toBe(
      first.artifacts.supportMask.contentHash,
    );
    expect(first.provenance.kind).toBe("automatic-analysis");
    expect(first.provenance.description).toContain("heuristic");
    expect(first.models.poseVersion).toContain("heuristic");

    expect(first.mesh.restPositions).toHaveLength(7 * 9 * 2);
    expect(first.mesh.textureUVs).toHaveLength(first.mesh.restPositions.length);
    expect(first.mesh.triangleIndices).toHaveLength(6 * 8 * 2 * 3);
    expect(new Set(first.mesh.bodyGroupPerTriangle)).toEqual(
      new Set(["head", "torso", "left-arm", "right-arm", "left-leg", "right-leg"]),
    );
    expect(first.skeleton.jointNames).toContain("left-foot");
    expect(first.skeleton.jointNames).toContain("right-foot");
    expect(first.faceControlRegions?.map((region) => region.name)).toEqual([
      "left-eye",
      "right-eye",
      "mouth",
    ]);

    for (const region of first.faceControlRegions ?? []) {
      for (const vertexIndex of region.vertexIndices) {
        expect(meshVertexSamplesVisibleArtwork(first, vertexIndex, analysis.visualMask, 40)).toBe(
          true,
        );
      }
    }
  });

  it("adapts only valid canonical SHA-256 digests", () => {
    expect(normalizeSourceHash(SOURCE_DIGEST)).toBe(`sha256:${SOURCE_DIGEST}`);
    expect(normalizeSourceHash(`sha256:${SOURCE_DIGEST}`)).toBe(`sha256:${SOURCE_DIGEST}`);
    expect(() => normalizeSourceHash("not-a-hash")).toThrow("64 lowercase");
  });

  it("rejects empty foreground instead of fabricating a character", async () => {
    const artwork = await createCanonicalArtwork({
      width: 4,
      height: 4,
      data: new Uint8ClampedArray(4 * 4 * 4),
    });

    await expect(createAutomaticRig(artwork, analyzeArtworkLocally(artwork))).rejects.toThrow(
      "detected foreground",
    );
  });

  it("does not label face controls when the source has no face marks", async () => {
    const artwork = await createPersonArtwork(40, 60, false);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expect(rig.faceControlRegions).toEqual([]);
  });
});

describe("curated puppet motions", () => {
  it("bakes exactly ten valid, compatible, visibly deforming clips", async () => {
    const rig = await createRig(40, 60);
    const clips = createCuratedMotionLibrary(rig);

    expect(clips.map((clip) => clip.id)).toEqual(CURATED_MOTION_IDS);
    expect(clips).toHaveLength(10);
    expect(new Set(clips.map((clip) => clip.id))).toHaveLength(10);

    for (const clip of clips) {
      expect(validateMotionClip(clip)).toEqual({ success: true, value: clip });
      expect(validateMotionCompatibility(clip, rig)).toEqual({ success: true, value: clip });
      expect(clip.rigSourceHash).toBe(rig.sourceHash);
      expect(clip.vertexCount).toBe(rig.mesh.restPositions.length / 2);
      expect(clip.projection).toEqual({
        kind: "orthographic-2d",
        coordinateSpace: "source-pixels",
      });
      expect(typeof clip.loop).toBe("boolean");
      expect(clip.footContacts.length).toBeGreaterThan(0);
      expect(new Set(clip.bodyGroupDepth.map((entry) => entry.bodyGroup))).toEqual(
        new Set(rig.mesh.bodyGroupPerTriangle),
      );
      expect(clip.frames[0]?.vertexPositions).toEqual(rig.mesh.restPositions);
      expect(maximumVertexDisplacement(clip, rig)).toBeGreaterThan(0.25);
    }

    expect(clips.filter((clip) => clip.loop).length).toBeGreaterThan(0);
    expect(clips.filter((clip) => !clip.loop).length).toBeGreaterThan(0);
    expect(
      clips.find((clip) => clip.id === "walk")?.frames.at(-1)?.rootTranslation[0],
    ).toBeGreaterThan(0);
  });

  it("scales baked deformation with each rig's original proportions", async () => {
    const smallRig = await createRig(40, 60);
    const largeRig = await createRig(80, 120);
    const smallSway = clipById(createCuratedMotionLibrary(smallRig), "sway");
    const largeSway = clipById(createCuratedMotionLibrary(largeRig), "sway");
    const smallWidth = meshWidth(smallRig);
    const largeWidth = meshWidth(largeRig);

    expect(smallSway.rigSourceHash).toBe(smallRig.sourceHash);
    expect(largeSway.rigSourceHash).toBe(largeRig.sourceHash);
    expect(maximumHorizontalDisplacement(smallSway, smallRig) / smallWidth).toBeCloseTo(
      maximumHorizontalDisplacement(largeSway, largeRig) / largeWidth,
      10,
    );
  });

  it("emits only references, geometry, and metadata—not RGB payloads", async () => {
    const rig = await createRig(40, 60);
    const clips = createCuratedMotionLibrary(rig);

    expect(findForbiddenPayloadKeys({ rig, clips })).toEqual([]);
    for (const artifact of Object.values(rig.artifacts)) {
      expect(artifact.uri).not.toMatch(/^data:/u);
    }
  });
});

async function createRig(width: number, height: number): Promise<RigArtifact> {
  const artwork = await createPersonArtwork(width, height);
  return createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
}

async function createPersonArtwork(
  width: number,
  height: number,
  includeFace = true,
): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const minimumX = Math.round(width * 0.1);
  const maximumX = Math.round(width * 0.9) - 1;
  const minimumY = Math.round(height * 0.04);
  const maximumY = Math.round(height * 0.96) - 1;
  for (let y = minimumY; y <= maximumY; y += 1) {
    for (let x = minimumX; x <= maximumX; x += 1) {
      data.set([245, 180, 80, 255], (y * width + x) * 4);
    }
  }
  if (includeFace) {
    drawFaceMark(data, width, height, 0.4, 0.15);
    drawFaceMark(data, width, height, 0.6, 0.15);
    for (const normalizedX of [0.43, 0.5, 0.57]) {
      drawFaceMark(data, width, height, normalizedX, 0.25);
    }
  }
  return createCanonicalArtwork({ width, height, data });
}

function drawFaceMark(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  normalizedX: number,
  normalizedY: number,
): void {
  const x = Math.round(width * normalizedX);
  const y = Math.round(height * normalizedY);
  data.set([45, 30, 60, 255], (y * width + x) * 4);
}

function meshVertexSamplesVisibleArtwork(
  rig: RigArtifact,
  vertexIndex: number,
  visualMask: Uint8ClampedArray,
  sourceWidth: number,
): boolean {
  const x = Math.round(rig.mesh.restPositions[vertexIndex * 2]);
  const y = Math.round(rig.mesh.restPositions[vertexIndex * 2 + 1]);
  return visualMask[y * sourceWidth + x] > 0;
}

function maximumVertexDisplacement(clip: MotionClip, rig: RigArtifact): number {
  let maximum = 0;
  for (const frame of clip.frames.slice(1)) {
    for (let index = 0; index < frame.vertexPositions.length; index += 2) {
      maximum = Math.max(
        maximum,
        Math.hypot(
          frame.vertexPositions[index] - rig.mesh.restPositions[index],
          frame.vertexPositions[index + 1] - rig.mesh.restPositions[index + 1],
        ),
      );
    }
  }
  return maximum;
}

function maximumHorizontalDisplacement(clip: MotionClip, rig: RigArtifact): number {
  let maximum = 0;
  for (const frame of clip.frames.slice(1)) {
    for (let index = 0; index < frame.vertexPositions.length; index += 2) {
      maximum = Math.max(
        maximum,
        Math.abs(frame.vertexPositions[index] - rig.mesh.restPositions[index]),
      );
    }
  }
  return maximum;
}

function meshWidth(rig: RigArtifact): number {
  const xCoordinates = rig.mesh.restPositions.filter((_, index) => index % 2 === 0);
  return Math.max(...xCoordinates) - Math.min(...xCoordinates);
}

function clipById(clips: readonly MotionClip[], id: string): MotionClip {
  const clip = clips.find((candidate) => candidate.id === id);
  if (clip === undefined) {
    throw new Error(`Missing expected clip ${id}.`);
  }
  return clip;
}

function findForbiddenPayloadKeys(value: unknown, path = "$root"): readonly string[] {
  if (value === null || typeof value !== "object") {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => findForbiddenPayloadKeys(entry, `${path}[${index}]`));
  }
  const forbidden = new Set(["data", "imageData", "pixels", "rgb", "rgba"]);
  return Object.entries(value).flatMap(([key, entry]) => [
    ...(forbidden.has(key) ? [`${path}.${key}`] : []),
    ...findForbiddenPayloadKeys(entry, `${path}.${key}`),
  ]);
}
