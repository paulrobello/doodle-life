import { describe, expect, it } from "vitest";

import { analyzeArtworkLocally } from "../artwork/analysis";
import { createCanonicalArtwork, type CanonicalArtwork } from "../artwork/core";
import { createAutomaticRig } from "./automaticRig";
import { analyzeRasterSkeleton } from "./rasterSkeleton";

const WIDTH = 180;
const HEIGHT = 260;
const INK = [45, 30, 60, 255] as const;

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

    expectJointNear(rig, "left-shoulder", 90, 150, 8);
    expectJointNear(rig, "left-elbow", 60, 158, 10);
    expectJointNear(rig, "left-hand", 55, 215, 8);
    expectJointNear(rig, "right-shoulder", 90, 150, 8);
    expectJointNear(rig, "right-elbow", 120, 158, 10);
    expectJointNear(rig, "right-hand", 125, 215, 8);
    expectJointNear(rig, "head", 90, 50, 10);
    expect(rig.models.poseVersion).toBe("doodle-life-mask-skeleton-v1");
    expect(rig.sourceDrawing).toBeUndefined();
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
  expect(rig.skeleton.visibility[index]).toBe("visible");
}
