import { describe, expect, it } from "vitest";

import { analyzeArtworkLocally } from "../artwork/analysis";
import { type CanonicalArtwork, createCanonicalArtwork } from "../artwork/core";
import { createAutomaticRig } from "./automaticRig";
import { analyzeRasterSkeleton } from "./rasterSkeleton";

const WIDTH = 180;
const HEIGHT = 260;
const INK = [45, 30, 60, 255] as const;
const PAPER = [253, 249, 239, 255] as const;

describe("uploaded raster skeleton analysis", () => {
  it("thins the mask deterministically and classifies hanging limbs from graph attachments", async () => {
    const artwork = await createBigHeadHangingArmArtwork();
    const analysis = analyzeArtworkLocally(artwork);
    if (analysis.bounds === null) {
      throw new Error("The raster-skeleton fixture must have foreground bounds.");
    }

    const first = analyzeRasterSkeleton(
      analysis.visualMask,
      artwork.width,
      artwork.height,
      analysis.bounds,
    );
    const second = analyzeRasterSkeleton(
      analysis.visualMask,
      artwork.width,
      artwork.height,
      analysis.bounds,
    );
    expect(second).toEqual(first);
    expect(first.skeletonPixelCount).toBeGreaterThan(20);
    expect(first.skeletonPixelCount).toBeLessThan(analysis.foregroundPixelCount / 3);
    expect(first.nodes.filter((node) => node.kind === "endpoint").length).toBeGreaterThanOrEqual(5);
    expect(first.nodes.filter((node) => node.kind === "junction").length).toBeGreaterThanOrEqual(2);

    const branches = new Map(first.terminalBranches.map((branch) => [branch.kind, branch]));
    for (const kind of ["left-arm", "right-arm", "left-leg", "right-leg"] as const) {
      const branch = branches.get(kind);
      expect(branch, `${kind} should be classified`).toBeDefined();
      expect(branch?.length).toBeGreaterThan(35);
      expect(branch?.attachment.y).toBeLessThan(branch?.tip.y ?? 0);
    }
    expect(branches.get("left-arm")?.tip.x).toBeLessThan(90);
    expect(branches.get("right-arm")?.tip.x).toBeGreaterThan(90);
    expect(branches.get("left-arm")?.attachment.y).toBeLessThan(
      branches.get("left-leg")?.attachment.y ?? 0,
    );
    expect(branches.get("right-arm")?.attachment.y).toBeLessThan(
      branches.get("right-leg")?.attachment.y ?? 0,
    );
  });

  it("uses raster branches for a big-head upload while leaving source pixels untouched", async () => {
    const artwork = await createBigHeadHangingArmArtwork();
    const sourcePixels = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expectJointNear(rig, "left-shoulder", 75, 150, 10);
    expectJointNear(rig, "left-elbow", 60, 158, 10);
    expectJointNear(rig, "left-hand", 55, 215, 8);
    expectJointNear(rig, "right-shoulder", 105, 150, 10);
    expectJointNear(rig, "right-elbow", 120, 158, 10);
    expectJointNear(rig, "right-hand", 125, 215, 8);
    expectJointNear(rig, "head", 90, 91, 10);
    expect(rig.models.poseVersion).toBe("doodle-life-mask-skeleton-v1");
    expect(rig.sourceDrawing).toBeUndefined();
    expect(artwork.sourceHash).toBe(sourceHash);
    expect(artwork.data).toEqual(sourcePixels);
  });

  it("keeps each lower limb when a tapered torso splits beside the leg", async () => {
    const artwork = await createTaperedTorsoFootArtwork();
    const sourcePixels = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    expect(
      ["left-hip", "left-knee", "left-foot", "right-hip", "right-knee", "right-foot"].map(
        (name) => {
          const index = rig.skeleton.jointNames.indexOf(name);
          return [name, rig.skeleton.visibility[index]];
        },
      ),
    ).toEqual([
      ["left-hip", "visible"],
      ["left-knee", "visible"],
      ["left-foot", "visible"],
      ["right-hip", "visible"],
      ["right-knee", "visible"],
      ["right-foot", "visible"],
    ]);
    expectJointNear(rig, "left-knee", 70, 220, 12);
    expectJointNear(rig, "left-foot", 70, 248, 12);
    expectJointNear(rig, "right-knee", 110, 220, 12);
    expectJointNear(rig, "right-foot", 110, 248, 12);
    expect(artwork.sourceHash).toBe(sourceHash);
    expect(artwork.data).toEqual(sourcePixels);
  });

  it("anchors center-connected arms where they enter a broad torso", async () => {
    const artwork = await createBroadTorsoOutstretchedArtwork();
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expectJointNear(rig, "left-shoulder", 60, 128, 8);
    expectJointNear(rig, "right-shoulder", 120, 124, 8);
  });

  it("keeps an offset neck anchored to its authored torso junction", async () => {
    const artwork = await createOffsetNeckOutstretchedArtwork();
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expectJointNear(rig, "torso", 80, 116, 4);
    expectJointNear(rig, "left-shoulder", 60, 126, 8);
    expectJointNear(rig, "right-shoulder", 120, 124, 8);
    expectJointNear(rig, "left-hip", 65, 198, 10);
    expectJointNear(rig, "left-foot", 60, 255, 12);
    expectJointNear(rig, "right-hip", 115, 198, 10);
    expectJointNear(rig, "right-foot", 125, 255, 12);
  });

  it("keeps bent upload arms on opposite sides through perpendicular wrist bars", async () => {
    const artwork = await createBentArmWristBarArtwork();
    const sourcePixels = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expectJointNear(rig, "left-shoulder", 70, 96, 10);
    expectJointNear(rig, "left-elbow", 44, 112, 10);
    expectJointNear(rig, "left-hand", 24, 120, 12);
    expectJointNear(rig, "right-shoulder", 100, 96, 10);
    expectJointNear(rig, "right-elbow", 126, 110, 10);
    expectJointNear(rig, "right-hand", 154, 116, 12);
    expect(artwork.sourceHash).toBe(sourceHash);
    expect(artwork.data).toEqual(sourcePixels);
  });
});

async function createBigHeadHangingArmArtwork(): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  paintDisk(data, 90, 50, 45);
  paintRect(data, 75, 92, 105, 190);
  drawSegment(data, 75, 150, 55, 150, 5);
  drawSegment(data, 55, 150, 55, 215, 5);
  drawSegment(data, 105, 150, 125, 150, 5);
  drawSegment(data, 125, 150, 125, 215, 5);
  drawSegment(data, 83, 188, 66, 255, 5);
  drawSegment(data, 97, 188, 114, 255, 5);
  return createCanonicalArtwork({ width: WIDTH, height: HEIGHT, data });
}

async function createTaperedTorsoFootArtwork(): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  drawCircleStroke(data, 90, 48, 38, 5);
  drawSegment(data, 90, 86, 90, 112, 5);
  paintRect(data, 64, 110, 116, 190);
  drawSegment(data, 75, 145, 5, 175, 5);
  drawSegment(data, 105, 145, 175, 165, 5);
  drawSegment(data, 70, 190, 70, 248, 4);
  paintRect(data, 95, 191, 111, 194);
  paintRect(data, 95, 195, 99, 198);
  drawSegment(data, 109, 191, 109, 248, 2);
  drawSegment(data, 50, 248, 72, 248, 5);
  drawSegment(data, 108, 248, 135, 248, 5);
  return createCanonicalArtwork({ width: WIDTH, height: HEIGHT, data });
}

async function createBroadTorsoOutstretchedArtwork(): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  paintDisk(data, 90, 44, 34);
  paintRect(data, 87, 78, 93, 115);
  paintDisk(data, 90, 156, 42);
  drawSegment(data, 90, 115, 60, 128, 4);
  drawSegment(data, 60, 128, 5, 151, 4);
  drawSegment(data, 90, 115, 120, 124, 4);
  drawSegment(data, 120, 124, 175, 141, 4);
  drawSegment(data, 75, 192, 66, 255, 4);
  drawSegment(data, 105, 192, 114, 255, 4);
  return createCanonicalArtwork({ width: WIDTH, height: HEIGHT, data });
}

async function createOffsetNeckOutstretchedArtwork(): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  drawCircleStroke(data, 80, 48, 34, 4);
  drawSegment(data, 80, 82, 80, 112, 4);
  drawSegment(data, 80, 112, 60, 126, 4);
  drawSegment(data, 60, 126, 5, 126, 4);
  drawSegment(data, 80, 112, 120, 124, 4);
  drawSegment(data, 120, 124, 175, 124, 4);
  drawSegment(data, 60, 126, 65, 190, 4);
  drawSegment(data, 120, 124, 115, 190, 4);
  drawSegment(data, 65, 190, 75, 198, 4);
  drawSegment(data, 115, 190, 105, 198, 4);
  drawSegment(data, 75, 198, 60, 255, 4);
  drawSegment(data, 105, 198, 125, 255, 4);
  return createCanonicalArtwork({ width: WIDTH, height: HEIGHT, data });
}

async function createBentArmWristBarArtwork(): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let offset = 0; offset < data.length; offset += 4) {
    data.set(PAPER, offset);
  }
  drawCircleStroke(data, 90, 54, 26, 3);
  drawSegment(data, 72, 35, 58, 18, 3);
  drawSegment(data, 80, 30, 72, 8, 3);
  drawSegment(data, 88, 28, 88, 5, 3);
  drawSegment(data, 97, 29, 101, 6, 3);
  drawSegment(data, 106, 34, 118, 16, 3);
  drawSegment(data, 90, 80, 90, 92, 3);
  drawSegment(data, 90, 92, 70, 96, 3);
  drawSegment(data, 70, 96, 44, 112, 3);
  drawSegment(data, 44, 112, 18, 121, 3);
  drawSegment(data, 22, 108, 22, 133, 3);
  drawSegment(data, 90, 92, 100, 96, 3);
  drawSegment(data, 100, 96, 126, 110, 3);
  drawSegment(data, 126, 110, 162, 117, 3);
  drawSegment(data, 157, 104, 157, 130, 3);
  drawSegment(data, 70, 96, 68, 174, 3);
  drawSegment(data, 100, 96, 112, 136, 1);
  drawSegment(data, 112, 136, 106, 174, 1);
  drawSegment(data, 68, 174, 90, 186, 3);
  drawSegment(data, 106, 174, 90, 186, 3);
  drawSegment(data, 82, 181, 72, 238, 3);
  drawSegment(data, 98, 181, 108, 238, 3);
  drawSegment(data, 72, 238, 55, 238, 3);
  drawSegment(data, 108, 238, 127, 238, 3);
  return createCanonicalArtwork({ width: WIDTH, height: HEIGHT, data });
}

function paintDisk(
  data: Uint8ClampedArray,
  centerX: number,
  centerY: number,
  radius: number,
): void {
  for (let y = centerY - radius; y <= centerY + radius; y += 1) {
    for (let x = centerX - radius; x <= centerX + radius; x += 1) {
      if (
        x >= 0 &&
        x < WIDTH &&
        y >= 0 &&
        y < HEIGHT &&
        Math.hypot(x - centerX, y - centerY) <= radius
      ) {
        data.set(INK, (y * WIDTH + x) * 4);
      }
    }
  }
}

function drawCircleStroke(
  data: Uint8ClampedArray,
  centerX: number,
  centerY: number,
  radius: number,
  strokeRadius: number,
): void {
  for (let step = 0; step < 360; step += 1) {
    const angle = (step / 360) * Math.PI * 2;
    paintDiskAt(
      data,
      Math.round(centerX + Math.cos(angle) * radius),
      Math.round(centerY + Math.sin(angle) * radius),
      strokeRadius,
    );
  }
}

function paintRect(
  data: Uint8ClampedArray,
  minimumX: number,
  minimumY: number,
  maximumX: number,
  maximumY: number,
): void {
  for (let y = minimumY; y <= maximumY; y += 1) {
    for (let x = minimumX; x <= maximumX; x += 1) {
      data.set(INK, (y * WIDTH + x) * 4);
    }
  }
}

function drawSegment(
  data: Uint8ClampedArray,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  radius: number,
): void {
  const steps = Math.max(Math.abs(endX - startX), Math.abs(endY - startY));
  for (let step = 0; step <= steps; step += 1) {
    const progress = step / Math.max(1, steps);
    paintDiskAt(
      data,
      Math.round(startX + (endX - startX) * progress),
      Math.round(startY + (endY - startY) * progress),
      radius,
    );
  }
}

function paintDiskAt(
  data: Uint8ClampedArray,
  centerX: number,
  centerY: number,
  radius: number,
): void {
  for (let y = centerY - radius; y <= centerY + radius; y += 1) {
    for (let x = centerX - radius; x <= centerX + radius; x += 1) {
      if (
        x >= 0 &&
        x < WIDTH &&
        y >= 0 &&
        y < HEIGHT &&
        Math.hypot(x - centerX, y - centerY) <= radius
      ) {
        data.set(INK, (y * WIDTH + x) * 4);
      }
    }
  }
}

function expectJointNear(
  rig: Awaited<ReturnType<typeof createAutomaticRig>>,
  name: string,
  expectedX: number,
  expectedY: number,
  tolerance: number,
): void {
  const index = rig.skeleton.jointNames.indexOf(name);
  expect(index, `${name} should exist`).toBeGreaterThanOrEqual(0);
  expect(Math.abs((rig.skeleton.restPositions[index * 2] ?? 0) - expectedX)).toBeLessThanOrEqual(
    tolerance,
  );
  expect(
    Math.abs((rig.skeleton.restPositions[index * 2 + 1] ?? 0) - expectedY),
  ).toBeLessThanOrEqual(tolerance);
  expect(rig.skeleton.visibility[index], `${name} should be measured`).toBe("visible");
}
