import {
  deepFreezeContract,
  type FaceControlRegion,
  type MeshContract,
  parseRigArtifact,
  RIG_FORMAT_VERSION,
  type RigArtifact,
  type SourceDrawingMetadata,
  type SourceHash,
} from "@doodle-life/rig-format";

import {
  type ArtworkBounds,
  type LocalArtworkAnalysis,
  measureCharacterMask,
} from "../artwork/analysis";
import { assertValidPixels, type CanonicalArtwork, type RgbaPixels } from "../artwork/core";
import type { DrawingDocument, DrawingPoint, DrawingStroke } from "../artwork/drawing";
import { analyzeRasterSkeleton, type RasterSkeletonAnalysis } from "./rasterSkeleton";
import { type BodyGroupPolyline, createContourSupportMesh } from "./supportMesh";

export const ANALYSIS_LONG_EDGE_LIMIT = 1_024;

const SHA_256_PATTERN = /^[0-9a-f]{64}$/u;
const SPARSE_FEATURE_BACKGROUND_DISTANCE = 90;
const MAX_FACE_CANDIDATES_PER_TARGET = 6;
const MAX_FACE_CANDIDATE_SCORE = 1.35;
const MAX_DRAWN_HAND_RISE = 0.18;
const MAX_DRAWN_SHOULDER_LEVEL_DIFFERENCE = 0.12;

const JOINT_NAMES = [
  "pelvis",
  "torso",
  "head",
  "left-shoulder",
  "left-elbow",
  "left-hand",
  "right-shoulder",
  "right-elbow",
  "right-hand",
  "left-hip",
  "left-knee",
  "left-foot",
  "right-hip",
  "right-knee",
  "right-foot",
] as const;

const PARENT_INDICES = [-1, 0, 1, 1, 3, 4, 1, 6, 7, 0, 9, 10, 0, 12, 13] as const;
const LEG_JOINT_INDICES = [9, 10, 11, 12, 13, 14] as const;

const BODY_GROUP_JOINT_CHAINS = [
  { group: "head", joints: [2] },
  { group: "torso", joints: [1, 0] },
  { group: "left-arm", joints: [3, 4, 5] },
  { group: "right-arm", joints: [6, 7, 8] },
  { group: "left-leg", joints: [9, 10, 11] },
  { group: "right-leg", joints: [12, 13, 14] },
] as const;

interface NormalizedPoint {
  readonly x: number;
  readonly y: number;
}

interface HorizontalSpan {
  readonly left: number;
  readonly right: number;
}

interface VerticalSpan {
  readonly top: number;
  readonly bottom: number;
}

interface PixelPoint {
  readonly x: number;
  readonly y: number;
}

interface PixelBounds {
  readonly minimumX: number;
  readonly maximumX: number;
  readonly minimumY: number;
  readonly maximumY: number;
}

interface FaceTarget {
  readonly name: "left-eye" | "right-eye" | "mouth";
  readonly expectedX: number;
  readonly expectedY: number;
  readonly bounds: PixelBounds;
}

interface FaceCandidate {
  readonly pixels: readonly number[];
  readonly score: number;
}

interface LocalAnalysisMaskInput {
  readonly width: number;
  readonly height: number;
  readonly visualMask: Uint8ClampedArray;
  readonly bounds: ArtworkBounds | null;
  readonly mode: LocalArtworkAnalysis["mode"];
}

interface FaceAnalysisInput {
  readonly bounds: LocalAnalysisMaskInput["bounds"];
  readonly visualMask: Uint8ClampedArray;
  readonly estimatedBackground: LocalArtworkAnalysis["estimatedBackground"];
}

interface LowerLimbTrace {
  readonly knee: PixelPoint;
  readonly foot: PixelPoint;
}

interface UpperLimbTrace {
  readonly shoulder: PixelPoint;
  readonly elbow: PixelPoint;
  readonly hand: PixelPoint;
}

interface JointInference {
  readonly confidence: readonly number[];
  readonly enabled: readonly boolean[];
  readonly hasSeparatedLegs: boolean;
  readonly measured: readonly boolean[];
  readonly points: readonly NormalizedPoint[];
}

export interface StrokeGraphNode {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly kind: "endpoint" | "intersection";
  readonly degree: number;
  readonly strokeOrders: readonly number[];
}

export interface StrokeGraphEdge {
  readonly id: number;
  readonly startNode: number;
  readonly endNode: number;
  readonly strokeOrder: number;
  readonly length: number;
}

export interface StrokeConnectivityGraph {
  readonly nodes: readonly StrokeGraphNode[];
  readonly edges: readonly StrokeGraphEdge[];
}

interface StrokeEvent {
  readonly distance: number;
  readonly x: number;
  readonly y: number;
  readonly endpoint: boolean;
}

interface StrokeArmInference {
  readonly elbow: NormalizedPoint;
  readonly hand: NormalizedPoint;
  readonly shoulder: NormalizedPoint;
  readonly strokeOrder: number;
}

interface DrawnArmInference {
  readonly left: StrokeArmInference | null;
  readonly right: StrokeArmInference | null;
}

const JOINT_POINTS: readonly NormalizedPoint[] = [
  { x: 0.5, y: 0.7 },
  { x: 0.5, y: 0.39 },
  { x: 0.5, y: 0.18 },
  { x: 0.38, y: 0.36 },
  { x: 0.22, y: 0.44 },
  { x: 0.08, y: 0.54 },
  { x: 0.62, y: 0.36 },
  { x: 0.78, y: 0.44 },
  { x: 0.92, y: 0.54 },
  { x: 0.44, y: 0.78 },
  { x: 0.42, y: 0.89 },
  { x: 0.38, y: 0.98 },
  { x: 0.56, y: 0.78 },
  { x: 0.58, y: 0.89 },
  { x: 0.62, y: 0.98 },
];

const TEMPLATE_FALLBACK_CONFIDENCE = [
  0.28, 0.3, 0.26, 0.24, 0.16, 0.12, 0.24, 0.16, 0.12, 0.24, 0.16, 0.12, 0.24, 0.16, 0.12,
] as const;

/**
 * Builds an immediate geometry-only rig from local mask analysis. Artifact
 * URIs identify canonical local assets; they never embed or invent RGB data.
 */
export async function createAutomaticRig(
  artwork: CanonicalArtwork & { readonly sourceDrawing?: DrawingDocument },
  analysis: LocalArtworkAnalysis,
): Promise<RigArtifact> {
  assertValidInputs(artwork, analysis);
  const bounds = analysis.bounds;
  if (bounds === null) {
    throw new Error("Automatic rigging requires a detected foreground character.");
  }
  if (bounds.width < 2 || bounds.height < 2) {
    throw new Error("Automatic rigging requires foreground spanning at least two pixels per axis.");
  }

  const sourceHash = normalizeSourceHash(artwork.sourceHash);
  const [visualMaskHash, supportMaskHash] = await Promise.all([
    hashMask(artwork.width, artwork.height, analysis.visualMask),
    hashMask(artwork.width, artwork.height, analysis.supportMask),
  ]);
  const jointAnalysis = createMaskAnalysisInput(analysis, artwork.width, artwork.height);
  const strokeGraph =
    artwork.sourceDrawing === undefined
      ? null
      : createStrokeConnectivityGraph(
          assertSourceDrawingDimensions(artwork.sourceDrawing, artwork),
        );
  const artworkCenterX = bounds.x + (bounds.width - 1) / 2;
  const hasForegroundAboveCharacter = analysis.visualMask
    .subarray(0, bounds.y * artwork.width)
    .some((value) => value > 0);
  const drawnHeadCenterX = hasForegroundAboveCharacter
    ? null
    : findHeadCenter(analysis.visualMask, artwork.width, bounds, artworkCenterX);
  const drawnShoulderMinimumY =
    artwork.sourceDrawing === undefined
      ? null
      : drawnHeadCenterX === null
        ? bounds.y
        : findHeadBottom(analysis.visualMask, artwork.width, bounds, drawnHeadCenterX);
  const drawnArms =
    artwork.sourceDrawing === undefined || strokeGraph === null || drawnShoulderMinimumY === null
      ? null
      : inferDrawnArms(artwork.sourceDrawing, strokeGraph, bounds, drawnShoulderMinimumY);
  const rasterSkeleton =
    artwork.sourceDrawing === undefined && jointAnalysis.bounds !== null
      ? analyzeRasterSkeleton(
          jointAnalysis.visualMask,
          jointAnalysis.width,
          jointAnalysis.height,
          jointAnalysis.bounds,
        )
      : null;
  const jointInference = inferJointPoints(
    jointAnalysis,
    jointAnalysis.width,
    drawnArms,
    rasterSkeleton,
  );
  const jointRestPositions = jointInference.points.flatMap((point) => [
    bounds.x + point.x * (bounds.width - 1),
    bounds.y + point.y * (bounds.height - 1),
  ]);
  const mesh = createSupportMesh(
    artwork.width,
    artwork.height,
    analysis.supportMask,
    jointRestPositions,
    jointInference.hasSeparatedLegs,
  );
  const analysisArtwork = createArtworkAnalysisInput(artwork);
  const analysisBounds = jointAnalysis.bounds;
  const analysisRegions =
    analysisBounds === null
      ? []
      : remapFaceControlRegions(
          findExistingFaceRegions(
            createSupportMesh(
              jointAnalysis.width,
              jointAnalysis.height,
              jointAnalysis.visualMask,
              jointInference.points.flatMap((point) => [
                analysisBounds.x + point.x * (analysisBounds.width - 1),
                analysisBounds.y + point.y * (analysisBounds.height - 1),
              ]),
              jointInference.hasSeparatedLegs,
            ),
            analysisArtwork,
            {
              bounds: analysisBounds,
              visualMask: jointAnalysis.visualMask,
              estimatedBackground: analysis.estimatedBackground,
            },
            jointInference.points,
            artwork.sourceDrawing,
          ),
          jointAnalysis.width,
          jointAnalysis.height,
          artwork.width,
          artwork.height,
          analysis.visualMask,
        );
  const faceControlRegions = bindFaceControlVertices(analysisRegions, mesh, artwork.width);
  const candidate = {
    rigFormatVersion: RIG_FORMAT_VERSION,
    sourceHash,
    provenance: {
      kind: "automatic-analysis",
      description:
        artwork.sourceDrawing === undefined
          ? (rasterSkeleton?.terminalBranches.length ?? 0) > 0
            ? "Deterministic local mask bounds, medial-axis skeleton graph, and contour-constrained Delaunay geometry; no generated imagery or learned pose output."
            : "Deterministic local mask bounds, contour-constrained Delaunay geometry, and mask-profile heuristic joints; no generated imagery or learned pose output."
          : "Deterministic local mask bounds, source-stroke connectivity, and contour-constrained Delaunay geometry; no generated imagery or learned pose output.",
    },
    artifacts: {
      originalTexture: createArtifactReference(
        "original-texture",
        sourceHash,
        artwork.width,
        artwork.height,
      ),
      visualMask: createArtifactReference(
        "visual-mask",
        visualMaskHash,
        artwork.width,
        artwork.height,
      ),
      supportMask: createArtifactReference(
        "support-mask",
        supportMaskHash,
        artwork.width,
        artwork.height,
      ),
    },
    mesh,
    skeleton: {
      jointNames: JOINT_NAMES,
      parentIndices: PARENT_INDICES,
      restPositions: jointRestPositions,
      confidence: jointInference.confidence,
      visibility: jointInference.enabled.map((enabled, index) =>
        !enabled
          ? ("absent" as const)
          : jointInference.measured[index]
            ? ("visible" as const)
            : ("inferred" as const),
      ),
      enabledFlags: jointInference.enabled,
    },
    faceControlRegions,
    ...(artwork.sourceDrawing === undefined
      ? {}
      : { sourceDrawing: createSourceDrawingMetadata(artwork.sourceDrawing, drawnArms) }),
    models: {
      detectorVersion: "doodle-life-local-bounds-v1",
      segmentationVersion: `doodle-life-local-${analysis.mode}-v1`,
      poseVersion:
        artwork.sourceDrawing === undefined
          ? (rasterSkeleton?.terminalBranches.length ?? 0) > 0
            ? "doodle-life-mask-skeleton-v1"
            : "doodle-life-mask-profile-heuristic-v7"
          : "doodle-life-stroke-connectivity-v1",
    },
  } satisfies RigArtifact;

  return deepFreezeContract(parseRigArtifact(candidate));
}

function inferJointPoints(
  analysis: LocalAnalysisMaskInput,
  sourceWidth: number,
  drawnArms: DrawnArmInference | null,
  rasterSkeleton: RasterSkeletonAnalysis | null,
): JointInference {
  const bounds = analysis.bounds;
  const evidenceScale = analysis.mode === "source-alpha" ? 1 : 0.82;
  const confidence = TEMPLATE_FALLBACK_CONFIDENCE.map((value) =>
    roundConfidence(value * evidenceScale),
  );
  const enabled = JOINT_NAMES.map(() => true);
  const measured = JOINT_NAMES.map(() => false);
  if (bounds === null) {
    return { confidence, enabled, hasSeparatedLegs: false, measured, points: JOINT_POINTS };
  }
  const points = JOINT_POINTS.map((point) => ({ ...point }));
  const recordMeasurement = (
    index: number,
    point: NormalizedPoint,
    measuredConfidence: number,
  ): void => {
    points[index] = point;
    measured[index] = true;
    confidence[index] = roundConfidence(measuredConfidence * evidenceScale);
  };
  let torsoCenterX = bounds.x + (bounds.width - 1) / 2;
  let measuredLeftArm: UpperLimbTrace | null = null;
  let measuredRightArm: UpperLimbTrace | null = null;
  const hipSpan = findTorsoSpan(analysis.visualMask, sourceWidth, bounds, 0.66, 0.74, true);
  const hasSeparatedLegs = hasSeparatedLowerLimbs(analysis.visualMask, sourceWidth, bounds);
  const upperTorsoSpan = findTorsoSpan(analysis.visualMask, sourceWidth, bounds, 0.41, 0.5, true);
  const minimumTorsoSpan = Math.max(8, bounds.width * 0.04);
  const upperTorsoCenterX =
    upperTorsoSpan === null ? null : (upperTorsoSpan.left + upperTorsoSpan.right) / 2;
  const oneSidedUpperTorso =
    upperTorsoSpan !== null &&
    hipSpan !== null &&
    upperTorsoCenterX !== null &&
    upperTorsoSpan.right - upperTorsoSpan.left < minimumTorsoSpan &&
    hipSpan.right - hipSpan.left >= minimumTorsoSpan &&
    Math.min(
      Math.abs(upperTorsoCenterX - hipSpan.left),
      Math.abs(upperTorsoCenterX - hipSpan.right),
    ) <= Math.max(4, bounds.width * 0.07);
  const armSearchSpan = oneSidedUpperTorso ? hipSpan : upperTorsoSpan;
  if (armSearchSpan !== null) {
    const refineArmSplits = armSearchSpan.right - armSearchSpan.left >= minimumTorsoSpan;
    const preferOuterArmAttachment =
      armSearchSpan.right - armSearchSpan.left < bounds.width * 0.08 ||
      isUpperTorsoFilled(analysis.visualMask, sourceWidth, bounds, armSearchSpan);
    torsoCenterX = (armSearchSpan.left + armSearchSpan.right) / 2;
    recordMeasurement(3, { ...points[3], x: normalizedX(armSearchSpan.left, bounds) }, 0.62);
    recordMeasurement(6, { ...points[6], x: normalizedX(armSearchSpan.right, bounds) }, 0.62);
    const leftArm = findUpperLimbAttachment(
      analysis.visualMask,
      sourceWidth,
      bounds,
      armSearchSpan.left,
      "left",
      refineArmSplits,
      preferOuterArmAttachment,
    );
    if (leftArm !== null) {
      measuredLeftArm = leftArm;
      recordMeasurement(3, normalizedPoint(leftArm.shoulder, bounds), 0.88);
      recordMeasurement(4, normalizedPoint(leftArm.elbow, bounds), 0.8);
      recordMeasurement(5, normalizedPoint(leftArm.hand, bounds), 0.76);
    }
    const rightArm = findUpperLimbAttachment(
      analysis.visualMask,
      sourceWidth,
      bounds,
      armSearchSpan.right,
      "right",
      refineArmSplits,
      preferOuterArmAttachment,
    );
    if (rightArm !== null) {
      measuredRightArm = rightArm;
      recordMeasurement(6, normalizedPoint(rightArm.shoulder, bounds), 0.88);
      recordMeasurement(7, normalizedPoint(rightArm.elbow, bounds), 0.8);
      recordMeasurement(8, normalizedPoint(rightArm.hand, bounds), 0.76);
    }
    const detectedShoulders = [leftArm?.shoulder, rightArm?.shoulder].filter(
      (shoulder): shoulder is PixelPoint => shoulder !== undefined,
    );
    const leftDetectedShoulder = detectedShoulders[0];
    const rightDetectedShoulder = detectedShoulders[1];
    if (
      leftDetectedShoulder !== undefined &&
      rightDetectedShoulder !== undefined &&
      refineArmSplits
    ) {
      torsoCenterX = (leftDetectedShoulder.x + rightDetectedShoulder.x) / 2;
    }
    const shoulderCenterY =
      detectedShoulders.length === 0
        ? bounds.y + points[1].y * (bounds.height - 1)
        : detectedShoulders.reduce((sum, shoulder) => sum + shoulder.y, 0) /
          detectedShoulders.length;
    const torsoY =
      findTorsoJointY(analysis.visualMask, sourceWidth, bounds, torsoCenterX, shoulderCenterY) ??
      shoulderCenterY - (bounds.height - 1) * 0.04;
    recordMeasurement(1, normalizedPoint({ x: torsoCenterX, y: torsoY }, bounds), 0.82);
  }
  if (hasSeparatedLegs && hipSpan !== null) {
    const refineLegSplits = hipSpan.right - hipSpan.left >= Math.max(8, bounds.width * 0.04);
    const sharedHipY = findLowerBodyJunctionY(analysis.visualMask, sourceWidth, bounds, hipSpan);
    const leftHipTurn =
      sharedHipY === null
        ? findLowerBodyContourTurn(analysis.visualMask, sourceWidth, bounds, "left")
        : null;
    const rightHipTurn =
      sharedHipY === null
        ? findLowerBodyContourTurn(analysis.visualMask, sourceWidth, bounds, "right")
        : null;
    const defaultHipY = bounds.y + points[9].y * (bounds.height - 1);
    const leftHipY = leftHipTurn?.y ?? sharedHipY ?? defaultHipY;
    const rightHipY = rightHipTurn?.y ?? sharedHipY ?? defaultHipY;
    const centerX = (hipSpan.left + hipSpan.right) / 2;
    const leftHipX =
      leftHipTurn?.x ??
      findLowerLimbAttachmentX(
        analysis.visualMask,
        sourceWidth,
        bounds,
        leftHipY,
        centerX,
        "left",
        refineLegSplits,
      ) ??
      hipSpan.left;
    const rightHipX =
      rightHipTurn?.x ??
      findLowerLimbAttachmentX(
        analysis.visualMask,
        sourceWidth,
        bounds,
        rightHipY,
        centerX,
        "right",
        refineLegSplits,
      ) ??
      hipSpan.right;
    recordMeasurement(
      9,
      {
        ...points[9],
        x: normalizedX(leftHipX, bounds),
        y: normalizedY(leftHipY, bounds),
      },
      0.84,
    );
    recordMeasurement(
      12,
      {
        ...points[12],
        x: normalizedX(rightHipX, bounds),
        y: normalizedY(rightHipY, bounds),
      },
      0.84,
    );
    recordMeasurement(
      0,
      {
        ...points[0],
        x: normalizedX((leftHipX + rightHipX) / 2, bounds),
      },
      0.74,
    );

    const leftLeg = traceLowerLimb(
      analysis.visualMask,
      sourceWidth,
      bounds,
      leftHipX,
      leftHipY,
      centerX,
      "left",
    );
    if (leftLeg !== null) {
      recordMeasurement(10, normalizedPoint(leftLeg.knee, bounds), 0.8);
      recordMeasurement(11, normalizedPoint(leftLeg.foot, bounds), 0.76);
    }
    const rightLeg = traceLowerLimb(
      analysis.visualMask,
      sourceWidth,
      bounds,
      rightHipX,
      rightHipY,
      centerX,
      "right",
    );
    if (rightLeg !== null) {
      recordMeasurement(13, normalizedPoint(rightLeg.knee, bounds), 0.8);
      recordMeasurement(14, normalizedPoint(rightLeg.foot, bounds), 0.76);
    }
  }
  const detectedHeadCenterX = findHeadCenter(
    analysis.visualMask,
    sourceWidth,
    bounds,
    torsoCenterX,
  );
  const rasterHeadCenterX =
    (rasterSkeleton?.terminalBranches.length ?? 0) > 0 ? rasterSkeleton?.headCenter?.x : undefined;
  const headCenterX = rasterHeadCenterX ?? detectedHeadCenterX ?? torsoCenterX;
  const headBottomY = findHeadBottom(analysis.visualMask, sourceWidth, bounds, headCenterX);
  if (measured[1]) {
    const neckBase = findNeckBase(
      analysis.visualMask,
      sourceWidth,
      bounds,
      headCenterX,
      headBottomY,
      bounds.y + points[1].y * (bounds.height - 1),
    );
    if (neckBase !== null) {
      recordMeasurement(1, normalizedPoint(neckBase, bounds), 0.88);
    }
  }
  recordMeasurement(
    2,
    normalizedPoint({ x: headCenterX, y: headBottomY }, bounds),
    rasterHeadCenterX === undefined ? 0.72 : 0.88,
  );
  for (const branch of rasterSkeleton?.terminalBranches ?? []) {
    if ((branch.kind === "left-leg" || branch.kind === "right-leg") && !hasSeparatedLegs) {
      continue;
    }
    const jointIndices =
      branch.kind === "left-arm"
        ? ([3, 4, 5] as const)
        : branch.kind === "right-arm"
          ? ([6, 7, 8] as const)
          : branch.kind === "left-leg"
            ? ([9, 10, 11] as const)
            : ([12, 13, 14] as const);
    const outlinedShoulder =
      branch.kind === "left-arm"
        ? measuredLeftArm?.shoulder
        : branch.kind === "right-arm"
          ? measuredRightArm?.shoulder
          : undefined;
    recordMeasurement(
      jointIndices[0],
      normalizedPoint(outlinedShoulder ?? branch.attachment, bounds),
      outlinedShoulder === undefined ? 0.9 : 0.92,
    );
    recordMeasurement(jointIndices[1], normalizedPoint(branch.bend, bounds), 0.86);
    recordMeasurement(jointIndices[2], normalizedPoint(branch.tip, bounds), 0.82);
  }
  if (drawnArms?.left !== null && drawnArms?.left !== undefined) {
    recordMeasurement(3, drawnArms.left.shoulder, 0.96);
    recordMeasurement(4, drawnArms.left.elbow, 0.94);
    recordMeasurement(5, drawnArms.left.hand, 0.92);
  }
  if (drawnArms?.right !== null && drawnArms?.right !== undefined) {
    recordMeasurement(6, drawnArms.right.shoulder, 0.96);
    recordMeasurement(7, drawnArms.right.elbow, 0.94);
    recordMeasurement(8, drawnArms.right.hand, 0.92);
  }
  if (!hasSeparatedLegs) {
    for (const jointIndex of LEG_JOINT_INDICES) {
      confidence[jointIndex] = 0;
      enabled[jointIndex] = false;
      measured[jointIndex] = false;
    }
  }
  return { confidence, enabled, hasSeparatedLegs, measured, points };
}

interface BrushStrokePath {
  readonly order: number;
  readonly stroke: DrawingStroke;
  readonly cumulativeLengths: readonly number[];
  readonly length: number;
}

interface SegmentHit {
  readonly x: number;
  readonly y: number;
  readonly leftProgress: number;
  readonly rightProgress: number;
}

/** Builds a deterministic centerline graph from committed brush strokes only. */
export function createStrokeConnectivityGraph(document: DrawingDocument): StrokeConnectivityGraph {
  const paths = brushStrokePaths(document);
  const events = new Map<number, StrokeEvent[]>();
  for (const path of paths) {
    const first = path.stroke.points[0];
    const last = path.stroke.points.at(-1);
    if (first !== undefined && last !== undefined) {
      events.set(path.order, [
        { distance: 0, x: first.x, y: first.y, endpoint: true },
        { distance: path.length, x: last.x, y: last.y, endpoint: true },
      ]);
    }
  }

  for (let leftIndex = 0; leftIndex < paths.length; leftIndex += 1) {
    const left = paths[leftIndex];
    if (left === undefined) {
      continue;
    }
    for (let rightIndex = leftIndex + 1; rightIndex < paths.length; rightIndex += 1) {
      const right = paths[rightIndex];
      if (right === undefined) {
        continue;
      }
      addPathIntersections(left, right, events);
      addEndpointConnections(left, right, events);
      addEndpointConnections(right, left, events);
    }
  }

  const mutableNodes: Array<{
    x: number;
    y: number;
    endpoint: boolean;
    strokeOrders: Set<number>;
    degree: number;
  }> = [];
  const edges: StrokeGraphEdge[] = [];
  for (const path of paths) {
    const orderedEvents = deduplicateStrokeEvents(events.get(path.order) ?? []);
    const nodeIds = orderedEvents.map((event) => {
      let nodeId = mutableNodes.findIndex(
        (node) => Math.hypot(node.x - event.x, node.y - event.y) <= 1e-4,
      );
      if (nodeId < 0) {
        nodeId = mutableNodes.length;
        mutableNodes.push({
          x: event.x,
          y: event.y,
          endpoint: event.endpoint,
          strokeOrders: new Set([path.order]),
          degree: 0,
        });
      } else {
        const node = mutableNodes[nodeId];
        node?.strokeOrders.add(path.order);
        if (node !== undefined) {
          node.endpoint ||= event.endpoint;
        }
      }
      return nodeId;
    });
    for (let eventIndex = 1; eventIndex < orderedEvents.length; eventIndex += 1) {
      const startNode = nodeIds[eventIndex - 1];
      const endNode = nodeIds[eventIndex];
      const start = orderedEvents[eventIndex - 1];
      const end = orderedEvents[eventIndex];
      if (
        startNode === undefined ||
        endNode === undefined ||
        startNode === endNode ||
        start === undefined ||
        end === undefined ||
        end.distance - start.distance <= 1e-4
      ) {
        continue;
      }
      edges.push({
        id: edges.length,
        startNode,
        endNode,
        strokeOrder: path.order,
        length: end.distance - start.distance,
      });
      const startGraphNode = mutableNodes[startNode];
      const endGraphNode = mutableNodes[endNode];
      if (startGraphNode !== undefined) {
        startGraphNode.degree += 1;
      }
      if (endGraphNode !== undefined) {
        endGraphNode.degree += 1;
      }
    }
  }

  return {
    nodes: mutableNodes.map((node, id) => ({
      id,
      x: node.x,
      y: node.y,
      kind: node.strokeOrders.size > 1 ? "intersection" : "endpoint",
      degree: node.degree,
      strokeOrders: [...node.strokeOrders].sort((left, right) => left - right),
    })),
    edges,
  };
}

function brushStrokePaths(document: DrawingDocument): readonly BrushStrokePath[] {
  return document.strokes.flatMap((stroke, order) => {
    if (stroke.tool !== "brush" || stroke.points.length < 2) {
      return [];
    }
    const cumulativeLengths = [0];
    for (let index = 1; index < stroke.points.length; index += 1) {
      const start = stroke.points[index - 1];
      const end = stroke.points[index];
      cumulativeLengths.push(
        (cumulativeLengths.at(-1) ?? 0) +
          (start === undefined || end === undefined
            ? 0
            : Math.hypot(end.x - start.x, end.y - start.y)),
      );
    }
    const length = cumulativeLengths.at(-1) ?? 0;
    return length <= 1e-4 ? [] : [{ order, stroke, cumulativeLengths, length }];
  });
}

function addPathIntersections(
  left: BrushStrokePath,
  right: BrushStrokePath,
  events: Map<number, StrokeEvent[]>,
): void {
  for (let leftSegment = 1; leftSegment < left.stroke.points.length; leftSegment += 1) {
    const leftStart = left.stroke.points[leftSegment - 1];
    const leftEnd = left.stroke.points[leftSegment];
    if (leftStart === undefined || leftEnd === undefined) {
      continue;
    }
    for (let rightSegment = 1; rightSegment < right.stroke.points.length; rightSegment += 1) {
      const rightStart = right.stroke.points[rightSegment - 1];
      const rightEnd = right.stroke.points[rightSegment];
      if (rightStart === undefined || rightEnd === undefined) {
        continue;
      }
      const hit = segmentIntersection(leftStart, leftEnd, rightStart, rightEnd);
      if (hit === null) {
        continue;
      }
      addStrokeEvent(events, left, leftSegment, hit.leftProgress, hit.x, hit.y, false);
      addStrokeEvent(events, right, rightSegment, hit.rightProgress, hit.x, hit.y, false);
    }
  }
}

function segmentIntersection(
  leftStart: DrawingPoint,
  leftEnd: DrawingPoint,
  rightStart: DrawingPoint,
  rightEnd: DrawingPoint,
): SegmentHit | null {
  const leftX = leftEnd.x - leftStart.x;
  const leftY = leftEnd.y - leftStart.y;
  const rightX = rightEnd.x - rightStart.x;
  const rightY = rightEnd.y - rightStart.y;
  const cross = leftX * rightY - leftY * rightX;
  if (Math.abs(cross) <= 1e-8) {
    return null;
  }
  const offsetX = rightStart.x - leftStart.x;
  const offsetY = rightStart.y - leftStart.y;
  const leftProgress = (offsetX * rightY - offsetY * rightX) / cross;
  const rightProgress = (offsetX * leftY - offsetY * leftX) / cross;
  if (
    leftProgress < -1e-8 ||
    leftProgress > 1 + 1e-8 ||
    rightProgress < -1e-8 ||
    rightProgress > 1 + 1e-8
  ) {
    return null;
  }
  return {
    x: leftStart.x + leftX * leftProgress,
    y: leftStart.y + leftY * leftProgress,
    leftProgress,
    rightProgress,
  };
}

function addEndpointConnections(
  endpointPath: BrushStrokePath,
  targetPath: BrushStrokePath,
  events: Map<number, StrokeEvent[]>,
): void {
  for (const endpointIndex of [0, endpointPath.stroke.points.length - 1]) {
    const endpoint = endpointPath.stroke.points[endpointIndex];
    if (endpoint === undefined) {
      continue;
    }
    let closest:
      | {
          readonly distance: number;
          readonly segment: number;
          readonly progress: number;
          x: number;
          y: number;
        }
      | undefined;
    for (let segment = 1; segment < targetPath.stroke.points.length; segment += 1) {
      const start = targetPath.stroke.points[segment - 1];
      const end = targetPath.stroke.points[segment];
      if (start === undefined || end === undefined) {
        continue;
      }
      const projection = projectPointToSegment(endpoint, start, end);
      if (closest === undefined || projection.distance < closest.distance) {
        closest = { ...projection, segment };
      }
    }
    const tolerance = (endpointPath.stroke.size + targetPath.stroke.size) / 2 + 1;
    if (closest === undefined || closest.distance > tolerance) {
      continue;
    }
    const x = (endpoint.x + closest.x) / 2;
    const y = (endpoint.y + closest.y) / 2;
    const endpointDistance = endpointIndex === 0 ? 0 : endpointPath.length;
    (events.get(endpointPath.order) ?? []).push({
      distance: endpointDistance,
      x,
      y,
      endpoint: true,
    });
    addStrokeEvent(events, targetPath, closest.segment, closest.progress, x, y, false);
  }
}

function projectPointToSegment(
  point: DrawingPoint,
  start: DrawingPoint,
  end: DrawingPoint,
): {
  readonly distance: number;
  readonly progress: number;
  readonly x: number;
  readonly y: number;
} {
  const spanX = end.x - start.x;
  const spanY = end.y - start.y;
  const lengthSquared = spanX * spanX + spanY * spanY;
  const progress =
    lengthSquared <= 1e-8
      ? 0
      : clampValue(
          ((point.x - start.x) * spanX + (point.y - start.y) * spanY) / lengthSquared,
          0,
          1,
        );
  const x = start.x + spanX * progress;
  const y = start.y + spanY * progress;
  return { distance: Math.hypot(point.x - x, point.y - y), progress, x, y };
}

function addStrokeEvent(
  events: Map<number, StrokeEvent[]>,
  path: BrushStrokePath,
  segment: number,
  progress: number,
  x: number,
  y: number,
  endpoint: boolean,
): void {
  const startDistance = path.cumulativeLengths[segment - 1] ?? 0;
  const endDistance = path.cumulativeLengths[segment] ?? startDistance;
  const list = events.get(path.order);
  list?.push({
    distance: startDistance + (endDistance - startDistance) * progress,
    x,
    y,
    endpoint,
  });
}

function deduplicateStrokeEvents(events: readonly StrokeEvent[]): readonly StrokeEvent[] {
  const ordered = [...events].sort(
    (left, right) => left.distance - right.distance || left.x - right.x || left.y - right.y,
  );
  const result: StrokeEvent[] = [];
  for (const event of ordered) {
    const previous = result.at(-1);
    if (previous !== undefined && Math.abs(previous.distance - event.distance) <= 1e-4) {
      result[result.length - 1] = {
        distance: (previous.distance + event.distance) / 2,
        x: (previous.x + event.x) / 2,
        y: (previous.y + event.y) / 2,
        endpoint: previous.endpoint || event.endpoint,
      };
    } else {
      result.push(event);
    }
  }
  return result;
}

function inferDrawnArms(
  document: DrawingDocument,
  graph: StrokeConnectivityGraph,
  bounds: ArtworkBounds,
  minimumShoulderY: number,
): DrawnArmInference {
  const centerX = bounds.x + (bounds.width - 1) / 2;
  const pathsByOrder = new Map(brushStrokePaths(document).map((path) => [path.order, path]));
  const candidates: Array<{
    readonly side: "left" | "right";
    readonly arm: StrokeArmInference;
    readonly score: number;
  }> = [];
  for (const branch of graph.nodes.filter((node) => node.degree >= 3)) {
    const branchY = normalizedY(branch.y, bounds);
    if (branch.y < minimumShoulderY || branchY > 0.55) {
      continue;
    }
    for (const order of branch.strokeOrders) {
      const path = pathsByOrder.get(order);
      if (path === undefined) {
        continue;
      }
      for (const terminal of graph.nodes.filter(
        (node) => node.degree === 1 && node.strokeOrders.includes(order),
      )) {
        const side = terminal.x < centerX ? "left" : "right";
        const reach = Math.abs(terminal.x - branch.x);
        const terminalY = normalizedY(terminal.y, bounds);
        const branchDistance = distanceAlongStroke(path, branch);
        const terminalDistance = distanceAlongStroke(path, terminal);
        const armLength = Math.abs(terminalDistance - branchDistance);
        const branchIsMedial = side === "left" ? branch.x > terminal.x : branch.x < terminal.x;
        if (
          !branchIsMedial ||
          reach < bounds.width * 0.08 ||
          armLength < bounds.height * 0.12 ||
          terminalY < branchY - MAX_DRAWN_HAND_RISE ||
          terminalY > 0.9
        ) {
          continue;
        }
        const elbow = pointAtStrokeDistance(path, (branchDistance + terminalDistance) / 2);
        candidates.push({
          side,
          score: armLength + reach - Math.abs(branchY - 0.4) * bounds.height,
          arm: {
            shoulder: normalizedDrawingPoint(branch, bounds),
            elbow: normalizedDrawingPoint(elbow, bounds),
            hand: normalizedDrawingPoint(terminal, bounds),
            strokeOrder: order,
          },
        });
      }
    }
  }
  const leftCandidates = candidates.filter((candidate) => candidate.side === "left");
  const rightCandidates = candidates.filter((candidate) => candidate.side === "right");
  const paired = leftCandidates
    .flatMap((left) =>
      rightCandidates.flatMap((right) => {
        const shoulderDifference = Math.abs(left.arm.shoulder.y - right.arm.shoulder.y);
        return left.arm.strokeOrder !== right.arm.strokeOrder &&
          shoulderDifference <= MAX_DRAWN_SHOULDER_LEVEL_DIFFERENCE
          ? [{ left, right, score: left.score + right.score - shoulderDifference * bounds.height }]
          : [];
      }),
    )
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.left.arm.strokeOrder - right.left.arm.strokeOrder ||
        left.right.arm.strokeOrder - right.right.arm.strokeOrder,
    )[0];
  if (paired !== undefined) {
    return { left: paired.left.arm, right: paired.right.arm };
  }
  const best = (
    sideCandidates: readonly (typeof candidates)[number][],
  ): StrokeArmInference | null =>
    [...sideCandidates].sort(
      (left, right) => right.score - left.score || left.arm.strokeOrder - right.arm.strokeOrder,
    )[0]?.arm ?? null;
  return leftCandidates.length === 0 || rightCandidates.length === 0
    ? { left: best(leftCandidates), right: best(rightCandidates) }
    : { left: null, right: null };
}

function distanceAlongStroke(
  path: BrushStrokePath,
  point: Pick<StrokeGraphNode, "x" | "y">,
): number {
  let closestDistance = Number.POSITIVE_INFINITY;
  let strokeDistance = 0;
  for (let segment = 1; segment < path.stroke.points.length; segment += 1) {
    const start = path.stroke.points[segment - 1];
    const end = path.stroke.points[segment];
    if (start === undefined || end === undefined) {
      continue;
    }
    const projection = projectPointToSegment({ x: point.x, y: point.y, pressure: 0.5 }, start, end);
    if (projection.distance < closestDistance) {
      closestDistance = projection.distance;
      const startDistance = path.cumulativeLengths[segment - 1] ?? 0;
      const endDistance = path.cumulativeLengths[segment] ?? startDistance;
      strokeDistance = startDistance + (endDistance - startDistance) * projection.progress;
    }
  }
  return strokeDistance;
}

function pointAtStrokeDistance(path: BrushStrokePath, distance: number): PixelPoint {
  const target = clampValue(distance, 0, path.length);
  for (let segment = 1; segment < path.stroke.points.length; segment += 1) {
    const start = path.stroke.points[segment - 1];
    const end = path.stroke.points[segment];
    const startDistance = path.cumulativeLengths[segment - 1] ?? 0;
    const endDistance = path.cumulativeLengths[segment] ?? startDistance;
    if (start === undefined || end === undefined || target > endDistance) {
      continue;
    }
    const progress =
      endDistance - startDistance <= 1e-8
        ? 0
        : (target - startDistance) / (endDistance - startDistance);
    return {
      x: start.x + (end.x - start.x) * progress,
      y: start.y + (end.y - start.y) * progress,
    };
  }
  const last = path.stroke.points.at(-1);
  return { x: last?.x ?? 0, y: last?.y ?? 0 };
}

function normalizedDrawingPoint(
  point: Pick<PixelPoint, "x" | "y">,
  bounds: ArtworkBounds,
): NormalizedPoint {
  return {
    x: clampValue(normalizedX(point.x, bounds), 0, 1),
    y: clampValue(normalizedY(point.y, bounds), 0, 1),
  };
}

function assertSourceDrawingDimensions(
  document: DrawingDocument,
  artwork: Pick<CanonicalArtwork, "width" | "height">,
): DrawingDocument {
  if (document.width !== artwork.width || document.height !== artwork.height) {
    throw new RangeError("Source drawing dimensions must match the canonical artwork.");
  }
  return document;
}

function createSourceDrawingMetadata(
  document: DrawingDocument,
  arms: DrawnArmInference | null,
): SourceDrawingMetadata {
  const armStrokeOrder =
    arms?.left === null || arms?.left === undefined || arms.right === null
      ? undefined
      : { "left-arm": arms.left.strokeOrder, "right-arm": arms.right.strokeOrder };
  return {
    width: document.width,
    height: document.height,
    strokes: document.strokes.map((stroke, order) => ({
      id: stroke.id,
      order,
      tool: stroke.tool,
      color: stroke.color,
      size: stroke.size,
      points: stroke.points.map((point) => ({ ...point })),
    })),
    ...(armStrokeOrder === undefined ? {} : { armStrokeOrder }),
  };
}

function roundConfidence(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampValue(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function findLowerLimbAttachmentX(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  hipY: number,
  centerX: number,
  side: "left" | "right",
  refineBodySplit: boolean,
): number | null {
  const minimumX = side === "left" ? bounds.x : Math.ceil(centerX);
  const maximumX = side === "left" ? Math.floor(centerX) : bounds.x + bounds.width - 1;
  const maximumY = Math.min(
    bounds.y + bounds.height - 1,
    Math.round(hipY + Math.max(6, (bounds.height - 1) * 0.06)),
  );
  const maximumRunWidth = Math.max(5, bounds.width * 0.11);
  const candidates: PixelPoint[] = [];

  for (let y = Math.round(hipY) + 1; y <= maximumY; y += 1) {
    const candidate = foregroundRuns(mask, sourceWidth, y, minimumX, maximumX)
      .filter((run) => run.right - run.left + 1 <= maximumRunWidth)
      .map((run) => ({ x: (run.left + run.right) / 2, y }))
      .sort((left, right) => Math.abs(left.x - centerX) - Math.abs(right.x - centerX))[0];
    if (candidate !== undefined) {
      candidates.push(candidate);
    }
  }
  if (candidates.length === 0) {
    return null;
  }
  if (!refineBodySplit) {
    return median(candidates.map((candidate) => candidate.x));
  }
  const stableLegPoints = candidates.slice(Math.floor(candidates.length / 2));
  return extrapolateXAtY(stableLegPoints, hipY);
}

function findLowerBodyJunctionY(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  hipSpan: HorizontalSpan,
): number | null {
  const minimumY = Math.round(bounds.y + 0.62 * (bounds.height - 1));
  const maximumY = Math.round(bounds.y + 0.84 * (bounds.height - 1));
  const tolerance = Math.max(1, (hipSpan.right - hipSpan.left) * 0.2);
  const connectorRows: boolean[] = [];

  for (let y = minimumY; y <= maximumY; y += 1) {
    const runs = foregroundRuns(
      mask,
      sourceWidth,
      y,
      Math.max(bounds.x, Math.floor(hipSpan.left - tolerance)),
      Math.min(bounds.x + bounds.width - 1, Math.ceil(hipSpan.right + tolerance)),
    );
    connectorRows.push(
      runs.some(
        (run) => run.left <= hipSpan.left + tolerance && run.right >= hipSpan.right - tolerance,
      ),
    );
  }

  for (let index = connectorRows.length - 4; index >= 0; index -= 1) {
    if (
      connectorRows[index] === true &&
      connectorRows.slice(index + 1, index + 4).every((connected) => !connected)
    ) {
      return minimumY + index;
    }
  }
  return null;
}

function findLowerBodyContourTurn(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  side: "left" | "right",
): PixelPoint | null {
  const centerX = bounds.x + (bounds.width - 1) / 2;
  const minimumX = side === "left" ? bounds.x : Math.ceil(centerX);
  const maximumX = side === "left" ? Math.floor(centerX) : bounds.x + bounds.width - 1;
  const minimumY = Math.round(bounds.y + 0.48 * (bounds.height - 1));
  const maximumY = Math.round(bounds.y + 0.76 * (bounds.height - 1));
  const maximumRunWidth = Math.max(5, bounds.width * 0.08);
  const samples: PixelPoint[] = [];

  for (let y = minimumY; y <= maximumY; y += 1) {
    const runs = foregroundRuns(mask, sourceWidth, y, minimumX, maximumX).filter(
      (run) => run.right - run.left + 1 <= maximumRunWidth,
    );
    const contourRun = side === "left" ? runs[0] : runs.at(-1);
    if (contourRun !== undefined) {
      samples.push({ x: (contourRun.left + contourRun.right) / 2, y });
    }
  }
  const comparisonOffset = Math.max(4, Math.round(bounds.height * 0.018));
  const minimumTurn = Math.max(0.75, bounds.width * 0.004);
  const maximumContourStep = Math.max(3, bounds.width * 0.025);
  let best: { point: PixelPoint; score: number } | null = null;

  for (const [sampleIndex, sample] of samples.entries()) {
    const previous = samples[sampleIndex - 1];
    const next = samples[sampleIndex + 1];
    if (
      previous === undefined ||
      next === undefined ||
      previous.y < sample.y - 2 ||
      next.y > sample.y + 2 ||
      Math.abs(sample.x - previous.x) > maximumContourStep ||
      Math.abs(next.x - sample.x) > maximumContourStep
    ) {
      continue;
    }
    const above = samples.filter(
      (candidate) =>
        candidate.y >= sample.y - comparisonOffset * 2 &&
        candidate.y <= sample.y - comparisonOffset,
    );
    const below = samples.filter(
      (candidate) =>
        candidate.y >= sample.y + comparisonOffset &&
        candidate.y <= sample.y + comparisonOffset * 2,
    );
    if (above.length === 0 || below.length === 0) {
      continue;
    }
    const aboveX = median(above.map((candidate) => candidate.x));
    const belowX = median(below.map((candidate) => candidate.x));
    const score =
      side === "left"
        ? Math.min(sample.x - aboveX, sample.x - belowX)
        : Math.min(aboveX - sample.x, belowX - sample.x);
    if (score >= minimumTurn && (best === null || score > best.score)) {
      best = { point: sample, score };
    }
  }
  return best?.point ?? null;
}

function traceLowerLimb(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  hipX: number,
  hipY: number,
  centerX: number,
  side: "left" | "right",
): LowerLimbTrace | null {
  const minimumX = side === "left" ? bounds.x : Math.ceil(centerX);
  const maximumX = side === "left" ? Math.floor(centerX) : bounds.x + bounds.width - 1;
  // A long horizontal foot stroke must not pull the ankle/heel pivot toward the toe.
  const maximumRunWidth = Math.max(5, bounds.width * 0.11);
  const maximumStep = Math.max(3, bounds.width * 0.04);
  const points: PixelPoint[] = [];
  let previousX = hipX;
  let missingRows = 0;

  for (let y = Math.round(hipY) + 1; y <= bounds.y + bounds.height - 1; y += 1) {
    const candidate = foregroundRuns(mask, sourceWidth, y, minimumX, maximumX)
      .filter((run) => run.right - run.left + 1 <= maximumRunWidth)
      .map((run) => ({ x: (run.left + run.right) / 2, y }))
      .filter((point) => Math.abs(point.x - previousX) <= maximumStep)
      .sort((left, right) => (side === "left" ? left.x - right.x : right.x - left.x))[0];

    if (candidate === undefined) {
      missingRows += 1;
      if (points.length > 0 && missingRows >= 4) {
        break;
      }
      continue;
    }

    points.push(candidate);
    previousX = candidate.x;
    missingRows = 0;
  }

  const foot = points.at(-1);
  if (foot === undefined || points.length < 8) {
    return null;
  }
  const targetKneeY = hipY + (foot.y - hipY) / 2;
  const knee = [...points].sort(
    (left, right) => Math.abs(left.y - targetKneeY) - Math.abs(right.y - targetKneeY),
  )[0];
  return knee === undefined ? null : { knee, foot };
}

function traceUpperLimb(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  shoulderX: number,
  shoulderY: number,
  side: "left" | "right",
): UpperLimbTrace | null {
  const direction = side === "left" ? -1 : 1;
  const finalX = side === "left" ? bounds.x : bounds.x + bounds.width - 1;
  const maximumRunHeight = Math.max(5, bounds.height * 0.08);
  const maximumStep = Math.max(4, bounds.height * 0.05);
  const minimumPathPoints = Math.max(8, Math.floor(bounds.width * 0.08));
  const maximumInitialGap = Math.max(4, Math.ceil(bounds.width * 0.08));
  const points: PixelPoint[] = [{ x: shoulderX, y: shoulderY }];
  let previousY = shoulderY;
  let missingColumns = 0;

  for (
    let x = Math.round(shoulderX) + direction;
    side === "left" ? x >= finalX : x <= finalX;
    x += direction
  ) {
    const nearbyRuns = foregroundColumnRuns(
      mask,
      sourceWidth,
      x,
      bounds.y,
      bounds.y + bounds.height - 1,
    )
      .map((run) => ({
        height: run.bottom - run.top + 1,
        point: { x, y: (run.top + run.bottom) / 2 },
      }))
      .filter((candidate) => Math.abs(candidate.point.y - previousY) <= maximumStep)
      .sort(
        (left, right) => Math.abs(left.point.y - previousY) - Math.abs(right.point.y - previousY),
      );
    const candidates = nearbyRuns.filter((candidate) => candidate.height <= maximumRunHeight);

    if (candidates.length > 1 && points.length >= minimumPathPoints) {
      break;
    }
    const candidate = candidates[0]?.point;
    if (candidate === undefined) {
      missingColumns += 1;
      if (missingColumns >= (points.length > 1 ? 4 : maximumInitialGap)) {
        break;
      }
      continue;
    }

    points.push(candidate);
    previousY = candidate.y;
    missingColumns = 0;
  }

  const hand = points.at(-1);
  const firstStep = points[1];
  if (
    hand === undefined ||
    firstStep === undefined ||
    points.length < minimumPathPoints ||
    Math.abs(firstStep.y - shoulderY) > Math.max(3, bounds.height * 0.012)
  ) {
    return null;
  }
  const targetElbowX = shoulderX + (hand.x - shoulderX) / 2;
  const elbow = [...points].sort(
    (left, right) => Math.abs(left.x - targetElbowX) - Math.abs(right.x - targetElbowX),
  )[0];
  return elbow === undefined ? null : { shoulder: { x: shoulderX, y: shoulderY }, elbow, hand };
}

function findUpperLimbAttachment(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  shoulderX: number,
  side: "left" | "right",
  refineBodySplit: boolean,
  preferOuterAttachment: boolean,
): UpperLimbTrace | null {
  const minimumY = Math.round(bounds.y + 0.3 * (bounds.height - 1));
  const maximumY = Math.round(bounds.y + 0.62 * (bounds.height - 1));
  const searchRadius = Math.max(3, Math.round(bounds.width * 0.07));
  const minimumX = refineBodySplit
    ? Math.max(bounds.x, Math.round(shoulderX) - searchRadius)
    : side === "left"
      ? Math.round(shoulderX) - searchRadius
      : Math.round(shoulderX);
  const maximumX = refineBodySplit
    ? Math.min(bounds.x + bounds.width - 1, Math.round(shoulderX) + searchRadius)
    : side === "left"
      ? Math.round(shoulderX)
      : Math.round(shoulderX) + searchRadius;
  const candidates: { trace: UpperLimbTrace; supportError: number }[] = [];

  for (let x = minimumX; x <= maximumX; x += 1) {
    for (let y = minimumY; y <= maximumY; y += 1) {
      if (!hasForegroundNear(mask, sourceWidth, x, y, 1)) {
        continue;
      }
      const supportError = refineBodySplit
        ? downwardTorsoSupportError(mask, sourceWidth, bounds, x, y)
        : hasVerticalDownwardTorsoSupport(mask, sourceWidth, bounds, x, y)
          ? 0
          : null;
      if (supportError === null) {
        continue;
      }
      const trace = traceUpperLimb(mask, sourceWidth, bounds, x, y, side);
      if (trace !== null) {
        candidates.push({ trace, supportError });
      }
    }
  }
  if (candidates.length === 0) {
    return null;
  }
  if (!refineBodySplit) {
    const traces = candidates.map((candidate) => candidate.trace);
    const reach = (trace: UpperLimbTrace): number => Math.abs(trace.hand.x - trace.shoulder.x);
    const maximumReach = Math.max(...traces.map(reach));
    const longest = traces.filter(
      (candidate) => maximumReach - reach(candidate) <= Math.max(2, bounds.width * 0.01),
    );
    const armLineError = (candidate: UpperLimbTrace): number => {
      const horizontalSpan = candidate.hand.x - candidate.elbow.x;
      if (Math.abs(horizontalSpan) < 1) {
        return Number.POSITIVE_INFINITY;
      }
      const projectedShoulderY =
        candidate.elbow.y +
        ((candidate.shoulder.x - candidate.elbow.x) * (candidate.hand.y - candidate.elbow.y)) /
          horizontalSpan;
      return Math.abs(candidate.shoulder.y - projectedShoulderY);
    };
    const minimumLineError = Math.min(...longest.map(armLineError));
    return (
      longest
        .filter((candidate) => armLineError(candidate) <= minimumLineError + 1)
        .sort(
          (left, right) =>
            Math.abs(left.shoulder.x - shoulderX) - Math.abs(right.shoulder.x - shoulderX),
        )[0] ?? null
    );
  }
  const terminalX =
    side === "left"
      ? Math.min(...candidates.map((candidate) => candidate.trace.hand.x))
      : Math.max(...candidates.map((candidate) => candidate.trace.hand.x));
  const terminalTolerance = Math.max(4, bounds.width * 0.03);
  const terminalCandidates = candidates.filter(
    (candidate) => Math.abs(candidate.trace.hand.x - terminalX) <= terminalTolerance,
  );
  const minimumSupportError = Math.min(
    ...terminalCandidates.map((candidate) => candidate.supportError),
  );
  const branch = terminalCandidates
    .filter((candidate) => candidate.supportError <= minimumSupportError + 1)
    .sort(
      (left, right) =>
        (preferOuterAttachment
          ? side === "left"
            ? left.trace.shoulder.x - right.trace.shoulder.x
            : right.trace.shoulder.x - left.trace.shoulder.x
          : side === "left"
            ? right.trace.shoulder.x - left.trace.shoulder.x
            : left.trace.shoulder.x - right.trace.shoulder.x) ||
        Math.abs(left.trace.shoulder.x - shoulderX) - Math.abs(right.trace.shoulder.x - shoulderX),
    )[0];
  return branch?.trace ?? null;
}

function hasDownwardTorsoSupport(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  x: number,
  y: number,
): boolean {
  return downwardTorsoSupportError(mask, sourceWidth, bounds, x, y) !== null;
}

function hasVerticalDownwardTorsoSupport(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  x: number,
  y: number,
): boolean {
  const supportRows = Math.max(8, Math.round((bounds.height - 1) * 0.08));
  const maximumY = Math.min(bounds.y + bounds.height - 1, y + supportRows);
  let foregroundRows = 0;
  for (let supportY = y + 1; supportY <= maximumY; supportY += 1) {
    if (hasForegroundNear(mask, sourceWidth, x, supportY, 2)) {
      foregroundRows += 1;
    }
  }
  return foregroundRows >= Math.ceil((maximumY - y) * 0.65);
}

function downwardTorsoSupportError(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  x: number,
  y: number,
): number | null {
  const supportRows = Math.max(8, Math.round((bounds.height - 1) * 0.08));
  const maximumY = Math.min(bounds.y + bounds.height - 1, y + supportRows);
  const maximumStep = Math.max(2, bounds.width * 0.025);
  let previousX = x;
  const supportPoints: PixelPoint[] = [];
  for (let supportY = y + 1; supportY <= maximumY; supportY += 1) {
    const candidate = foregroundRuns(
      mask,
      sourceWidth,
      supportY,
      Math.max(bounds.x, Math.floor(previousX - maximumStep)),
      Math.min(bounds.x + bounds.width - 1, Math.ceil(previousX + maximumStep)),
    )
      .map((run) => (run.left + run.right) / 2)
      .sort((left, right) => Math.abs(left - previousX) - Math.abs(right - previousX))[0];
    if (candidate !== undefined) {
      supportPoints.push({ x: candidate, y: supportY });
      previousX = candidate;
    }
  }
  if (supportPoints.length < Math.ceil((maximumY - y) * 0.65)) {
    return null;
  }
  const junctionOffset = Math.max(6, Math.round((bounds.height - 1) * 0.035));
  const stablePoint =
    supportPoints.find((point) => point.y >= y + junctionOffset) ?? supportPoints.at(-1);
  return stablePoint === undefined ? null : Math.abs(stablePoint.x - x);
}

function extrapolateXAtY(points: readonly PixelPoint[], targetY: number): number {
  if (points.length < 2) {
    return points[0]?.x ?? 0;
  }
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const covariance = points.reduce((sum, point) => sum + (point.y - meanY) * (point.x - meanX), 0);
  const variance = points.reduce((sum, point) => sum + (point.y - meanY) ** 2, 0);
  return variance < 1e-8 ? meanX : meanX + (covariance / variance) * (targetY - meanY);
}

function findTorsoJointY(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  torsoCenterX: number,
  shoulderCenterY: number,
): number | null {
  const minimumY = Math.round(bounds.y + 0.18 * (bounds.height - 1));
  for (let y = Math.round(shoulderCenterY); y >= minimumY; y -= 1) {
    if (hasForegroundNear(mask, sourceWidth, torsoCenterX, y, 2)) {
      return y;
    }
  }
  return null;
}

function findNeckBase(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  headCenterX: number,
  headBottomY: number,
  torsoY: number,
): PixelPoint | null {
  const targetX = Math.round(headCenterX);
  const searchRadius = Math.max(4, Math.round(bounds.width * 0.025));
  const minimumX = Math.max(bounds.x, targetX - searchRadius);
  const maximumX = Math.min(bounds.x + bounds.width - 1, targetX + searchRadius);
  for (let y = Math.round(torsoY); y > headBottomY; y -= 1) {
    const neckRun = foregroundRuns(mask, sourceWidth, y, minimumX, maximumX).find(
      (run) => run.left <= targetX && run.right >= targetX,
    );
    if (neckRun !== undefined) {
      return { x: (neckRun.left + neckRun.right) / 2, y };
    }
  }
  for (let y = Math.round(torsoY); y > headBottomY; y -= 1) {
    const center = foregroundRuns(mask, sourceWidth, y, minimumX, maximumX)
      .map((run) => (run.left + run.right) / 2)
      .sort((left, right) => Math.abs(left - headCenterX) - Math.abs(right - headCenterX))[0];
    if (center !== undefined) {
      return { x: center, y };
    }
  }
  return null;
}

function hasForegroundNear(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  centerX: number,
  centerY: number,
  radius: number,
): boolean {
  const minimumX = Math.max(0, Math.round(centerX) - radius);
  const maximumX = Math.min(sourceWidth - 1, Math.round(centerX) + radius);
  const sourceHeight = Math.floor(mask.length / sourceWidth);
  const minimumY = Math.max(0, Math.round(centerY) - radius);
  const maximumY = Math.min(sourceHeight - 1, Math.round(centerY) + radius);
  for (let y = minimumY; y <= maximumY; y += 1) {
    for (let x = minimumX; x <= maximumX; x += 1) {
      if ((mask[y * sourceWidth + x] ?? 0) > 0) {
        return true;
      }
    }
  }
  return false;
}

function findTorsoSpan(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  minimumNormalizedY: number,
  maximumNormalizedY: number,
  allowSlopedPair: boolean,
): HorizontalSpan | null {
  const minimumY = Math.round(bounds.y + minimumNormalizedY * (bounds.height - 1));
  const maximumY = Math.round(bounds.y + maximumNormalizedY * (bounds.height - 1));
  const centerX = bounds.x + (bounds.width - 1) / 2;
  const searchRadius = Math.max(2, (bounds.width - 1) * 0.22);
  const minimumX = Math.max(bounds.x, Math.floor(centerX - searchRadius));
  const maximumX = Math.min(bounds.x + bounds.width - 1, Math.ceil(centerX + searchRadius));
  const rowCount = maximumY - minimumY + 1;
  const persistentRuns = verticallyPersistentRuns(
    mask,
    sourceWidth,
    minimumY,
    maximumY,
    minimumX,
    maximumX,
    Math.max(2, Math.ceil(rowCount * 0.55)),
  );
  const supportedRuns = persistentRuns.filter((run) => {
    for (let x = run.left; x <= run.right; x += 1) {
      if (hasVerticalDownwardTorsoSupport(mask, sourceWidth, bounds, x, maximumY)) {
        return true;
      }
    }
    return false;
  });
  const persistentPair = closestOutlinePair(supportedRuns, centerX, bounds.width);
  if (persistentPair !== null) {
    return persistentPair;
  }
  if (allowSlopedPair) {
    const dynamicSupportedRuns = persistentRuns.filter((run) => {
      for (let x = run.left; x <= run.right; x += 1) {
        if (hasDownwardTorsoSupport(mask, sourceWidth, bounds, x, maximumY)) {
          return true;
        }
      }
      return false;
    });
    const dynamicPair = closestOutlinePair(dynamicSupportedRuns, centerX, bounds.width);
    if (
      dynamicPair !== null &&
      dynamicPair.right - dynamicPair.left >= Math.max(8, bounds.width * 0.04)
    ) {
      return dynamicPair;
    }
  }
  const thinPersistentRun = [...supportedRuns]
    .filter((run) => (run.right - run.left + 1) / bounds.width <= 0.13)
    .sort(
      (left, right) =>
        Math.abs((left.left + left.right) / 2 - centerX) -
        Math.abs((right.left + right.right) / 2 - centerX),
    )[0];
  if (thinPersistentRun !== undefined) {
    return thinPersistentRun;
  }
  const candidates: HorizontalSpan[] = [];

  for (let y = minimumY; y <= maximumY; y += 1) {
    const runs = foregroundRuns(mask, sourceWidth, y, minimumX, maximumX);
    const centerRun = runs.find((run) => run.left <= centerX && run.right >= centerX);
    if (centerRun !== undefined) {
      if ((centerRun.right - centerRun.left + 1) / bounds.width <= 0.36) {
        candidates.push(centerRun);
      }
      continue;
    }

    const leftRun = [...runs].reverse().find((run) => run.right < centerX);
    const rightRun = runs.find((run) => run.left > centerX);
    if (leftRun !== undefined && rightRun !== undefined) {
      candidates.push({
        left: (leftRun.left + leftRun.right) / 2,
        right: (rightRun.left + rightRun.right) / 2,
      });
    }
  }

  const requiredRows = Math.max(2, Math.ceil((maximumY - minimumY + 1) * 0.35));
  if (candidates.length < requiredRows) {
    return null;
  }
  const left = median(candidates.map((candidate) => candidate.left));
  const right = median(candidates.map((candidate) => candidate.right));
  return left < right ? { left, right } : null;
}

function isUpperTorsoFilled(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  shoulderSpan: HorizontalSpan,
): boolean {
  const minimumY = Math.round(bounds.y + 0.51 * (bounds.height - 1));
  const maximumY = Math.round(bounds.y + 0.59 * (bounds.height - 1));
  const minimumX = Math.ceil(shoulderSpan.left);
  const maximumX = Math.floor(shoulderSpan.right);
  let foregroundPixels = 0;
  let totalPixels = 0;
  for (let y = minimumY; y <= maximumY; y += 1) {
    for (let x = minimumX; x <= maximumX; x += 1) {
      foregroundPixels += mask[y * sourceWidth + x] > 0 ? 1 : 0;
      totalPixels += 1;
    }
  }
  return totalPixels > 0 && foregroundPixels / totalPixels >= 0.45;
}

function verticallyPersistentRuns(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  minimumY: number,
  maximumY: number,
  minimumX: number,
  maximumX: number,
  minimumRows: number,
): readonly HorizontalSpan[] {
  const runs: HorizontalSpan[] = [];
  let runStart: number | null = null;
  for (let x = minimumX; x <= maximumX + 1; x += 1) {
    let foregroundRows = 0;
    if (x <= maximumX) {
      for (let y = minimumY; y <= maximumY; y += 1) {
        if (mask[y * sourceWidth + x] > 0) {
          foregroundRows += 1;
        }
      }
    }
    const persistent = foregroundRows >= minimumRows;
    if (persistent && runStart === null) {
      runStart = x;
    } else if (!persistent && runStart !== null) {
      runs.push({ left: runStart, right: x - 1 });
      runStart = null;
    }
  }
  return runs;
}

function closestOutlinePair(
  runs: readonly HorizontalSpan[],
  centerX: number,
  boundsWidth: number,
): HorizontalSpan | null {
  let best: { readonly span: HorizontalSpan; readonly score: number } | null = null;
  for (let leftIndex = 0; leftIndex < runs.length - 1; leftIndex += 1) {
    const leftRun = runs[leftIndex];
    if (leftRun === undefined) {
      continue;
    }
    for (let rightIndex = leftIndex + 1; rightIndex < runs.length; rightIndex += 1) {
      const rightRun = runs[rightIndex];
      if (rightRun === undefined) {
        continue;
      }
      const left = (leftRun.left + leftRun.right) / 2;
      const right = (rightRun.left + rightRun.right) / 2;
      const spanWidth = right - left;
      const gapWidth = rightRun.left - leftRun.right - 1;
      const leftWidth = leftRun.right - leftRun.left + 1;
      const rightWidth = rightRun.right - rightRun.left + 1;
      const widthSimilarity = Math.min(leftWidth, rightWidth) / Math.max(leftWidth, rightWidth);
      if (
        gapWidth < Math.max(2, boundsWidth * 0.04) ||
        spanWidth > boundsWidth * 0.36 ||
        widthSimilarity < 0.5
      ) {
        continue;
      }
      const score = spanWidth + Math.abs((left + right) / 2 - centerX) * 0.5;
      if (best === null || score < best.score) {
        best = { span: { left, right }, score };
      }
    }
  }
  return best?.span ?? null;
}

function findHeadCenter(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  torsoCenterX: number,
): number | null {
  const minimumY = Math.round(bounds.y + 0.04 * (bounds.height - 1));
  const maximumY = Math.round(bounds.y + 0.3 * (bounds.height - 1));
  const searchRadius = Math.max(3, (bounds.width - 1) * 0.28);
  const minimumX = Math.max(bounds.x, Math.floor(torsoCenterX - searchRadius));
  const maximumX = Math.min(bounds.x + bounds.width - 1, Math.ceil(torsoCenterX + searchRadius));
  const centers: number[] = [];

  for (let y = minimumY; y <= maximumY; y += 1) {
    const runs = foregroundRuns(mask, sourceWidth, y, minimumX, maximumX);
    const first = runs[0];
    const last = runs.at(-1);
    if (first === undefined || last === undefined) {
      continue;
    }
    const spanWidth = last.right - first.left + 1;
    const normalizedWidth = spanWidth / bounds.width;
    if (normalizedWidth >= 0.1 && normalizedWidth <= 0.55) {
      centers.push((first.left + last.right) / 2);
    }
  }

  const requiredRows = Math.max(3, Math.ceil((maximumY - minimumY + 1) * 0.2));
  return centers.length >= requiredRows ? median(centers) : null;
}

function foregroundRuns(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  y: number,
  minimumX: number,
  maximumX: number,
): readonly HorizontalSpan[] {
  const runs: HorizontalSpan[] = [];
  let runStart: number | null = null;
  for (let x = minimumX; x <= maximumX + 1; x += 1) {
    const foreground = x <= maximumX && mask[y * sourceWidth + x] > 0;
    if (foreground && runStart === null) {
      runStart = x;
    } else if (!foreground && runStart !== null) {
      runs.push({ left: runStart, right: x - 1 });
      runStart = null;
    }
  }
  return runs;
}

function hasSeparatedLowerLimbs(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
): boolean {
  const maximumY = bounds.y + bounds.height - 1;
  const centerX = bounds.x + (bounds.width - 1) / 2;
  for (const cut of [0.78, 0.82, 0.86, 0.9]) {
    const minimumY = Math.round(bounds.y + cut * (bounds.height - 1));
    const pixelIndices: number[] = [];
    for (let y = minimumY; y <= maximumY; y += 1) {
      for (let x = bounds.x; x < bounds.x + bounds.width; x += 1) {
        const pixelIndex = y * sourceWidth + x;
        if (mask[pixelIndex] > 0) {
          pixelIndices.push(pixelIndex);
        }
      }
    }

    const minimumVerticalSpan = Math.max(4, (maximumY - minimumY + 1) * 0.35);
    const lowerLimbComponents = collectConnectedPixelComponents(pixelIndices, sourceWidth)
      .map((component) => {
        let minimumX = Number.POSITIVE_INFINITY;
        let maximumX = Number.NEGATIVE_INFINITY;
        let minimumComponentY = Number.POSITIVE_INFINITY;
        let maximumComponentY = Number.NEGATIVE_INFINITY;
        for (const pixelIndex of component) {
          const x = pixelIndex % sourceWidth;
          const y = Math.floor(pixelIndex / sourceWidth);
          minimumX = Math.min(minimumX, x);
          maximumX = Math.max(maximumX, x);
          minimumComponentY = Math.min(minimumComponentY, y);
          maximumComponentY = Math.max(maximumComponentY, y);
        }
        return {
          centerX: (minimumX + maximumX) / 2,
          verticalSpan: maximumComponentY - minimumComponentY + 1,
        };
      })
      .filter((component) => component.verticalSpan >= minimumVerticalSpan);
    if (
      lowerLimbComponents.some((component) => component.centerX < centerX) &&
      lowerLimbComponents.some((component) => component.centerX > centerX)
    ) {
      return true;
    }
  }
  return false;
}

function foregroundColumnRuns(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  x: number,
  minimumY: number,
  maximumY: number,
): readonly VerticalSpan[] {
  const runs: VerticalSpan[] = [];
  let runStart: number | null = null;
  for (let y = minimumY; y <= maximumY + 1; y += 1) {
    const foreground = y <= maximumY && mask[y * sourceWidth + x] > 0;
    if (foreground && runStart === null) {
      runStart = y;
    } else if (!foreground && runStart !== null) {
      runs.push({ top: runStart, bottom: y - 1 });
      runStart = null;
    }
  }
  return runs;
}

function normalizedX(x: number, bounds: NonNullable<LocalArtworkAnalysis["bounds"]>): number {
  return (x - bounds.x) / Math.max(1, bounds.width - 1);
}

function normalizedY(y: number, bounds: NonNullable<LocalArtworkAnalysis["bounds"]>): number {
  return (y - bounds.y) / Math.max(1, bounds.height - 1);
}

function normalizedPoint(
  point: PixelPoint,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
): NormalizedPoint {
  return {
    x: normalizedX(point.x, bounds),
    y: normalizedY(point.y, bounds),
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

export function normalizeSourceHash(value: string): SourceHash {
  const digest = value.startsWith("sha256:") ? value.slice(7) : value;
  if (!SHA_256_PATTERN.test(digest)) {
    throw new TypeError("Artwork sourceHash must contain 64 lowercase SHA-256 hex characters.");
  }
  return `sha256:${digest}`;
}

function assertValidInputs(artwork: CanonicalArtwork, analysis: LocalArtworkAnalysis): void {
  assertValidPixels(artwork);
  const expectedMaskLength = artwork.width * artwork.height;
  for (const [name, mask] of [
    ["visualMask", analysis.visualMask],
    ["supportMask", analysis.supportMask],
  ] as const) {
    if (mask.length !== expectedMaskLength) {
      throw new RangeError(`${name} dimensions do not match the canonical artwork.`);
    }
  }

  for (let index = 0; index < expectedMaskLength; index += 1) {
    if (analysis.visualMask[index] > 0 && analysis.supportMask[index] === 0) {
      throw new Error("supportMask must contain every visible artwork pixel.");
    }
  }

  if (analysis.bounds !== null) {
    const { x, y, width, height } = analysis.bounds;
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > artwork.width ||
      y + height > artwork.height
    ) {
      throw new RangeError("Analysis bounds must be an integer rectangle inside the artwork.");
    }
  }
}

export function createSupportMesh(
  sourceWidth: number,
  sourceHeight: number,
  supportMask: Uint8ClampedArray,
  jointRestPositions: readonly number[],
  hasSeparatedLegs: boolean,
): MeshContract {
  const polylines: BodyGroupPolyline[] = BODY_GROUP_JOINT_CHAINS.flatMap(
    (chain): readonly BodyGroupPolyline[] => {
      if (!hasSeparatedLegs && (chain.group === "left-leg" || chain.group === "right-leg")) {
        return [];
      }
      const points = chain.joints.flatMap((jointIndex): readonly [number, number][] => {
        const x = jointRestPositions[jointIndex * 2];
        const y = jointRestPositions[jointIndex * 2 + 1];
        return x === undefined || y === undefined ? [] : [[x, y]];
      });
      return points.length === 0 ? [] : [{ bodyGroup: chain.group, points }];
    },
  );
  return createContourSupportMesh(sourceWidth, sourceHeight, supportMask, polylines);
}

function findExistingFaceRegions(
  mesh: MeshContract,
  artwork: RgbaPixels,
  analysis: FaceAnalysisInput,
  jointPoints: readonly NormalizedPoint[],
  sourceDrawing?: DrawingDocument,
): readonly FaceControlRegion[] {
  const bounds = analysis.bounds;
  if (bounds === null) {
    return [];
  }

  const headCenterX = bounds.x + (jointPoints[2]?.x ?? 0.5) * (bounds.width - 1);
  const headBottom = findHeadBottom(analysis.visualMask, artwork.width, bounds, headCenterX);
  const drawnHeadBounds = findDrawnHeadBounds(
    sourceDrawing,
    artwork.width,
    artwork.height,
    bounds,
    headCenterX,
  );
  const resolvedHeadBottom = drawnHeadBounds?.maximumY ?? headBottom;
  const headMaximumY = normalizedY(resolvedHeadBottom, bounds);
  const headPixels = collectVisiblePixels(
    artwork,
    analysis,
    bounds,
    0.08,
    0.92,
    0,
    headMaximumY,
  ).filter((pixelIndex) =>
    drawnHeadBounds === null
      ? true
      : pixelIsInsideBounds(pixelIndex, artwork.width, drawnHeadBounds),
  );
  const headArea = Math.max(
    1,
    Math.ceil(bounds.width * 0.84) * Math.ceil((resolvedHeadBottom - bounds.y + 1) * 0.84),
  );
  const sparseLineArtwork = headPixels.length / headArea < 0.65;
  const headBounds = headPixels.reduce(
    (current, pixelIndex) => {
      const x = pixelIndex % artwork.width;
      const y = Math.floor(pixelIndex / artwork.width);
      return {
        minimumX: Math.min(current.minimumX, x),
        maximumX: Math.max(current.maximumX, x),
        minimumY: Math.min(current.minimumY, y),
        maximumY: Math.max(current.maximumY, y),
      };
    },
    {
      minimumX: artwork.width,
      maximumX: 0,
      minimumY: artwork.height,
      maximumY: 0,
    },
  );
  const faceBounds =
    drawnHeadBounds !== null
      ? {
          x: drawnHeadBounds.minimumX,
          y: drawnHeadBounds.minimumY,
          width: drawnHeadBounds.maximumX - drawnHeadBounds.minimumX + 1,
          height: drawnHeadBounds.maximumY - drawnHeadBounds.minimumY + 1,
        }
      : headPixels.length > 0
        ? {
            x: headBounds.minimumX,
            y: headBounds.minimumY,
            width: headBounds.maximumX - headBounds.minimumX + 1,
            height: headBounds.maximumY - headBounds.minimumY + 1,
          }
        : bounds;
  const targets = [
    { name: "left-eye", minimumX: 0.18, maximumX: 0.5, minimumY: 0.38, maximumY: 0.68 },
    { name: "right-eye", minimumX: 0.5, maximumX: 0.82, minimumY: 0.38, maximumY: 0.68 },
    { name: "mouth", minimumX: 0.2, maximumX: 0.8, minimumY: 0.58, maximumY: 0.88 },
  ] as const;
  const headColor = medianColor(headPixels, artwork.data);
  const featureCandidates = headPixels.filter((pixelIndex) => {
    if (sparseLineArtwork) {
      if (analysis.estimatedBackground === null) {
        return true;
      }
      const dataIndex = pixelIndex * 4;
      return (
        Math.hypot(
          artwork.data[dataIndex] - analysis.estimatedBackground[0],
          artwork.data[dataIndex + 1] - analysis.estimatedBackground[1],
          artwork.data[dataIndex + 2] - analysis.estimatedBackground[2],
        ) >= SPARSE_FEATURE_BACKGROUND_DISTANCE
      );
    }
    const dataIndex = pixelIndex * 4;
    return (
      Math.hypot(
        artwork.data[dataIndex] - headColor[0],
        artwork.data[dataIndex + 1] - headColor[1],
        artwork.data[dataIndex + 2] - headColor[2],
      ) >= 36
    );
  });
  const candidates: Array<{ readonly index: number; readonly x: number; readonly y: number }> = [];
  for (let index = 0; index < mesh.restPositions.length; index += 2) {
    const x = mesh.restPositions[index];
    const y = mesh.restPositions[index + 1];
    const normalizedY = (y - bounds.y) / Math.max(1, bounds.height - 1);
    if (normalizedY <= 0.34) {
      candidates.push({ index: index / 2, x, y });
    }
  }

  const resolvedTargets: readonly FaceTarget[] = targets.map((target) => {
    const paddingX = Math.max(1, faceBounds.width * 0.03);
    const paddingY = Math.max(1, faceBounds.height * 0.03);
    return {
      name: target.name,
      expectedX: faceBounds.x + ((target.minimumX + target.maximumX) / 2) * (faceBounds.width - 1),
      expectedY: faceBounds.y + ((target.minimumY + target.maximumY) / 2) * (faceBounds.height - 1),
      bounds: {
        minimumX: faceBounds.x + target.minimumX * (faceBounds.width - 1) - paddingX,
        maximumX: faceBounds.x + target.maximumX * (faceBounds.width - 1) + paddingX,
        minimumY: faceBounds.y + target.minimumY * (faceBounds.height - 1) - paddingY,
        maximumY: faceBounds.y + target.maximumY * (faceBounds.height - 1) + paddingY,
      },
    };
  });
  const assignments = assignFaceFeaturePixels(featureCandidates, artwork.width, resolvedTargets);

  return resolvedTargets.flatMap((target, targetIndex): readonly FaceControlRegion[] => {
    const featurePixels = assignments[targetIndex] ?? [];
    if (featurePixels.length === 0) {
      return [];
    }
    const targetX =
      featurePixels.reduce((total, pixelIndex) => total + (pixelIndex % artwork.width), 0) /
      featurePixels.length;
    const targetY =
      featurePixels.reduce(
        (total, pixelIndex) => total + Math.floor(pixelIndex / artwork.width),
        0,
      ) / featurePixels.length;
    const nearest = [...candidates]
      .sort((left, right) => {
        const leftDistance = Math.hypot(left.x - targetX, left.y - targetY);
        const rightDistance = Math.hypot(right.x - targetX, right.y - targetY);
        return leftDistance - rightDistance || left.index - right.index;
      })
      .slice(0, 4)
      .map((candidate) => candidate.index);
    return nearest.length === 0
      ? []
      : [{ name: target.name, vertexIndices: nearest, sourcePixelIndices: featurePixels }];
  });
}

function findDrawnHeadBounds(
  document: DrawingDocument | undefined,
  targetWidth: number,
  targetHeight: number,
  characterBounds: ArtworkBounds,
  headCenterX: number,
): PixelBounds | null {
  if (document === undefined) {
    return null;
  }
  const scaleX = targetWidth / document.width;
  const scaleY = targetHeight / document.height;
  const maximumCenterY = characterBounds.y + (characterBounds.height - 1) * 0.4;
  const candidates = document.strokes.flatMap((stroke): readonly PixelBounds[] => {
    if (stroke.tool !== "brush" || stroke.points.length < 8) {
      return [];
    }
    const first = stroke.points[0];
    const last = stroke.points.at(-1);
    if (first === undefined || last === undefined) {
      return [];
    }
    let minimumX = Number.POSITIVE_INFINITY;
    let maximumX = Number.NEGATIVE_INFINITY;
    let minimumY = Number.POSITIVE_INFINITY;
    let maximumY = Number.NEGATIVE_INFINITY;
    for (const point of stroke.points) {
      minimumX = Math.min(minimumX, point.x * scaleX);
      maximumX = Math.max(maximumX, point.x * scaleX);
      minimumY = Math.min(minimumY, point.y * scaleY);
      maximumY = Math.max(maximumY, point.y * scaleY);
    }
    const width = maximumX - minimumX;
    const height = maximumY - minimumY;
    const scaledBrushSize = stroke.size * Math.max(scaleX, scaleY);
    const closureDistance = Math.hypot((last.x - first.x) * scaleX, (last.y - first.y) * scaleY);
    const centerY = (minimumY + maximumY) / 2;
    if (
      closureDistance > Math.max(scaledBrushSize * 2, Math.hypot(width, height) * 0.12) ||
      width < characterBounds.width * 0.08 ||
      width > characterBounds.width * 0.6 ||
      height < characterBounds.height * 0.08 ||
      height > characterBounds.height * 0.45 ||
      centerY > maximumCenterY ||
      width < height * 0.35
    ) {
      return [];
    }
    const radius = scaledBrushSize / 2;
    return [
      {
        minimumX: Math.max(0, Math.floor(minimumX - radius)),
        maximumX: Math.min(targetWidth - 1, Math.ceil(maximumX + radius)),
        minimumY: Math.max(0, Math.floor(minimumY - radius)),
        maximumY: Math.min(targetHeight - 1, Math.ceil(maximumY + radius)),
      },
    ];
  });
  return (
    candidates.sort(
      (left, right) =>
        Math.abs((left.minimumX + left.maximumX) / 2 - headCenterX) -
          Math.abs((right.minimumX + right.maximumX) / 2 - headCenterX) ||
        left.minimumY - right.minimumY,
    )[0] ?? null
  );
}

function remapFaceControlRegions(
  regions: readonly FaceControlRegion[],
  analysisWidth: number,
  analysisHeight: number,
  sourceWidth: number,
  sourceHeight: number,
  sourceVisualMask: Uint8ClampedArray,
): readonly FaceControlRegion[] {
  if (analysisWidth === sourceWidth && analysisHeight === sourceHeight) {
    return regions;
  }
  return regions.map((region) => {
    const sourcePixelIndices = new Set<number>();
    for (const analysisPixelIndex of region.sourcePixelIndices ?? []) {
      const analysisX = analysisPixelIndex % analysisWidth;
      const analysisY = Math.floor(analysisPixelIndex / analysisWidth);
      const minimumX = Math.floor((analysisX * sourceWidth) / analysisWidth);
      const maximumX = Math.min(
        sourceWidth - 1,
        Math.ceil(((analysisX + 1) * sourceWidth) / analysisWidth) - 1,
      );
      const minimumY = Math.floor((analysisY * sourceHeight) / analysisHeight);
      const maximumY = Math.min(
        sourceHeight - 1,
        Math.ceil(((analysisY + 1) * sourceHeight) / analysisHeight) - 1,
      );
      for (let y = minimumY; y <= maximumY; y += 1) {
        for (let x = minimumX; x <= maximumX; x += 1) {
          const sourcePixelIndex = y * sourceWidth + x;
          if ((sourceVisualMask[sourcePixelIndex] ?? 0) > 0) {
            sourcePixelIndices.add(sourcePixelIndex);
          }
        }
      }
    }
    return { ...region, sourcePixelIndices: [...sourcePixelIndices] };
  });
}

function bindFaceControlVertices(
  regions: readonly FaceControlRegion[],
  mesh: MeshContract,
  sourceWidth: number,
): readonly FaceControlRegion[] {
  return regions.flatMap((region): readonly FaceControlRegion[] => {
    const sourcePixelIndices = region.sourcePixelIndices ?? [];
    if (sourcePixelIndices.length === 0) {
      return [];
    }
    const targetX =
      sourcePixelIndices.reduce((sum, pixelIndex) => sum + (pixelIndex % sourceWidth), 0) /
      sourcePixelIndices.length;
    const targetY =
      sourcePixelIndices.reduce(
        (sum, pixelIndex) => sum + Math.floor(pixelIndex / sourceWidth),
        0,
      ) / sourcePixelIndices.length;
    const vertexIndices = Array.from(
      { length: mesh.restPositions.length / 2 },
      (_, vertexIndex) => vertexIndex,
    )
      .sort((left, right) => {
        const leftDistance =
          ((mesh.restPositions[left * 2] ?? 0) - targetX) ** 2 +
          ((mesh.restPositions[left * 2 + 1] ?? 0) - targetY) ** 2;
        const rightDistance =
          ((mesh.restPositions[right * 2] ?? 0) - targetX) ** 2 +
          ((mesh.restPositions[right * 2 + 1] ?? 0) - targetY) ** 2;
        return leftDistance - rightDistance || left - right;
      })
      .slice(0, 4);
    return vertexIndices.length === 0 ? [] : [{ ...region, vertexIndices }];
  });
}

function createArtworkAnalysisInput(pixels: RgbaPixels): RgbaPixels {
  const dimensions = analysisInputDimensions(pixels.width, pixels.height);
  if (dimensions.width === pixels.width && dimensions.height === pixels.height) {
    return pixels;
  }
  return {
    ...dimensions,
    data: resizeNearestNeighbor(
      pixels.data,
      pixels.width,
      pixels.height,
      dimensions.width,
      dimensions.height,
      4,
    ),
  };
}

function createMaskAnalysisInput(
  analysis: LocalArtworkAnalysis,
  width: number,
  height: number,
): LocalAnalysisMaskInput {
  const dimensions = analysisInputDimensions(width, height);
  const resizedMask =
    dimensions.width === width && dimensions.height === height
      ? analysis.visualMask
      : resizeNearestNeighbor(
          analysis.visualMask,
          width,
          height,
          dimensions.width,
          dimensions.height,
          1,
        );
  const geometry = measureCharacterMask(resizedMask, dimensions.width, dimensions.height);
  return {
    ...dimensions,
    visualMask: resizedMask,
    bounds: geometry.bounds,
    mode: analysis.mode,
  };
}

function analysisInputDimensions(
  width: number,
  height: number,
): { readonly width: number; readonly height: number } {
  const longEdge = Math.max(width, height);
  if (longEdge <= ANALYSIS_LONG_EDGE_LIMIT) {
    return { width, height };
  }
  const scale = ANALYSIS_LONG_EDGE_LIMIT / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function resizeNearestNeighbor(
  source: Uint8ClampedArray,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  channels: number,
): Uint8ClampedArray {
  const target = new Uint8ClampedArray(targetWidth * targetHeight * channels);
  for (let targetY = 0; targetY < targetHeight; targetY += 1) {
    const sourceY = Math.min(
      sourceHeight - 1,
      Math.floor(((targetY + 0.5) * sourceHeight) / targetHeight),
    );
    for (let targetX = 0; targetX < targetWidth; targetX += 1) {
      const sourceX = Math.min(
        sourceWidth - 1,
        Math.floor(((targetX + 0.5) * sourceWidth) / targetWidth),
      );
      const sourceIndex = (sourceY * sourceWidth + sourceX) * channels;
      const targetIndex = (targetY * targetWidth + targetX) * channels;
      for (let channel = 0; channel < channels; channel += 1) {
        target[targetIndex + channel] = source[sourceIndex + channel] ?? 0;
      }
    }
  }
  return target;
}

function assignFaceFeaturePixels(
  pixelIndices: readonly number[],
  sourceWidth: number,
  targets: readonly FaceTarget[],
): readonly (readonly number[])[] {
  if (pixelIndices.length === 0) {
    return targets.map(() => []);
  }
  const components = collectConnectedPixelComponents(pixelIndices, sourceWidth);
  const candidateLists = targets.map((target) =>
    components
      .flatMap((component): readonly FaceCandidate[] => {
        const clipped = component.filter((pixelIndex) =>
          pixelIsInsideBounds(pixelIndex, sourceWidth, target.bounds),
        );
        return collectConnectedPixelComponents(clipped, sourceWidth).map((pixels) => ({
          pixels,
          score: scoreFaceCandidate(pixels, component.length, sourceWidth, target),
        }));
      })
      .filter((candidate) => candidate.score <= MAX_FACE_CANDIDATE_SCORE)
      .sort(
        (left, right) =>
          left.score - right.score ||
          (left.pixels[0] ?? Number.POSITIVE_INFINITY) -
            (right.pixels[0] ?? Number.POSITIVE_INFINITY),
      )
      .slice(0, MAX_FACE_CANDIDATES_PER_TARGET),
  );
  return selectJointFaceAssignment(candidateLists, targets, sourceWidth);
}

function collectConnectedPixelComponents(
  pixelIndices: readonly number[],
  sourceWidth: number,
): readonly (readonly number[])[] {
  const remaining = new Set(pixelIndices);
  const components: number[][] = [];
  for (const start of pixelIndices) {
    if (!remaining.delete(start)) {
      continue;
    }
    const component = [start];
    const pending = [start];
    while (pending.length > 0) {
      const current = pending.pop();
      if (current === undefined) {
        break;
      }
      const x = current % sourceWidth;
      const y = Math.floor(current / sourceWidth);
      for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
        for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
          if (offsetX === 0 && offsetY === 0) {
            continue;
          }
          const neighborX = x + offsetX;
          const neighbor = (y + offsetY) * sourceWidth + neighborX;
          if (neighborX < 0 || neighborX >= sourceWidth || !remaining.delete(neighbor)) {
            continue;
          }
          component.push(neighbor);
          pending.push(neighbor);
        }
      }
    }
    components.push(component);
  }
  return components;
}

function pixelIsInsideBounds(
  pixelIndex: number,
  sourceWidth: number,
  bounds: PixelBounds,
): boolean {
  const x = pixelIndex % sourceWidth;
  const y = Math.floor(pixelIndex / sourceWidth);
  return (
    x >= bounds.minimumX && x <= bounds.maximumX && y >= bounds.minimumY && y <= bounds.maximumY
  );
}

function scoreFaceCandidate(
  pixels: readonly number[],
  componentSize: number,
  sourceWidth: number,
  target: FaceTarget,
): number {
  const centerX =
    pixels.reduce((sum, pixelIndex) => sum + (pixelIndex % sourceWidth), 0) / pixels.length;
  const centerY =
    pixels.reduce((sum, pixelIndex) => sum + Math.floor(pixelIndex / sourceWidth), 0) /
    pixels.length;
  const halfWidth = Math.max(1, (target.bounds.maximumX - target.bounds.minimumX + 1) / 2);
  const halfHeight = Math.max(1, (target.bounds.maximumY - target.bounds.minimumY + 1) / 2);
  const targetArea = Math.max(
    1,
    (target.bounds.maximumX - target.bounds.minimumX + 1) *
      (target.bounds.maximumY - target.bounds.minimumY + 1),
  );
  const distance = Math.hypot(
    (centerX - target.expectedX) / halfWidth,
    (centerY - target.expectedY) / halfHeight,
  );
  const sizePenalty = Math.sqrt(pixels.length / targetArea) * 0.2;
  const clippingPenalty = (1 - pixels.length / componentSize) * 0.75;
  return distance + sizePenalty + clippingPenalty;
}

function selectJointFaceAssignment(
  candidateLists: readonly (readonly FaceCandidate[])[],
  targets: readonly FaceTarget[],
  sourceWidth: number,
): readonly (readonly number[])[] {
  let bestScore = Number.POSITIVE_INFINITY;
  let bestAssignments: readonly (readonly number[])[] = targets.map(() => []);
  const selected: Array<FaceCandidate | undefined> = [];

  const visit = (targetIndex: number): void => {
    if (targetIndex < targets.length) {
      for (const candidate of [undefined, ...(candidateLists[targetIndex] ?? [])]) {
        selected[targetIndex] = candidate;
        visit(targetIndex + 1);
      }
      return;
    }

    const assignments = partitionCandidateOverlap(selected, targets, sourceWidth);
    if (
      selected.some(
        (candidate, index) => candidate !== undefined && assignments[index]?.length === 0,
      )
    ) {
      return;
    }
    const score = selected.reduce((total, candidate, index) => {
      if (candidate === undefined) {
        return total + MAX_FACE_CANDIDATE_SCORE;
      }
      const retainedFraction = (assignments[index]?.length ?? 0) / candidate.pixels.length;
      return total + candidate.score + (1 - retainedFraction) * 0.25;
    }, 0);
    if (score < bestScore) {
      bestScore = score;
      bestAssignments = assignments;
    }
  };

  visit(0);
  return bestAssignments;
}

function partitionCandidateOverlap(
  selected: readonly (FaceCandidate | undefined)[],
  targets: readonly FaceTarget[],
  sourceWidth: number,
): readonly (readonly number[])[] {
  const owners = new Map<number, number[]>();
  selected.forEach((candidate, targetIndex) => {
    for (const pixelIndex of candidate?.pixels ?? []) {
      const targetOwners = owners.get(pixelIndex) ?? [];
      targetOwners.push(targetIndex);
      owners.set(pixelIndex, targetOwners);
    }
  });
  const assignments = targets.map((): number[] => []);
  for (const [pixelIndex, targetOwners] of owners) {
    const x = pixelIndex % sourceWidth;
    const y = Math.floor(pixelIndex / sourceWidth);
    const targetIndex = [...targetOwners].sort((leftIndex, rightIndex) => {
      const targetDistance = (index: number): number => {
        const target = targets[index];
        if (target === undefined) {
          return Number.POSITIVE_INFINITY;
        }
        const halfWidth = Math.max(1, (target.bounds.maximumX - target.bounds.minimumX + 1) / 2);
        const halfHeight = Math.max(1, (target.bounds.maximumY - target.bounds.minimumY + 1) / 2);
        return Math.hypot((x - target.expectedX) / halfWidth, (y - target.expectedY) / halfHeight);
      };
      return targetDistance(leftIndex) - targetDistance(rightIndex) || leftIndex - rightIndex;
    })[0];
    if (targetIndex !== undefined) {
      assignments[targetIndex]?.push(pixelIndex);
    }
  }
  return assignments.map((pixels) => pixels.sort((left, right) => left - right));
}

function findHeadBottom(
  mask: Uint8ClampedArray,
  sourceWidth: number,
  bounds: NonNullable<LocalArtworkAnalysis["bounds"]>,
  headCenterX: number,
): number {
  const maximumY = Math.round(bounds.y + 0.34 * (bounds.height - 1));
  const searchRadius = Math.max(4, (bounds.width - 1) * 0.3);
  const minimumX = Math.max(bounds.x, Math.floor(headCenterX - searchRadius));
  const maximumX = Math.min(bounds.x + bounds.width - 1, Math.ceil(headCenterX + searchRadius));
  const requiredHeadHeight = Math.max(8, Math.round(bounds.height * 0.08));
  let widestHeadSpan = 0;
  let establishedAt: number | null = null;
  let narrowStart: number | null = null;

  for (let y = bounds.y; y <= maximumY; y += 1) {
    const runs = foregroundRuns(mask, sourceWidth, y, minimumX, maximumX);
    const first = runs[0];
    const last = runs.at(-1);
    if (first === undefined || last === undefined) {
      narrowStart = null;
      continue;
    }
    const spanWidth = last.right - first.left + 1;
    if (spanWidth >= Math.max(6, bounds.width * 0.1)) {
      widestHeadSpan = Math.max(widestHeadSpan, spanWidth);
      establishedAt ??= y;
    }
    const canContract =
      establishedAt !== null && y - establishedAt >= requiredHeadHeight && widestHeadSpan > 0;
    const isNarrow = canContract && spanWidth <= Math.max(5, widestHeadSpan * 0.42);
    if (!isNarrow) {
      narrowStart = null;
      continue;
    }
    narrowStart ??= y;
    if (y - narrowStart >= 2) {
      return Math.max(bounds.y, narrowStart - 1);
    }
  }
  return maximumY;
}

function collectVisiblePixels(
  artwork: RgbaPixels,
  analysis: FaceAnalysisInput,
  bounds: NonNullable<FaceAnalysisInput["bounds"]>,
  minimumX: number,
  maximumX: number,
  minimumY: number,
  maximumY: number,
): readonly number[] {
  const startX = Math.ceil(bounds.x + minimumX * (bounds.width - 1));
  const endX = Math.floor(bounds.x + maximumX * (bounds.width - 1));
  const startY = Math.ceil(bounds.y + minimumY * (bounds.height - 1));
  const endY = Math.floor(bounds.y + maximumY * (bounds.height - 1));
  const pixels: number[] = [];
  for (let y = startY; y <= endY; y += 1) {
    for (let x = startX; x <= endX; x += 1) {
      const pixelIndex = y * artwork.width + x;
      if (analysis.visualMask[pixelIndex] > 0) {
        pixels.push(pixelIndex);
      }
    }
  }
  return pixels;
}

function medianColor(
  pixelIndices: readonly number[],
  data: Uint8ClampedArray,
): readonly [number, number, number] {
  if (pixelIndices.length === 0) {
    return [0, 0, 0];
  }
  const channels = [0, 1, 2].map((channel) =>
    pixelIndices.map((pixelIndex) => data[pixelIndex * 4 + channel]).sort((a, b) => a - b),
  );
  const middle = Math.floor(pixelIndices.length / 2);
  return [channels[0][middle], channels[1][middle], channels[2][middle]];
}

function createArtifactReference<TRole extends "original-texture" | "visual-mask" | "support-mask">(
  role: TRole,
  contentHash: SourceHash,
  width: number,
  height: number,
): {
  readonly id: string;
  readonly role: TRole;
  readonly uri: string;
  readonly contentHash: SourceHash;
  readonly mimeType: "image/png";
  readonly width: number;
  readonly height: number;
  readonly immutable: true;
} {
  const digest = contentHash.slice(7);
  return {
    id: `automatic-${role}-${digest.slice(0, 16)}`,
    role,
    uri: `doodle-life://local-artifact/${digest}/${role}.png`,
    contentHash,
    mimeType: "image/png" as const,
    width,
    height,
    immutable: true as const,
  };
}

async function hashMask(
  width: number,
  height: number,
  mask: Uint8ClampedArray,
): Promise<SourceHash> {
  const payload = new Uint8Array(8 + mask.length);
  const dimensions = new DataView(payload.buffer, 0, 8);
  dimensions.setUint32(0, width, false);
  dimensions.setUint32(4, height, false);
  payload.set(mask, 8);
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) {
    throw new Error("SHA-256 is unavailable in this browser.");
  }
  const digest = Array.from(new Uint8Array(await subtle.digest("SHA-256", payload)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `sha256:${digest}`;
}
