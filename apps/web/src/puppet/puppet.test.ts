import {
  type MotionClip,
  parseRigArtifact,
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
    if (analysis.bounds === null) {
      throw new Error("The representative person artwork must have foreground bounds.");
    }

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
    expectNormalizedJoint(first, analysis.bounds, "left-shoulder", 0.38, 0.36);
    expectNormalizedJoint(first, analysis.bounds, "right-shoulder", 0.62, 0.36);
    expectNormalizedJoint(first, analysis.bounds, "pelvis", 0.5, 0.7);
    expectNormalizedJoint(first, analysis.bounds, "left-hip", 0.44, 0.78);
    expectNormalizedJoint(first, analysis.bounds, "right-hip", 0.56, 0.78);

    const leftShoulder = jointPosition(first, "left-shoulder");
    const rightShoulder = jointPosition(first, "right-shoulder");
    const leftHip = jointPosition(first, "left-hip");
    const rightHip = jointPosition(first, "right-hip");
    const centerX = analysis.bounds.x + (analysis.bounds.width - 1) / 2;
    expect(centerX - leftShoulder[0]).toBeCloseTo(rightShoulder[0] - centerX, 10);
    expect(centerX - leftHip[0]).toBeCloseTo(rightHip[0] - centerX, 10);
    expect(leftShoulder[1]).toBe(rightShoulder[1]);
    expect(leftHip[1]).toBe(rightHip[1]);
    expect(leftHip[1]).toBeGreaterThan(first.skeleton.restPositions[1] ?? 0);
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

  it("anchors regenerated wave motion at corrected shoulders without cross-body influence", async () => {
    const rig = await createRig(80, 120);
    const correctedPositions = [...rig.skeleton.restPositions];
    const rightShoulderIndex = rig.skeleton.jointNames.indexOf("right-shoulder");
    const bounds = meshBounds(rig);
    correctedPositions[rightShoulderIndex * 2] = bounds.minimumX + bounds.width * 0.56;
    correctedPositions[rightShoulderIndex * 2 + 1] = bounds.minimumY + bounds.height * 0.38;
    const correctedRig = parseRigArtifact({
      ...rig,
      provenance: {
        kind: "guardian-corrected",
        description: "Test-only corrected shoulder position.",
      },
      skeleton: { ...rig.skeleton, restPositions: correctedPositions },
    });
    const automaticWave = clipById(createCuratedMotionLibrary(rig), "wave");
    const correctedWave = clipById(createCuratedMotionLibrary(correctedRig), "wave");
    const automaticApex = automaticWave.frames[2]?.vertexPositions;
    const correctedApex = correctedWave.frames[2]?.vertexPositions;
    if (automaticApex === undefined || correctedApex === undefined) {
      throw new Error("Wave needs an apex frame.");
    }

    const shoulder = jointPosition(correctedRig, "right-shoulder");
    const hand = jointPosition(correctedRig, "right-hand");
    const rightArmVertices = bodyGroupVertices(correctedRig, "right-arm");
    const proximalVertex = closestVertex(correctedRig, rightArmVertices, shoulder);
    const distalVertex = closestVertex(correctedRig, rightArmVertices, hand);
    const proximalDisplacement = vertexDisplacement(correctedRig, correctedApex, proximalVertex);
    const distalDisplacement = vertexDisplacement(correctedRig, correctedApex, distalVertex);

    expect(proximalDisplacement).toBeLessThan(distalDisplacement * 0.35);
    expect(distalDisplacement).toBeGreaterThan(bounds.height * 0.12);
    expect(correctedApex).not.toEqual(automaticApex);
    for (
      let vertexIndex = 0;
      vertexIndex < correctedRig.mesh.restPositions.length / 2;
      vertexIndex += 1
    ) {
      const restX = correctedRig.mesh.restPositions[vertexIndex * 2] ?? 0;
      if (restX <= bounds.minimumX + bounds.width / 2) {
        expect(correctedApex.slice(vertexIndex * 2, vertexIndex * 2 + 2)).toEqual(
          automaticApex.slice(vertexIndex * 2, vertexIndex * 2 + 2),
        );
      }
    }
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

function jointPosition(rig: RigArtifact, name: string): readonly [number, number] {
  const jointIndex = rig.skeleton.jointNames.indexOf(name);
  if (jointIndex < 0) {
    throw new Error(`Missing expected joint ${name}.`);
  }
  return [
    rig.skeleton.restPositions[jointIndex * 2] ?? 0,
    rig.skeleton.restPositions[jointIndex * 2 + 1] ?? 0,
  ];
}

function expectNormalizedJoint(
  rig: RigArtifact,
  bounds: NonNullable<ReturnType<typeof analyzeArtworkLocally>["bounds"]>,
  name: string,
  expectedX: number,
  expectedY: number,
): void {
  const [x, y] = jointPosition(rig, name);
  expect((x - bounds.x) / (bounds.width - 1)).toBeCloseTo(expectedX, 10);
  expect((y - bounds.y) / (bounds.height - 1)).toBeCloseTo(expectedY, 10);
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

function meshBounds(rig: RigArtifact): {
  readonly minimumX: number;
  readonly minimumY: number;
  readonly width: number;
  readonly height: number;
} {
  const xCoordinates = rig.mesh.restPositions.filter((_, index) => index % 2 === 0);
  const yCoordinates = rig.mesh.restPositions.filter((_, index) => index % 2 === 1);
  const minimumX = Math.min(...xCoordinates);
  const minimumY = Math.min(...yCoordinates);
  return {
    minimumX,
    minimumY,
    width: Math.max(...xCoordinates) - minimumX,
    height: Math.max(...yCoordinates) - minimumY,
  };
}

function bodyGroupVertices(rig: RigArtifact, group: string): readonly number[] {
  const vertices = new Set<number>();
  rig.mesh.bodyGroupPerTriangle.forEach((triangleGroup, triangleIndex) => {
    if (triangleGroup !== group) {
      return;
    }
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = rig.mesh.triangleIndices[triangleIndex * 3 + corner];
      if (vertex !== undefined) {
        vertices.add(vertex);
      }
    }
  });
  return [...vertices];
}

function closestVertex(
  rig: RigArtifact,
  vertices: readonly number[],
  point: readonly [number, number],
): number {
  const closest = [...vertices].sort((left, right) => {
    const leftDistance = Math.hypot(
      (rig.mesh.restPositions[left * 2] ?? 0) - point[0],
      (rig.mesh.restPositions[left * 2 + 1] ?? 0) - point[1],
    );
    const rightDistance = Math.hypot(
      (rig.mesh.restPositions[right * 2] ?? 0) - point[0],
      (rig.mesh.restPositions[right * 2 + 1] ?? 0) - point[1],
    );
    return leftDistance - rightDistance || left - right;
  })[0];
  if (closest === undefined) {
    throw new Error("Expected at least one body-group vertex.");
  }
  return closest;
}

function vertexDisplacement(
  rig: RigArtifact,
  posed: readonly number[],
  vertexIndex: number,
): number {
  return Math.hypot(
    (posed[vertexIndex * 2] ?? 0) - (rig.mesh.restPositions[vertexIndex * 2] ?? 0),
    (posed[vertexIndex * 2 + 1] ?? 0) - (rig.mesh.restPositions[vertexIndex * 2 + 1] ?? 0),
  );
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
