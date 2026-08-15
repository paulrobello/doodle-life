import {
  type MotionClip,
  parseRigArtifact,
  type RigArtifact,
  sampleMotionClip,
  validateMotionClip,
  validateMotionCompatibility,
  validateRigArtifact,
} from "@doodle-life/rig-format";
import { describe, expect, it } from "vitest";

import { analyzeArtworkLocally } from "../artwork/analysis";
import { type CanonicalArtwork, createCanonicalArtwork } from "../artwork/core";
import type { DrawingDocument, DrawingStroke } from "../artwork/drawing";
import { bindSkeletonToMesh, resolveSkeletonJointPositions } from "../renderer/stageModel";
import { correctionJointsFromRig } from "../studio/projectState";
import {
  createAutomaticRig,
  createStrokeConnectivityGraph,
  normalizeSourceHash,
} from "./automaticRig";
import {
  CURATED_MOTION_FRAME_PHASES,
  CURATED_MOTION_IDS,
  createCuratedMotionLibrary,
} from "./motionLibrary";

const SOURCE_DIGEST = "a".repeat(64);

describe("automatic puppet rig", () => {
  it("constructs a deterministic valid contour rig from immutable artwork and masks", async () => {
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

    expect(first.mesh.restPositions.length).toBeGreaterThan(6);
    expect(first.mesh.restPositions.length).not.toBe(25 * 25 * 2);
    expect(first.mesh.textureUVs).toHaveLength(first.mesh.restPositions.length);
    expect(first.mesh.triangleIndices.length).toBeGreaterThan(0);
    expect(first.mesh.triangleIndices.length % 3).toBe(0);
    expect(first.mesh.bodyGroupMembershipsPerVertex).toHaveLength(
      first.mesh.restPositions.length / 2,
    );
    for (const memberships of first.mesh.bodyGroupMembershipsPerVertex ?? []) {
      expect(memberships.reduce((sum, membership) => sum + membership.weight, 0)).toBeCloseTo(
        1,
        10,
      );
    }
    expect(new Set(first.mesh.bodyGroupPerTriangle)).toEqual(
      new Set(["head", "torso", "left-arm", "right-arm"]),
    );
    expect(first.skeleton.jointNames).toContain("left-foot");
    expect(first.skeleton.jointNames).toContain("right-foot");
    expectNormalizedJoint(first, analysis.bounds, "left-shoulder", 0.38, 0.36);
    expectNormalizedJoint(first, analysis.bounds, "right-shoulder", 0.62, 0.36);
    expectNormalizedJoint(first, analysis.bounds, "pelvis", 0.5, 0.7);
    for (const jointName of [
      "left-hip",
      "left-knee",
      "left-foot",
      "right-hip",
      "right-knee",
      "right-foot",
    ]) {
      const jointIndex = first.skeleton.jointNames.indexOf(jointName);
      expect(first.skeleton.visibility[jointIndex]).toBe("absent");
      expect(first.skeleton.enabledFlags[jointIndex]).toBe(false);
    }

    const leftShoulder = jointPosition(first, "left-shoulder");
    const rightShoulder = jointPosition(first, "right-shoulder");
    const centerX = analysis.bounds.x + (analysis.bounds.width - 1) / 2;
    expect(centerX - leftShoulder[0]).toBeCloseTo(rightShoulder[0] - centerX, 10);
    expect(leftShoulder[1]).toBe(rightShoulder[1]);
    expect(first.faceControlRegions?.map((region) => region.name)).toEqual([
      "left-eye",
      "right-eye",
      "mouth",
    ]);

    for (const region of first.faceControlRegions ?? []) {
      expect(region.vertexIndices).toHaveLength(4);
      expect(region.sourcePixelIndices?.length ?? 0).toBeGreaterThan(0);
      for (const vertexIndex of region.vertexIndices) {
        expect(vertexIndex).toBeGreaterThanOrEqual(0);
        expect(vertexIndex).toBeLessThan(first.mesh.restPositions.length / 2);
      }
    }
    const facePixels =
      first.faceControlRegions?.flatMap((region) => region.sourcePixelIndices) ?? [];
    expect(new Set(facePixels)).toHaveLength(facePixels.length);
  });

  it("classifies face marks in head-local space without claiming the outer outline", async () => {
    const artwork = await createFilledHollowFaceArtwork(120, 220);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const regions = new Map(rig.faceControlRegions?.map((region) => [region.name, region]));

    const expectOnlyColor = (
      name: "left-eye" | "right-eye" | "mouth",
      color: readonly [number, number, number],
    ): void => {
      const pixelIndices = regions.get(name)?.sourcePixelIndices ?? [];
      expect(pixelIndices.length).toBeGreaterThan(0);
      for (const pixelIndex of pixelIndices) {
        const dataIndex = pixelIndex * 4;
        expect(Array.from(artwork.data.slice(dataIndex, dataIndex + 3))).toEqual(color);
      }
    };

    expectOnlyColor("left-eye", [43, 138, 198]);
    expectOnlyColor("right-eye", [43, 138, 198]);
    expectOnlyColor("mouth", [240, 100, 85]);

    const sourcePixelsWithColor = (color: readonly [number, number, number]): Set<number> => {
      const matches = new Set<number>();
      for (let pixelIndex = 0; pixelIndex < artwork.width * artwork.height; pixelIndex += 1) {
        const dataIndex = pixelIndex * 4;
        if (
          artwork.data[dataIndex] === color[0] &&
          artwork.data[dataIndex + 1] === color[1] &&
          artwork.data[dataIndex + 2] === color[2]
        ) {
          matches.add(pixelIndex);
        }
      }
      return matches;
    };
    const eyePixels = new Set([
      ...(regions.get("left-eye")?.sourcePixelIndices ?? []),
      ...(regions.get("right-eye")?.sourcePixelIndices ?? []),
    ]);
    const mouthPixels = new Set(regions.get("mouth")?.sourcePixelIndices ?? []);
    expect(eyePixels).toEqual(sourcePixelsWithColor([43, 138, 198]));
    expect(mouthPixels).toEqual(sourcePixelsWithColor([240, 100, 85]));
  });

  it("does not classify a connected head, neck, and arm stroke as the mouth", async () => {
    const artwork = await createFusedFaceArtwork(220, 520);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const regions = new Map(rig.faceControlRegions?.map((region) => [region.name, region]));

    const sourcePixelsWithColor = (color: readonly [number, number, number]): Set<number> => {
      const matches = new Set<number>();
      for (let pixelIndex = 0; pixelIndex < artwork.width * artwork.height; pixelIndex += 1) {
        const dataIndex = pixelIndex * 4;
        if (
          artwork.data[dataIndex] === color[0] &&
          artwork.data[dataIndex + 1] === color[1] &&
          artwork.data[dataIndex + 2] === color[2]
        ) {
          matches.add(pixelIndex);
        }
      }
      return matches;
    };

    expect(new Set(regions.get("left-eye")?.sourcePixelIndices ?? [])).toEqual(
      sourcePixelsWithColor([43, 138, 198]),
    );
    expect(new Set(regions.get("right-eye")?.sourcePixelIndices ?? [])).toEqual(
      sourcePixelsWithColor([65, 150, 100]),
    );
    expect(new Set(regions.get("mouth")?.sourcePixelIndices ?? [])).toEqual(
      sourcePixelsWithColor([240, 100, 85]),
    );
  });

  it("separates a coral mouth from a faint antialiased bridge into the head", async () => {
    const artwork = await createAntialiasedBridgeFaceArtwork(220, 520);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const mouth = rig.faceControlRegions?.find((region) => region.name === "mouth");
    const expectedMouthPixels = new Set<number>();
    for (let pixelIndex = 0; pixelIndex < artwork.width * artwork.height; pixelIndex += 1) {
      const dataIndex = pixelIndex * 4;
      if (
        artwork.data[dataIndex] === 239 &&
        artwork.data[dataIndex + 1] === 106 &&
        artwork.data[dataIndex + 2] === 82
      ) {
        expectedMouthPixels.add(pixelIndex);
      }
    }

    expect(new Set(mouth?.sourcePixelIndices ?? [])).toEqual(expectedMouthPixels);
  });

  it("places proximal joints on a thin stick figure's actual torso junctions", async () => {
    const artwork = await createStickFigureArtwork(96, 144);
    const analysis = analyzeArtworkLocally(artwork);
    const rig = await createAutomaticRig(artwork, analysis);
    if (analysis.bounds === null) {
      throw new Error("The thin-stick fixture must have foreground bounds.");
    }

    const leftShoulder = jointPosition(rig, "left-shoulder");
    const rightShoulder = jointPosition(rig, "right-shoulder");
    const leftHip = jointPosition(rig, "left-hip");
    const rightHip = jointPosition(rig, "right-hip");
    const centerX = analysis.bounds.x + (analysis.bounds.width - 1) / 2;

    expect(rightShoulder[0] - leftShoulder[0]).toBeLessThan(analysis.bounds.width * 0.13);
    expect(rightHip[0] - leftHip[0]).toBeLessThan(analysis.bounds.width * 0.1);
    expect(centerX - leftShoulder[0]).toBeCloseTo(rightShoulder[0] - centerX, 1);
    expect(centerX - leftHip[0]).toBeCloseTo(rightHip[0] - centerX, 1);
  });

  it("keeps both arms attached to a crowned stick figure's shoulder junction", async () => {
    const artwork = await createCrownedStickFigureArtwork();
    const sourceBytes = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expectJointNear(rig, "left-shoulder", 122, 179, 6);
    expectJointNear(rig, "left-elbow", 83, 196, 8);
    expectJointNear(rig, "left-hand", 44, 214, 10);
    expectJointNear(rig, "right-shoulder", 122, 179, 6);
    expectJointNear(rig, "right-elbow", 164, 197, 8);
    expectJointNear(rig, "right-hand", 205, 214, 13);
    expect(rig.skeleton.visibility.slice(3, 9)).toEqual([
      "visible",
      "visible",
      "visible",
      "visible",
      "visible",
      "visible",
    ]);
    expect(artwork.sourceHash).toBe(sourceHash);
    expect(artwork.data).toEqual(sourceBytes);
  });

  it("finds an off-center thin torso instead of falling back to the artwork bounds", async () => {
    const artwork = await createOffCenterStickFigureArtwork(220, 360);
    const analysis = analyzeArtworkLocally(artwork);
    const rig = await createAutomaticRig(artwork, analysis);
    if (analysis.bounds === null) {
      throw new Error("The off-center stick fixture must have foreground bounds.");
    }

    const torso = jointPosition(rig, "torso");
    const leftShoulder = jointPosition(rig, "left-shoulder");
    const rightShoulder = jointPosition(rig, "right-shoulder");
    const boundsCenterX = analysis.bounds.x + (analysis.bounds.width - 1) / 2;

    expectJointNear(rig, "torso", 102, 150, 7);
    expect(Math.abs(torso[0] - boundsCenterX)).toBeGreaterThan(5);
    expect(rightShoulder[0] - leftShoulder[0]).toBeLessThan(20);
    expect(Math.abs((leftShoulder[0] + rightShoulder[0]) / 2 - torso[0])).toBeLessThan(5);
  });

  it("reports template fallbacks when a hanging arm cannot be traced", async () => {
    const artwork = await createHangingArmFigureArtwork(220, 360);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const jointDetails = new Map(
      rig.skeleton.jointNames.map((name, index) => [
        name,
        {
          confidence: rig.skeleton.confidence[index],
          visibility: rig.skeleton.visibility[index],
        },
      ]),
    );
    expect(jointDetails.get("left-elbow")).toMatchObject({ visibility: "inferred" });
    expect(jointDetails.get("left-hand")).toMatchObject({ visibility: "inferred" });
    expect(jointDetails.get("right-elbow")).toMatchObject({ visibility: "inferred" });
    expect(jointDetails.get("right-hand")).toMatchObject({ visibility: "inferred" });
    expect(jointDetails.get("head")).toMatchObject({ visibility: "visible" });
    expect(jointDetails.get("left-elbow")?.confidence).toBeLessThan(
      jointDetails.get("head")?.confidence ?? 0,
    );
    expect(jointDetails.get("left-hand")?.confidence).toBeLessThan(
      jointDetails.get("head")?.confidence ?? 0,
    );
    expect(new Set(rig.skeleton.confidence).size).toBeGreaterThan(2);
    expect(rig.sourceDrawing).toBeUndefined();
  });

  it.each(["skirt", "dress", "mermaid"] as const)(
    "keeps %s arms measured without inventing separated legs",
    async (silhouette) => {
      const artwork = await createSingleLowerBodyArtwork(silhouette);
      const sourceBytes = new Uint8ClampedArray(artwork.data);
      const sourceHash = artwork.sourceHash;
      const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

      for (const jointName of [
        "left-shoulder",
        "left-elbow",
        "left-hand",
        "right-shoulder",
        "right-elbow",
        "right-hand",
      ]) {
        const jointIndex = rig.skeleton.jointNames.indexOf(jointName);
        expect.soft(rig.skeleton.visibility[jointIndex], jointName).toBe("visible");
        expect.soft(rig.skeleton.enabledFlags[jointIndex], jointName).toBe(true);
      }
      expect(jointPosition(rig, "left-hand")[0]).toBeLessThan(60);
      expect(jointPosition(rig, "right-hand")[0]).toBeGreaterThan(160);

      for (const jointName of [
        "left-hip",
        "left-knee",
        "left-foot",
        "right-hip",
        "right-knee",
        "right-foot",
      ]) {
        const jointIndex = rig.skeleton.jointNames.indexOf(jointName);
        expect.soft(rig.skeleton.visibility[jointIndex], jointName).toBe("absent");
        expect.soft(rig.skeleton.enabledFlags[jointIndex], jointName).toBe(false);
        expect.soft(rig.skeleton.confidence[jointIndex], jointName).toBe(0);
      }
      expect(new Set(rig.mesh.bodyGroupPerTriangle)).not.toContain("left-leg");
      expect(new Set(rig.mesh.bodyGroupPerTriangle)).not.toContain("right-leg");
      expect(correctionJointsFromRig(rig, artwork).map((joint) => joint.id)).toEqual([
        "pelvis",
        "torso",
        "head",
        "left-shoulder",
        "left-elbow",
        "left-hand",
        "right-shoulder",
        "right-elbow",
        "right-hand",
      ]);
      expect(rig.artifacts.originalTexture.contentHash).toBe(`sha256:${sourceHash}`);
      expect(artwork.sourceHash).toBe(sourceHash);
      expect(artwork.data).toEqual(sourceBytes);
    },
  );

  it("uses a deterministic drawn-stroke graph to place hanging arms and persist pressure", async () => {
    const { artwork, document } = await createDrawnHangingArmFixture("right-arm");
    const sourceBytes = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;
    const analysis = analyzeArtworkLocally(artwork);
    const uploadRig = await createAutomaticRig(artwork, analysis);
    const drawnRig = await createAutomaticRig({ ...artwork, sourceDrawing: document }, analysis);
    const graph = createStrokeConnectivityGraph(document);

    expect(createStrokeConnectivityGraph(document)).toEqual(graph);
    expect(graph.nodes.filter((node) => node.degree >= 3).length).toBeGreaterThanOrEqual(2);
    expect(graph.edges.length).toBeGreaterThan(document.strokes.length);
    expect(graph.edges.every((edge) => edge.length > 0)).toBe(true);

    expectJointNear(drawnRig, "left-shoulder", 90, 145, 2);
    expectJointNear(drawnRig, "left-elbow", 60, 203, 2);
    expectJointNear(drawnRig, "left-hand", 60, 280, 2);
    expectJointNear(drawnRig, "right-shoulder", 130, 145, 2);
    expectJointNear(drawnRig, "right-elbow", 160, 203, 2);
    expectJointNear(drawnRig, "right-hand", 160, 280, 2);
    expect(
      Math.hypot(
        jointPosition(uploadRig, "left-hand")[0] - jointPosition(drawnRig, "left-hand")[0],
        jointPosition(uploadRig, "left-hand")[1] - jointPosition(drawnRig, "left-hand")[1],
      ),
    ).toBeGreaterThan(30);
    expect(
      Math.hypot(
        jointPosition(uploadRig, "right-hand")[0] - jointPosition(drawnRig, "right-hand")[0],
        jointPosition(uploadRig, "right-hand")[1] - jointPosition(drawnRig, "right-hand")[1],
      ),
    ).toBeGreaterThan(30);
    expect(uploadRig.models.poseVersion).toBe("doodle-life-mask-profile-heuristic-v7");
    expect(drawnRig.models.poseVersion).toBe("doodle-life-stroke-connectivity-v1");
    expect(drawnRig.skeleton.visibility[drawnRig.skeleton.jointNames.indexOf("left-hand")]).toBe(
      "visible",
    );
    expect(drawnRig.skeleton.visibility[drawnRig.skeleton.jointNames.indexOf("right-hand")]).toBe(
      "visible",
    );

    const persisted = parseRigArtifact(JSON.parse(JSON.stringify(drawnRig)));
    expect(persisted.sourceDrawing?.strokes.map((stroke) => stroke.order)).toEqual(
      document.strokes.map((_, order) => order),
    );
    expect(persisted.sourceDrawing?.strokes[0]?.points.map((point) => point.pressure)).toEqual([
      0.2, 0.8,
    ]);
    expect(persisted.sourceDrawing?.armStrokeOrder).toEqual({
      "left-arm": 7,
      "right-arm": 8,
    });
    expect(drawnRig.sourceHash).toBe(uploadRig.sourceHash);
    expect(drawnRig.artifacts.originalTexture).toEqual(uploadRig.artifacts.originalTexture);
    expect(artwork.sourceHash).toBe(sourceHash);
    expect(artwork.data).toEqual(sourceBytes);
  });

  it("uses later drawn arm strokes as the initial front layer", async () => {
    const rightFront = await createDrawnHangingArmFixture("right-arm");
    const leftFront = await createDrawnHangingArmFixture("left-arm");
    const [rightFrontRig, leftFrontRig] = await Promise.all([
      createAutomaticRig(
        { ...rightFront.artwork, sourceDrawing: rightFront.document },
        analyzeArtworkLocally(rightFront.artwork),
      ),
      createAutomaticRig(
        { ...leftFront.artwork, sourceDrawing: leftFront.document },
        analyzeArtworkLocally(leftFront.artwork),
      ),
    ]);
    const rightDepth = bodyGroupDepth(createCuratedMotionLibrary(rightFrontRig)[0]);
    const leftDepth = bodyGroupDepth(createCuratedMotionLibrary(leftFrontRig)[0]);

    expect(rightFrontRig.sourceDrawing?.armStrokeOrder).toEqual({
      "left-arm": 7,
      "right-arm": 8,
    });
    expect(leftFrontRig.sourceDrawing?.armStrokeOrder).toEqual({
      "left-arm": 8,
      "right-arm": 7,
    });
    expect(rightDepth.get("right-arm")).toBeGreaterThan(rightDepth.get("left-arm") ?? 0);
    expect(leftDepth.get("left-arm")).toBeGreaterThan(leftDepth.get("right-arm") ?? 0);
  });

  it("keeps shoulder and hip anchors separated on a hollow torso outline", async () => {
    const artwork = await createHollowFigureArtwork(96, 144);
    const analysis = analyzeArtworkLocally(artwork);
    const rig = await createAutomaticRig(artwork, analysis);
    if (analysis.bounds === null) {
      throw new Error("The hollow fixture must have foreground bounds.");
    }

    const leftShoulder = jointPosition(rig, "left-shoulder");
    const rightShoulder = jointPosition(rig, "right-shoulder");
    const leftHip = jointPosition(rig, "left-hip");
    const rightHip = jointPosition(rig, "right-hip");

    expect(rightShoulder[0] - leftShoulder[0]).toBeGreaterThan(analysis.bounds.width * 0.2);
    expect(rightHip[0] - leftHip[0]).toBeGreaterThan(analysis.bounds.width * 0.15);
    expect(leftShoulder[0]).toBeLessThan(rightShoulder[0]);
    expect(leftHip[0]).toBeLessThan(rightHip[0]);
  });

  it("centers an asymmetric hollow figure from its head and torso instead of its arm span", async () => {
    const artwork = await createAsymmetricHollowFigureArtwork(160, 200);
    const analysis = analyzeArtworkLocally(artwork);
    const rig = await createAutomaticRig(artwork, analysis);
    if (analysis.bounds === null) {
      throw new Error("The asymmetric hollow fixture must have foreground bounds.");
    }

    const head = jointPosition(rig, "head");
    const torso = jointPosition(rig, "torso");
    const leftShoulder = jointPosition(rig, "left-shoulder");
    const rightShoulder = jointPosition(rig, "right-shoulder");
    const boundsCenterX = analysis.bounds.x + (analysis.bounds.width - 1) / 2;

    expect(Math.abs(head[0] - 60)).toBeLessThan(4);
    expect(Math.abs(head[0] - torso[0])).toBeLessThan(6);
    expect(Math.abs(head[0] - boundsCenterX)).toBeGreaterThan(12);
    expect(leftShoulder[0]).toBeLessThan(60);
    expect(rightShoulder[0]).toBeGreaterThan(70);
    expect(rightShoulder[0] - leftShoulder[0]).toBeGreaterThan(16);
  });

  it("anchors a sloped hollow torso at each arm and leg attachment", async () => {
    const artwork = await createReportedAsymmetricHollowFigureArtwork(270, 356);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const expected = new Map<string, readonly [number, number]>([
      ["torso", [120, 135]],
      ["left-shoulder", [103, 140]],
      ["right-shoulder", [139, 145]],
      ["pelvis", [102, 240]],
      ["left-hip", [90, 242]],
      ["right-hip", [113, 247]],
    ]);

    for (const [jointName, target] of expected) {
      const actual = jointPosition(rig, jointName);
      expect
        .soft(
          Math.hypot(actual[0] - target[0], actual[1] - target[1]),
          `${jointName} was ${actual.join(",")}; expected the corrected attachment ${target.join(",")}`,
        )
        .toBeLessThanOrEqual(6);
    }

    const torso = jointPosition(rig, "torso");
    const leftShoulder = jointPosition(rig, "left-shoulder");
    const rightShoulder = jointPosition(rig, "right-shoulder");
    const pelvis = jointPosition(rig, "pelvis");
    const leftHip = jointPosition(rig, "left-hip");
    const rightHip = jointPosition(rig, "right-hip");
    expect(Math.abs(torso[0] - (leftShoulder[0] + rightShoulder[0]) / 2)).toBeLessThan(3);
    expect(Math.abs(pelvis[0] - (leftHip[0] + rightHip[0]) / 2)).toBeLessThan(3);
  });

  it("anchors an outstretched reference pose to its anatomical branch points", async () => {
    const artwork = await createOutstretchedReferenceFigureArtwork(220, 360);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expectJointNear(rig, "head", 110, 104, 8);
    expectJointNear(rig, "torso", 110, 145, 8);
    expectJointNear(rig, "left-shoulder", 90, 165, 8);
    expectJointNear(rig, "left-elbow", 50, 175, 8);
    expectJointNear(rig, "left-hand", 12, 172, 8);
    expectJointNear(rig, "right-shoulder", 130, 165, 8);
    expectJointNear(rig, "right-elbow", 170, 158, 8);
    expectJointNear(rig, "right-hand", 208, 158, 8);
    expectJointNear(rig, "pelvis", 110, 224, 12);
    expectJointNear(rig, "left-hip", 100, 245, 8);
    expectJointNear(rig, "right-hip", 120, 245, 8);
    expectJointNear(rig, "left-knee", 95, 285, 8);
    expectJointNear(rig, "left-foot", 93, 328, 8);
    expectJointNear(rig, "right-knee", 125, 285, 8);
    expectJointNear(rig, "right-foot", 127, 328, 8);
  });

  it("anchors independent hip turns when the lower torso has no horizontal connector", async () => {
    const artwork = await createCurvedHipAttachmentArtwork();
    const sourceBytes = new Uint8ClampedArray(artwork.data);
    const sourceHash = artwork.sourceHash;
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expectJointNear(rig, "head", 110, 85, 6);
    expectJointNear(rig, "left-hip", 95, 225, 6);
    expectJointNear(rig, "right-hip", 120, 220, 6);
    expect(rig.faceControlRegions?.map((region) => region.name)).toEqual([
      "left-eye",
      "right-eye",
      "mouth",
    ]);
    expect(rig.artifacts.originalTexture.contentHash).toBe(`sha256:${sourceHash}`);
    expect(artwork.sourceHash).toBe(sourceHash);
    expect(artwork.data).toEqual(sourceBytes);
  });

  it("labels inner arm mesh cells from the inferred skeleton instead of fixed screen thirds", async () => {
    const artwork = await createOutstretchedReferenceFigureArtwork(220, 360);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expect(bodyGroupNearestPoint(rig, 145, 162)).toBe("right-arm");
    expect(bodyGroupNearestPoint(rig, 75, 169)).toBe("left-arm");
  });

  it("follows asymmetric leg strokes through the knees to the ankle and heel pivots", async () => {
    const artwork = await createAsymmetricHollowFigureArtwork(160, 200);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expectJointNear(rig, "left-hip", 55, 143, 5);
    expectJointNear(rig, "left-knee", 51, 169, 5);
    expectJointNear(rig, "left-foot", 48, 194, 5);
    expectJointNear(rig, "right-hip", 74, 143, 5);
    expectJointNear(rig, "right-knee", 78, 169, 5);
    expectJointNear(rig, "right-foot", 82, 194, 5);
  });

  it("follows asymmetric arm strokes through the elbows to the hand pivots", async () => {
    const artwork = await createAsymmetricHollowFigureArtwork(160, 200);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));

    expectJointNear(rig, "left-elbow", 31, 86, 5);
    expectJointNear(rig, "left-hand", 8, 104, 5);
    expectJointNear(rig, "right-elbow", 111, 90, 5);
    expectJointNear(rig, "right-hand", 146, 112, 5);
  });

  it("keeps native artwork immutable and normalized joints stable across analysis scales", async () => {
    const source = await createAsymmetricHollowFigureArtwork(160, 200);
    const artwork640 = await resizeArtworkNearest(source, 512, 640);
    const artwork4x = await resizeArtworkNearest(artwork640, 2_048, 2_560);
    const nativeBytes = new Uint8ClampedArray(artwork4x.data);
    const nativeHash = artwork4x.sourceHash;
    const analysis640 = analyzeArtworkLocally(artwork640);
    const analysis4x = analyzeArtworkLocally(artwork4x);
    const [rig640, rig4x] = await Promise.all([
      createAutomaticRig(artwork640, analysis640),
      createAutomaticRig(artwork4x, analysis4x),
    ]);
    if (analysis640.bounds === null || analysis4x.bounds === null) {
      throw new Error("The scaled asymmetric fixtures must have foreground bounds.");
    }

    expect(artwork4x.width).toBe(2_048);
    expect(artwork4x.height).toBe(2_560);
    expect(artwork4x.sourceHash).toBe(nativeHash);
    expect(artwork4x.data.every((byte, index) => byte === nativeBytes[index])).toBe(true);
    expect(rig4x.sourceHash).toBe(`sha256:${nativeHash}`);
    expect(rig4x.artifacts.originalTexture).toMatchObject({
      width: artwork4x.width,
      height: artwork4x.height,
      contentHash: `sha256:${nativeHash}`,
    });
    expect(analysis4x.visualMask).toHaveLength(artwork4x.width * artwork4x.height);
    expect(analysis4x.supportMask).toHaveLength(artwork4x.width * artwork4x.height);

    for (const jointName of rig640.skeleton.jointNames) {
      const normalized640 = normalizedJointPosition(rig640, analysis640.bounds, jointName);
      const normalized4x = normalizedJointPosition(rig4x, analysis4x.bounds, jointName);
      expect.soft(normalized4x[0], `${jointName} x`).toBeCloseTo(normalized640[0], 2);
      expect.soft(normalized4x[1], `${jointName} y`).toBeCloseTo(normalized640[1], 2);
    }
  }, 20_000);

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
      expect(clip.loop).toBe(true);
      expect(clip.footContacts.length).toBeGreaterThan(0);
      expect(new Set(clip.bodyGroupDepth.map((entry) => entry.bodyGroup))).toEqual(
        new Set(rig.mesh.bodyGroupPerTriangle),
      );
      expect(clip.frames).toHaveLength(9);
      expect(clip.frames.map((frame) => frame.timeMs)).toEqual(
        CURATED_MOTION_FRAME_PHASES.map((phase) => clip.durationMs * phase),
      );
      expect(clip.frames[0]?.vertexPositions).toEqual(rig.mesh.restPositions);
      expect(maximumVertexDisplacement(clip, rig)).toBeGreaterThan(0.25);

      const firstCycle = sampleMotionClip(clip, clip.durationMs * 0.375);
      const thirdCycle = sampleMotionClip(clip, clip.durationMs * 2.375);
      expect(thirdCycle).toEqual(firstCycle);
    }
  });

  it("keeps walk and run root movement continuous across their loop boundaries", async () => {
    const rig = await createRig(40, 60);
    const clips = createCuratedMotionLibrary(rig);
    const width = meshWidth(rig);

    for (const [motionId, expectedSpan] of [
      ["walk", 0.22],
      ["run", 0.42],
    ] as const) {
      const clip = clipById(clips, motionId);
      const rootPositions = clip.frames.map((frame) => frame.rootTranslation[0]);
      const beforeWrap = sampleMotionClip(clip, clip.durationMs - 8).rootTranslation[0];
      const afterWrap = sampleMotionClip(clip, 8).rootTranslation[0];

      expect(rootPositions.at(-1)).toBe(rootPositions[0]);
      expect(Math.max(...rootPositions) - Math.min(...rootPositions)).toBeCloseTo(
        width * expectedSpan,
        10,
      );
      expect(afterWrap - beforeWrap).toBeCloseTo(
        sampleMotionClip(clip, 24).rootTranslation[0] - afterWrap,
        10,
      );
    }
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

  it.each(["walk", "run"] as const)(
    "stabilizes the planted foot against %s root motion and lean",
    async (motionId) => {
      const rig = await createRig(80, 120);
      const clip = clipById(createCuratedMotionLibrary(rig), motionId);
      const sample = sampleMotionClip(clip, clip.durationMs * 0.75);
      const rightFoot = jointPosition(rig, "right-foot");
      const leftFoot = jointPosition(rig, "left-foot");
      const plantedVertex = closestVertex(rig, bodyGroupVertices(rig, "right-leg"), rightFoot);
      const movingVertex = closestVertex(rig, bodyGroupVertices(rig, "left-leg"), leftFoot);
      const renderedOffsetX = (vertexIndex: number) =>
        (sample.vertexPositions[vertexIndex * 2] ?? 0) +
        sample.rootTranslation[0] -
        (rig.mesh.restPositions[vertexIndex * 2] ?? 0);

      expect(sample.activeFootJoints).toEqual(["right-foot"]);
      expect(Math.abs(renderedOffsetX(plantedVertex))).toBeLessThan(
        Math.abs(renderedOffsetX(movingVertex)) * 0.6,
      );
      const plantedBakedOffset =
        (sample.vertexPositions[plantedVertex * 2] ?? 0) -
        (rig.mesh.restPositions[plantedVertex * 2] ?? 0);
      expect(plantedBakedOffset * sample.rootTranslation[0]).toBeLessThan(0);
    },
  );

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
    const automaticApex = automaticWave.frames[4]?.vertexPositions;
    const correctedApex = correctedWave.frames[4]?.vertexPositions;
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

  it("deforms the whole Wave arm continuously from its skeleton", async () => {
    const artwork = await createOutstretchedReferenceFigureArtwork(220, 360);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const wave = clipById(createCuratedMotionLibrary(rig), "wave");
    const apex = wave.frames[4]?.vertexPositions;
    if (apex === undefined) {
      throw new Error("Wave needs an apex frame.");
    }

    const shoulder = jointPosition(rig, "right-shoulder");
    const elbow = jointPosition(rig, "right-elbow");
    const allVertices = Array.from(
      { length: rig.mesh.restPositions.length / 2 },
      (_, index) => index,
    );
    const innerArmVertex = closestVertex(rig, allVertices, [
      shoulder[0] + (elbow[0] - shoulder[0]) * 0.3,
      shoulder[1] + (elbow[1] - shoulder[1]) * 0.3,
    ]);
    const outerArmVertex = closestVertex(rig, allVertices, [
      shoulder[0] + (elbow[0] - shoulder[0]) * 0.7,
      shoulder[1] + (elbow[1] - shoulder[1]) * 0.7,
    ]);
    const innerLift =
      (rig.mesh.restPositions[innerArmVertex * 2 + 1] ?? 0) - (apex[innerArmVertex * 2 + 1] ?? 0);
    const outerLift =
      (rig.mesh.restPositions[outerArmVertex * 2 + 1] ?? 0) - (apex[outerArmVertex * 2 + 1] ?? 0);

    expect(innerLift).toBeGreaterThan(3.5);
    expect(outerLift).toBeGreaterThan(innerLift);
    expect(outerLift - innerLift).toBeLessThan(18);
  });

  it("keeps the torso out of the waving arm influence", async () => {
    const artwork = await createOutstretchedReferenceFigureArtwork(220, 360);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const wave = clipById(createCuratedMotionLibrary(rig), "wave");
    const clockwiseFrame = wave.frames[2]?.vertexPositions;
    if (clockwiseFrame === undefined) {
      throw new Error("Wave needs a clockwise frame.");
    }

    const torsoOnlyVertices = exclusiveBodyGroupVertices(rig, "torso");
    expect(torsoOnlyVertices.length).toBeGreaterThan(3);
    expect(
      Math.max(
        ...torsoOnlyVertices.map((vertexIndex) =>
          Math.abs(vertexOffset(rig, clockwiseFrame, vertexIndex)[1]),
        ),
      ),
    ).toBeLessThan(1e-8);
  });

  it("rotates the complete hand around its attached wrist during Wave", async () => {
    const artwork = await createOutstretchedReferenceFigureArtwork(220, 360, true);
    const rig = await createAutomaticRig(artwork, analyzeArtworkLocally(artwork));
    const wave = clipById(createCuratedMotionLibrary(rig), "wave");
    const clockwiseFrame = wave.frames[2]?.vertexPositions;
    const counterclockwiseFrame = wave.frames[6]?.vertexPositions;
    if (clockwiseFrame === undefined || counterclockwiseFrame === undefined) {
      throw new Error("Wave needs both wrist-rotation phases.");
    }

    const bindings = bindSkeletonToMesh(rig);
    const restJoints = resolveSkeletonJointPositions(bindings, rig.mesh.restPositions);
    const clockwiseJoints = resolveSkeletonJointPositions(bindings, clockwiseFrame);
    const counterclockwiseJoints = resolveSkeletonJointPositions(bindings, counterclockwiseFrame);
    const wristIndex = rig.skeleton.jointNames.indexOf("right-hand");
    const elbow = jointPosition(rig, "right-elbow");
    const restWrist = jointFromPositions(restJoints, wristIndex);
    const clockwiseWrist = jointFromPositions(clockwiseJoints, wristIndex);
    const counterclockwiseWrist = jointFromPositions(counterclockwiseJoints, wristIndex);
    const rightArmVertices = bodyGroupVertices(rig, "right-arm");
    const handTipVertex = closestVertex(rig, rightArmVertices, [restWrist[0], restWrist[1] - 13]);
    const longFingerVertex = closestVertex(rig, rightArmVertices, [
      restWrist[0],
      restWrist[1] + 30,
    ]);
    const forearmVertex = closestVertex(rig, rightArmVertices, [
      elbow[0] + (restWrist[0] - elbow[0]) * 0.3,
      elbow[1] + (restWrist[1] - elbow[1]) * 0.3,
    ]);

    const clockwiseHandTurn = angleChangeAroundPivot(
      rig.mesh.restPositions,
      restWrist,
      clockwiseFrame,
      clockwiseWrist,
      handTipVertex,
    );
    const counterclockwiseHandTurn = angleChangeAroundPivot(
      rig.mesh.restPositions,
      restWrist,
      counterclockwiseFrame,
      counterclockwiseWrist,
      handTipVertex,
    );
    const clockwiseLongFingerTurn = angleChangeAroundPivot(
      rig.mesh.restPositions,
      restWrist,
      clockwiseFrame,
      clockwiseWrist,
      longFingerVertex,
    );
    const counterclockwiseLongFingerTurn = angleChangeAroundPivot(
      rig.mesh.restPositions,
      restWrist,
      counterclockwiseFrame,
      counterclockwiseWrist,
      longFingerVertex,
    );
    const clockwiseForearmTurn = angleChangeAroundPivot(
      rig.mesh.restPositions,
      restWrist,
      clockwiseFrame,
      clockwiseWrist,
      forearmVertex,
    );
    const counterclockwiseForearmTurn = angleChangeAroundPivot(
      rig.mesh.restPositions,
      restWrist,
      counterclockwiseFrame,
      counterclockwiseWrist,
      forearmVertex,
    );

    expect(clockwiseHandTurn).toBeGreaterThan(0.35);
    expect(counterclockwiseHandTurn).toBeLessThan(-0.35);
    expect(clockwiseLongFingerTurn).toBeCloseTo(clockwiseHandTurn, 1);
    expect(counterclockwiseLongFingerTurn).toBeCloseTo(counterclockwiseHandTurn, 1);
    expect(clockwiseHandTurn - clockwiseForearmTurn).toBeGreaterThan(0.3);
    expect(counterclockwiseHandTurn - counterclockwiseForearmTurn).toBeLessThan(-0.3);
    expect(radiusFromPivot(clockwiseFrame, clockwiseWrist, handTipVertex)).toBeCloseTo(
      radiusFromPivot(rig.mesh.restPositions, restWrist, handTipVertex),
      0,
    );
    expect(
      radiusFromPivot(counterclockwiseFrame, counterclockwiseWrist, handTipVertex),
    ).toBeCloseTo(radiusFromPivot(rig.mesh.restPositions, restWrist, handTipVertex), 0);
    expect(radiusFromPivot(clockwiseFrame, clockwiseWrist, longFingerVertex)).toBeCloseTo(
      radiusFromPivot(rig.mesh.restPositions, restWrist, longFingerVertex),
      0,
    );
    expect(
      radiusFromPivot(counterclockwiseFrame, counterclockwiseWrist, longFingerVertex),
    ).toBeCloseTo(radiusFromPivot(rig.mesh.restPositions, restWrist, longFingerVertex), 0);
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
  const artwork = await createStickFigureArtwork(width, height);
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

async function createFilledHollowFaceArtwork(
  width: number,
  height: number,
): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const ink = [45, 30, 60, 255] as const;
  paintCircle(data, width, height, 60, 45, 32, [255, 250, 240, 255]);
  drawRing(data, width, height, 60, 45, 32, 3, ink);
  drawThickSegment(data, width, height, 43, 18, 49, 7, 3, [247, 181, 54, 255]);
  drawThickSegment(data, width, height, 49, 7, 55, 20, 3, [247, 181, 54, 255]);
  drawThickSegment(data, width, height, 55, 20, 63, 8, 3, [247, 181, 54, 255]);
  drawThickSegment(data, width, height, 63, 8, 70, 21, 3, [247, 181, 54, 255]);
  drawThickSegment(data, width, height, 70, 21, 78, 12, 3, [247, 181, 54, 255]);
  paintCircle(data, width, height, 50, 49, 3, [43, 138, 198, 255]);
  paintCircle(data, width, height, 70, 49, 3, [43, 138, 198, 255]);
  drawThickSegment(data, width, height, 50, 62, 70, 62, 3, [240, 100, 85, 255]);
  drawThickSegment(data, width, height, 60, 77, 60, 150, 3, ink);
  drawThickSegment(data, width, height, 60, 100, 30, 125, 3, ink);
  drawThickSegment(data, width, height, 60, 100, 90, 125, 3, ink);
  drawThickSegment(data, width, height, 60, 150, 42, 210, 3, ink);
  drawThickSegment(data, width, height, 60, 150, 78, 210, 3, ink);
  return createCanonicalArtwork({ width, height, data });
}

async function createFusedFaceArtwork(width: number, height: number): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const ink = [45, 30, 60, 255] as const;
  const hair = [247, 181, 54, 255] as const;
  drawRing(data, width, height, 110, 70, 34, 4, ink);
  drawThickSegment(data, width, height, 110, 104, 110, 160, 4, ink);
  drawThickSegment(data, width, height, 110, 160, 35, 160, 4, ink);
  drawThickSegment(data, width, height, 110, 160, 185, 160, 4, ink);
  drawThickSegment(data, width, height, 110, 160, 110, 350, 4, ink);
  drawThickSegment(data, width, height, 110, 350, 72, 510, 4, ink);
  drawThickSegment(data, width, height, 110, 350, 148, 510, 4, ink);
  drawThickSegment(data, width, height, 82, 47, 92, 20, 4, hair);
  drawThickSegment(data, width, height, 92, 20, 102, 46, 4, hair);
  drawThickSegment(data, width, height, 102, 46, 113, 22, 4, hair);
  drawThickSegment(data, width, height, 113, 22, 124, 48, 4, hair);
  drawThickSegment(data, width, height, 124, 48, 136, 27, 4, hair);
  paintCircle(data, width, height, 100, 68, 3, [43, 138, 198, 255]);
  paintCircle(data, width, height, 120, 68, 3, [65, 150, 100, 255]);
  drawThickSegment(data, width, height, 98, 84, 122, 84, 4, [240, 100, 85, 255]);
  return createCanonicalArtwork({ width, height, data });
}

async function createAntialiasedBridgeFaceArtwork(
  width: number,
  height: number,
): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const ink = [39, 32, 56, 255] as const;
  for (let pixelIndex = 0; pixelIndex < width * height; pixelIndex += 1) {
    data.set([255, 250, 240, 255], pixelIndex * 4);
  }
  drawRing(data, width, height, 110, 70, 34, 4, ink);
  drawThickSegment(data, width, height, 110, 104, 110, 160, 4, ink);
  drawThickSegment(data, width, height, 110, 160, 35, 160, 4, ink);
  drawThickSegment(data, width, height, 110, 160, 185, 160, 4, ink);
  drawThickSegment(data, width, height, 110, 160, 110, 350, 4, ink);
  drawThickSegment(data, width, height, 110, 350, 72, 510, 4, ink);
  drawThickSegment(data, width, height, 110, 350, 148, 510, 4, ink);
  drawThickSegment(data, width, height, 82, 47, 92, 20, 4, [244, 185, 66, 255]);
  drawThickSegment(data, width, height, 92, 20, 102, 46, 4, [244, 185, 66, 255]);
  drawThickSegment(data, width, height, 102, 46, 113, 22, 4, [244, 185, 66, 255]);
  drawThickSegment(data, width, height, 113, 22, 124, 48, 4, [244, 185, 66, 255]);
  drawThickSegment(data, width, height, 124, 48, 136, 27, 4, [244, 185, 66, 255]);
  paintCircle(data, width, height, 100, 68, 3, [43, 138, 198, 255]);
  paintCircle(data, width, height, 120, 68, 3, [65, 150, 100, 255]);
  drawThickSegment(data, width, height, 98, 84, 122, 84, 4, [239, 106, 82, 255]);
  drawThickSegment(data, width, height, 122, 88, 110, 103, 1, [235, 230, 222, 255]);
  return createCanonicalArtwork({ width, height, data });
}

async function createStickFigureArtwork(width: number, height: number): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const centerX = width * 0.5;
  const color = [45, 30, 60, 255] as const;
  drawThickSegment(data, width, height, centerX, height * 0.27, centerX, height * 0.78, 3, color);
  drawThickSegment(
    data,
    width,
    height,
    centerX,
    height * 0.36,
    width * 0.12,
    height * 0.58,
    3,
    color,
  );
  drawThickSegment(
    data,
    width,
    height,
    centerX,
    height * 0.36,
    width * 0.88,
    height * 0.58,
    3,
    color,
  );
  drawThickSegment(
    data,
    width,
    height,
    centerX,
    height * 0.78,
    width * 0.35,
    height * 0.96,
    3,
    color,
  );
  drawThickSegment(
    data,
    width,
    height,
    centerX,
    height * 0.78,
    width * 0.65,
    height * 0.96,
    3,
    color,
  );
  drawRing(data, width, height, centerX, height * 0.16, width * 0.12, 3, color);
  return createCanonicalArtwork({ width, height, data });
}

async function createHollowFigureArtwork(width: number, height: number): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const color = [45, 30, 60, 255] as const;
  const left = width * 0.34;
  const right = width * 0.66;
  const top = height * 0.34;
  const bottom = height * 0.78;
  drawThickSegment(data, width, height, left, top, left, bottom, 3, color);
  drawThickSegment(data, width, height, right, top, right, bottom, 3, color);
  drawThickSegment(data, width, height, left, top, right, top, 3, color);
  drawThickSegment(data, width, height, left, bottom, right, bottom, 3, color);
  drawThickSegment(data, width, height, left, top, width * 0.08, height * 0.56, 3, color);
  drawThickSegment(data, width, height, right, top, width * 0.92, height * 0.56, 3, color);
  drawThickSegment(data, width, height, left, bottom, width * 0.28, height * 0.97, 3, color);
  drawThickSegment(data, width, height, right, bottom, width * 0.72, height * 0.97, 3, color);
  drawRing(data, width, height, width * 0.5, height * 0.16, width * 0.12, 3, color);
  return createCanonicalArtwork({ width, height, data });
}

async function createDrawnHangingArmFixture(frontArm: "left-arm" | "right-arm"): Promise<{
  readonly artwork: CanonicalArtwork;
  readonly document: DrawingDocument;
}> {
  const width = 220;
  const height = 360;
  const ink = "#2d1e3c";
  const baseStrokes: readonly Omit<DrawingStroke, "id">[] = [
    {
      tool: "circle",
      color: ink,
      size: 6,
      points: [
        { x: 80, y: 40, pressure: 0.2 },
        { x: 140, y: 100, pressure: 0.8 },
      ],
    },
    brushStroke(ink, [
      [90, 130, 0.35],
      [90, 250, 0.7],
    ]),
    brushStroke(ink, [
      [90, 130, 0.4],
      [130, 130, 0.75],
    ]),
    brushStroke(ink, [
      [130, 130, 0.45],
      [130, 250, 0.8],
    ]),
    brushStroke(ink, [
      [90, 250, 0.3],
      [130, 250, 0.65],
    ]),
    brushStroke(ink, [
      [100, 250, 0.25],
      [90, 335, 0.9],
    ]),
    brushStroke(ink, [
      [120, 250, 0.3],
      [130, 335, 0.85],
    ]),
  ];
  const leftArm = brushStroke(ink, [
    [90, 145, 0.3],
    [60, 160, 0.55],
    [60, 280, 0.95],
  ]);
  const rightArm = brushStroke(ink, [
    [130, 145, 0.25],
    [160, 160, 0.6],
    [160, 280, 0.9],
  ]);
  const ordered = [
    ...baseStrokes,
    ...(frontArm === "right-arm" ? [leftArm, rightArm] : [rightArm, leftArm]),
  ];
  const strokes = ordered.map((stroke, index): DrawingStroke => ({ ...stroke, id: index + 1 }));
  const document: DrawingDocument = { width, height, strokes };
  const data = new Uint8ClampedArray(width * height * 4);
  const color = [45, 30, 60, 255] as const;
  for (const stroke of strokes) {
    if (stroke.tool === "circle") {
      drawRing(data, width, height, 110, 70, 30, stroke.size / 2, color);
      continue;
    }
    for (let index = 1; index < stroke.points.length; index += 1) {
      const start = stroke.points[index - 1];
      const end = stroke.points[index];
      if (start !== undefined && end !== undefined) {
        drawThickSegment(
          data,
          width,
          height,
          start.x,
          start.y,
          end.x,
          end.y,
          stroke.size / 2,
          color,
        );
      }
    }
  }
  return { artwork: await createCanonicalArtwork({ width, height, data }), document };
}

function brushStroke(
  color: string,
  points: readonly (readonly [x: number, y: number, pressure: number])[],
): Omit<DrawingStroke, "id"> {
  return {
    tool: "brush",
    color,
    size: 6,
    points: points.map(([x, y, pressure]) => ({ x, y, pressure })),
  };
}

async function createHangingArmFigureArtwork(
  width: number,
  height: number,
): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const color = [45, 30, 60, 255] as const;
  drawRing(data, width, height, 110, 50, 28, 3, color);
  for (let y = 82; y <= 260; y += 1) {
    for (let x = 80; x <= 140; x += 1) {
      data.set(color, (y * width + x) * 4);
    }
  }
  drawThickSegment(data, width, height, 52, 125, 52, 225, 3, color);
  drawThickSegment(data, width, height, 96, 260, 90, 340, 3, color);
  drawThickSegment(data, width, height, 124, 260, 130, 340, 3, color);
  return createCanonicalArtwork({ width, height, data });
}

async function createOffCenterStickFigureArtwork(
  width: number,
  height: number,
): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const color = [45, 30, 60, 255] as const;
  drawRing(data, width, height, 100, 70, 30, 3, color);
  drawThickSegment(data, width, height, 100, 100, 102, 150, 3, color);
  drawThickSegment(data, width, height, 102, 150, 110, 245, 3, color);
  drawThickSegment(data, width, height, 102, 150, 60, 185, 3, color);
  drawThickSegment(data, width, height, 60, 185, 8, 215, 3, color);
  drawThickSegment(data, width, height, 102, 150, 155, 165, 3, color);
  drawThickSegment(data, width, height, 155, 165, 215, 195, 3, color);
  drawThickSegment(data, width, height, 110, 245, 85, 320, 3, color);
  drawThickSegment(data, width, height, 110, 245, 140, 320, 3, color);
  drawThickSegment(data, width, height, 85, 320, 65, 320, 3, color);
  drawThickSegment(data, width, height, 140, 320, 160, 320, 3, color);
  return createCanonicalArtwork({ width, height, data });
}

async function createAsymmetricHollowFigureArtwork(
  width: number,
  height: number,
): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const color = [45, 30, 60, 255] as const;
  drawRing(data, width, height, 60, 32, 19, 3, color);
  drawThickSegment(data, width, height, 60, 51, 64, 67, 3, color);
  drawThickSegment(data, width, height, 53, 68, 55, 143, 3, color);
  drawThickSegment(data, width, height, 75, 68, 74, 143, 3, color);
  drawThickSegment(data, width, height, 53, 68, 75, 68, 3, color);
  drawThickSegment(data, width, height, 55, 143, 74, 143, 3, color);
  drawThickSegment(data, width, height, 53, 68, 8, 104, 3, color);
  drawThickSegment(data, width, height, 75, 68, 146, 112, 3, color);
  drawThickSegment(data, width, height, 55, 143, 48, 194, 3, color);
  drawThickSegment(data, width, height, 74, 143, 82, 194, 3, color);
  drawThickSegment(data, width, height, 48, 194, 34, 194, 3, color);
  drawThickSegment(data, width, height, 82, 194, 97, 194, 3, color);
  return createCanonicalArtwork({ width, height, data });
}

async function createReportedAsymmetricHollowFigureArtwork(
  width: number,
  height: number,
): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const color = [45, 30, 60, 255] as const;
  drawRing(data, width, height, 123, 91, 30, 4, color);
  drawThickSegment(data, width, height, 99, 59, 106, 35, 4, color);
  drawThickSegment(data, width, height, 106, 35, 114, 62, 4, color);
  drawThickSegment(data, width, height, 114, 62, 124, 32, 4, color);
  drawThickSegment(data, width, height, 124, 32, 132, 61, 4, color);
  drawThickSegment(data, width, height, 132, 61, 145, 42, 4, color);
  drawThickSegment(data, width, height, 145, 42, 148, 72, 4, color);
  drawThickSegment(data, width, height, 123, 121, 120, 135, 3, color);
  drawThickSegment(data, width, height, 103, 140, 88, 180, 3, color);
  drawThickSegment(data, width, height, 88, 180, 82, 223, 3, color);
  drawThickSegment(data, width, height, 82, 223, 90, 242, 3, color);
  drawThickSegment(data, width, height, 139, 145, 136, 184, 3, color);
  drawThickSegment(data, width, height, 136, 184, 134, 220, 3, color);
  drawThickSegment(data, width, height, 134, 220, 113, 247, 3, color);
  drawThickSegment(data, width, height, 90, 242, 102, 249, 3, color);
  drawThickSegment(data, width, height, 102, 249, 113, 247, 3, color);
  drawThickSegment(data, width, height, 103, 140, 74, 139, 3, color);
  drawThickSegment(data, width, height, 74, 139, 39, 138, 3, color);
  drawThickSegment(data, width, height, 39, 123, 39, 153, 3, color);
  drawThickSegment(data, width, height, 139, 145, 174, 145, 3, color);
  drawThickSegment(data, width, height, 174, 145, 222, 140, 3, color);
  drawThickSegment(data, width, height, 222, 122, 222, 159, 3, color);
  drawThickSegment(data, width, height, 90, 242, 78, 273, 3, color);
  drawThickSegment(data, width, height, 78, 273, 63, 321, 3, color);
  drawThickSegment(data, width, height, 63, 321, 31, 306, 3, color);
  drawThickSegment(data, width, height, 113, 247, 120, 281, 3, color);
  drawThickSegment(data, width, height, 120, 281, 120, 331, 3, color);
  drawThickSegment(data, width, height, 120, 331, 158, 331, 3, color);
  return createCanonicalArtwork({ width, height, data });
}

async function createOutstretchedReferenceFigureArtwork(
  width: number,
  height: number,
  includeHands = false,
): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  const color = [45, 30, 60, 255] as const;
  drawRing(data, width, height, 110, 74, 30, 3, color);
  drawThickSegment(data, width, height, 94, 25, 104, 17, 3, color);
  drawThickSegment(data, width, height, 104, 17, 114, 27, 3, color);
  drawThickSegment(data, width, height, 114, 27, 124, 18, 3, color);
  drawThickSegment(data, width, height, 124, 18, 134, 28, 3, color);
  drawThickSegment(data, width, height, 110, 104, 110, 145, 3, color);
  drawThickSegment(data, width, height, 110, 145, 90, 165, 3, color);
  drawThickSegment(data, width, height, 110, 145, 130, 165, 3, color);
  drawThickSegment(data, width, height, 90, 165, 88, 225, 3, color);
  drawThickSegment(data, width, height, 88, 225, 100, 245, 3, color);
  drawThickSegment(data, width, height, 130, 165, 132, 225, 3, color);
  drawThickSegment(data, width, height, 132, 225, 120, 245, 3, color);
  drawThickSegment(data, width, height, 100, 245, 120, 245, 3, color);
  drawThickSegment(data, width, height, 90, 165, 50, 175, 3, color);
  drawThickSegment(data, width, height, 50, 175, 12, 172, 3, color);
  drawThickSegment(data, width, height, 130, 165, 170, 158, 3, color);
  drawThickSegment(data, width, height, 170, 158, 208, 158, 3, color);
  if (includeHands) {
    drawThickSegment(data, width, height, 12, 158, 12, 186, 3, color);
    drawThickSegment(data, width, height, 208, 144, 208, 190, 3, color);
  }
  drawThickSegment(data, width, height, 100, 245, 95, 285, 3, color);
  drawThickSegment(data, width, height, 95, 285, 93, 328, 3, color);
  drawThickSegment(data, width, height, 93, 328, 65, 328, 3, color);
  drawThickSegment(data, width, height, 120, 245, 125, 285, 3, color);
  drawThickSegment(data, width, height, 125, 285, 127, 328, 3, color);
  drawThickSegment(data, width, height, 127, 328, 155, 328, 3, color);
  return createCanonicalArtwork({ width, height, data });
}

async function createCrownedStickFigureArtwork(): Promise<CanonicalArtwork> {
  const width = 295;
  const height = 406;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = 255;
    data[index + 1] = 250;
    data[index + 2] = 240;
    data[index + 3] = 255;
  }
  const ink = [45, 30, 60, 255] as const;
  const crown = [248, 177, 48, 255] as const;
  drawRing(data, width, height, 122, 105, 48, 3, ink);
  drawThickSegment(data, width, height, 85, 101, 90, 50, 3, crown);
  drawThickSegment(data, width, height, 90, 50, 108, 82, 3, crown);
  drawThickSegment(data, width, height, 108, 82, 116, 44, 3, crown);
  drawThickSegment(data, width, height, 116, 44, 130, 81, 3, crown);
  drawThickSegment(data, width, height, 130, 81, 142, 46, 3, crown);
  drawThickSegment(data, width, height, 142, 46, 151, 82, 3, crown);
  drawThickSegment(data, width, height, 151, 82, 164, 48, 3, crown);
  drawThickSegment(data, width, height, 164, 48, 160, 102, 3, crown);
  drawThickSegment(data, width, height, 122, 153, 122, 283, 3, ink);
  drawThickSegment(data, width, height, 122, 179, 44, 214, 3, ink);
  drawThickSegment(data, width, height, 44, 214, 38, 192, 3, ink);
  drawThickSegment(data, width, height, 44, 214, 52, 230, 3, ink);
  drawThickSegment(data, width, height, 122, 179, 205, 214, 3, ink);
  drawThickSegment(data, width, height, 205, 214, 198, 225, 3, ink);
  drawThickSegment(data, width, height, 205, 214, 211, 193, 3, ink);
  drawThickSegment(data, width, height, 122, 283, 100, 358, 3, ink);
  drawThickSegment(data, width, height, 100, 358, 60, 359, 3, ink);
  drawThickSegment(data, width, height, 122, 283, 166, 357, 3, ink);
  drawThickSegment(data, width, height, 166, 357, 211, 358, 3, ink);
  return createCanonicalArtwork({ width, height, data });
}

async function createCurvedHipAttachmentArtwork(): Promise<CanonicalArtwork> {
  const width = 220;
  const height = 340;
  const data = new Uint8ClampedArray(width * height * 4);
  const ink = [45, 30, 60, 255] as const;
  drawRing(data, width, height, 110, 55, 30, 3, ink);
  drawThickSegment(data, width, height, 110, 85, 110, 115, 3, ink);
  drawThickSegment(data, width, height, 85, 130, 20, 130, 3, ink);
  drawThickSegment(data, width, height, 135, 130, 200, 130, 3, ink);
  drawThickSegment(data, width, height, 85, 130, 80, 195, 3, ink);
  drawThickSegment(data, width, height, 80, 195, 95, 225, 3, ink);
  drawThickSegment(data, width, height, 135, 130, 140, 190, 3, ink);
  drawThickSegment(data, width, height, 140, 190, 120, 220, 3, ink);
  drawThickSegment(data, width, height, 95, 225, 108, 235, 3, ink);
  drawThickSegment(data, width, height, 108, 235, 120, 220, 3, ink);
  drawThickSegment(data, width, height, 95, 225, 88, 275, 3, ink);
  drawThickSegment(data, width, height, 88, 275, 82, 325, 3, ink);
  drawThickSegment(data, width, height, 82, 325, 62, 325, 3, ink);
  drawThickSegment(data, width, height, 120, 220, 130, 270, 3, ink);
  drawThickSegment(data, width, height, 130, 270, 135, 325, 3, ink);
  drawThickSegment(data, width, height, 135, 325, 155, 325, 3, ink);
  drawThickSegment(data, width, height, 99, 52, 103, 52, 2, [43, 138, 198, 255]);
  drawThickSegment(data, width, height, 117, 52, 121, 52, 2, [43, 138, 198, 255]);
  drawThickSegment(data, width, height, 101, 69, 119, 69, 2, [240, 100, 85, 255]);
  return createCanonicalArtwork({ width, height, data });
}

async function createSingleLowerBodyArtwork(
  silhouette: "skirt" | "dress" | "mermaid",
): Promise<CanonicalArtwork> {
  const width = 220;
  const height = 360;
  const data = new Uint8ClampedArray(width * height * 4);
  const color = [45, 30, 60, 255] as const;
  const bodyTop = 105;
  const bodyBottom = 330;

  for (let y = bodyTop; y <= bodyBottom; y += 1) {
    const progress = (y - bodyTop) / (bodyBottom - bodyTop);
    const halfWidth =
      silhouette === "skirt"
        ? 22 + 54 * Math.max(0, (progress - 0.3) / 0.7)
        : silhouette === "dress"
          ? 25 + 18 * progress
          : 26 - 18 * progress;
    for (let x = Math.ceil(110 - halfWidth); x <= Math.floor(110 + halfWidth); x += 1) {
      data.set(color, (y * width + x) * 4);
    }
  }

  drawRing(data, width, height, 110, 65, 34, 4, color);
  drawThickSegment(data, width, height, 110, 99, 110, bodyTop, 5, color);
  drawThickSegment(data, width, height, 88, 135, 55, 158, 5, color);
  drawThickSegment(data, width, height, 55, 158, 15, 178, 5, color);
  drawThickSegment(data, width, height, 132, 135, 165, 158, 5, color);
  drawThickSegment(data, width, height, 165, 158, 205, 178, 5, color);
  return createCanonicalArtwork({ width, height, data });
}

function drawThickSegment(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  radius: number,
  color: readonly [number, number, number, number],
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(endX - startX, endY - startY) * 2));
  for (let step = 0; step <= steps; step += 1) {
    const progress = step / steps;
    paintCircle(
      data,
      width,
      height,
      startX + (endX - startX) * progress,
      startY + (endY - startY) * progress,
      radius,
      color,
    );
  }
}

function drawRing(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  ringRadius: number,
  strokeRadius: number,
  color: readonly [number, number, number, number],
): void {
  const steps = Math.ceil(ringRadius * Math.PI * 4);
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2;
    paintCircle(
      data,
      width,
      height,
      centerX + Math.cos(angle) * ringRadius,
      centerY + Math.sin(angle) * ringRadius,
      strokeRadius,
      color,
    );
  }
}

function paintCircle(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  radius: number,
  color: readonly [number, number, number, number],
): void {
  const minimumX = Math.max(0, Math.floor(centerX - radius));
  const maximumX = Math.min(width - 1, Math.ceil(centerX + radius));
  const minimumY = Math.max(0, Math.floor(centerY - radius));
  const maximumY = Math.min(height - 1, Math.ceil(centerY + radius));
  for (let y = minimumY; y <= maximumY; y += 1) {
    for (let x = minimumX; x <= maximumX; x += 1) {
      if (Math.hypot(x - centerX, y - centerY) <= radius) {
        data.set(color, (y * width + x) * 4);
      }
    }
  }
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

function normalizedJointPosition(
  rig: RigArtifact,
  bounds: NonNullable<ReturnType<typeof analyzeArtworkLocally>["bounds"]>,
  name: string,
): readonly [number, number] {
  const [x, y] = jointPosition(rig, name);
  return [(x - bounds.x) / (bounds.width - 1), (y - bounds.y) / (bounds.height - 1)];
}

function expectJointNear(
  rig: RigArtifact,
  name: string,
  expectedX: number,
  expectedY: number,
  maximumDistance: number,
): void {
  const [x, y] = jointPosition(rig, name);
  expect(
    Math.hypot(x - expectedX, y - expectedY),
    `${name} was (${x.toFixed(1)}, ${y.toFixed(1)}), expected (${expectedX}, ${expectedY})`,
  ).toBeLessThanOrEqual(maximumDistance);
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

async function resizeArtworkNearest(
  artwork: CanonicalArtwork,
  width: number,
  height: number,
): Promise<CanonicalArtwork> {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(artwork.height - 1, Math.floor(((y + 0.5) * artwork.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(artwork.width - 1, Math.floor(((x + 0.5) * artwork.width) / width));
      const sourceIndex = (sourceY * artwork.width + sourceX) * 4;
      data.set(artwork.data.subarray(sourceIndex, sourceIndex + 4), (y * width + x) * 4);
    }
  }
  return createCanonicalArtwork({ width, height, data });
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

function exclusiveBodyGroupVertices(rig: RigArtifact, group: string): readonly number[] {
  const groupsByVertex = Array.from(
    { length: rig.mesh.restPositions.length / 2 },
    () => new Set<string>(),
  );
  rig.mesh.bodyGroupPerTriangle.forEach((triangleGroup, triangleIndex) => {
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = rig.mesh.triangleIndices[triangleIndex * 3 + corner];
      if (vertex !== undefined) {
        groupsByVertex[vertex]?.add(triangleGroup);
      }
    }
  });
  return groupsByVertex.flatMap((groups, vertexIndex) =>
    groups.size === 1 && groups.has(group) ? [vertexIndex] : [],
  );
}

function bodyGroupNearestPoint(rig: RigArtifact, x: number, y: number): string {
  let closestGroup = "torso";
  let closestDistance = Number.POSITIVE_INFINITY;
  for (
    let triangleIndex = 0;
    triangleIndex < rig.mesh.bodyGroupPerTriangle.length;
    triangleIndex += 1
  ) {
    const vertices = [0, 1, 2].map(
      (corner) => rig.mesh.triangleIndices[triangleIndex * 3 + corner] ?? 0,
    );
    const centerX =
      vertices.reduce((sum, vertex) => sum + (rig.mesh.restPositions[vertex * 2] ?? 0), 0) / 3;
    const centerY =
      vertices.reduce((sum, vertex) => sum + (rig.mesh.restPositions[vertex * 2 + 1] ?? 0), 0) / 3;
    const distance = Math.hypot(centerX - x, centerY - y);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestGroup = rig.mesh.bodyGroupPerTriangle[triangleIndex] ?? "torso";
    }
  }
  return closestGroup;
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

function vertexOffset(
  rig: RigArtifact,
  posed: readonly number[],
  vertexIndex: number,
): readonly [number, number] {
  return [
    (posed[vertexIndex * 2] ?? 0) - (rig.mesh.restPositions[vertexIndex * 2] ?? 0),
    (posed[vertexIndex * 2 + 1] ?? 0) - (rig.mesh.restPositions[vertexIndex * 2 + 1] ?? 0),
  ];
}

function jointFromPositions(
  positions: readonly number[],
  jointIndex: number,
): readonly [number, number] {
  if (jointIndex < 0) {
    throw new Error("Expected the wrist joint in the resolved skeleton.");
  }
  return [positions[jointIndex * 2] ?? 0, positions[jointIndex * 2 + 1] ?? 0];
}

function angleChangeAroundPivot(
  restPositions: readonly number[],
  restPivot: readonly [number, number],
  posedPositions: readonly number[],
  posedPivot: readonly [number, number],
  vertexIndex: number,
): number {
  const restAngle = Math.atan2(
    (restPositions[vertexIndex * 2 + 1] ?? 0) - restPivot[1],
    (restPositions[vertexIndex * 2] ?? 0) - restPivot[0],
  );
  const posedAngle = Math.atan2(
    (posedPositions[vertexIndex * 2 + 1] ?? 0) - posedPivot[1],
    (posedPositions[vertexIndex * 2] ?? 0) - posedPivot[0],
  );
  return Math.atan2(Math.sin(posedAngle - restAngle), Math.cos(posedAngle - restAngle));
}

function radiusFromPivot(
  positions: readonly number[],
  pivot: readonly [number, number],
  vertexIndex: number,
): number {
  return Math.hypot(
    (positions[vertexIndex * 2] ?? 0) - pivot[0],
    (positions[vertexIndex * 2 + 1] ?? 0) - pivot[1],
  );
}

function clipById(clips: readonly MotionClip[], id: string): MotionClip {
  const clip = clips.find((candidate) => candidate.id === id);
  if (clip === undefined) {
    throw new Error(`Missing expected clip ${id}.`);
  }
  return clip;
}

function bodyGroupDepth(clip: MotionClip): ReadonlyMap<string, number> {
  return new Map(clip.bodyGroupDepth.map(({ bodyGroup, depth }) => [bodyGroup, depth]));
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
