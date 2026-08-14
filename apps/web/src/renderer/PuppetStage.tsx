import {
  type FaceControlRegion,
  type RigArtifact,
  sampleJointMotionClip,
  sampleMotionClip,
  type VersionedMotionClip,
} from "@doodle-life/rig-format";
import {
  Application,
  Assets,
  type Buffer,
  Container,
  Graphics,
  Matrix,
  MeshPlane,
  MeshSimple,
  Sprite,
  Text,
  Texture,
} from "pixi.js";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  accumulateJointRootMotion,
  applyAuthoredFootContacts,
  createFootLockWorkspace,
  createSkeletalRuntime,
  evaluateForwardKinematics,
  type FootLockWorkspace,
  type SkeletalRuntime,
  skinVerticesLinearBlend,
} from "./skeletalMotion";
import {
  assertSourceOnlyCanvasMatchesRig,
  createFaceTextureCanvases,
  type SourceOnlyCanvas,
} from "./sourceCanvas";
import {
  applyBlinkDeformation,
  applyVoiceDeformation,
  assertStageMotionCompatible,
  BLINK_CLOSE_FACTOR,
  bindSkeletonToMesh,
  blendJointMotionTransition,
  blendMotionTransition,
  composeFaceLayerTransform,
  createBlinkPlayback,
  createBodyGroupDepthLookup,
  createPlaybackClock,
  createStageDiagnostics,
  deformMouthPlane,
  groupRigTriangles,
  isJointMotionClip,
  type MouthExpression,
  resolveBodyGroupDepth,
  resolveBodyVoiceTransform,
  resolveFaceLayerDepth,
  resolveFacePose,
  resolveMeshDebugBodyGroupColor,
  resolveSkeletonDebugJointPositions,
  STAGE_SOURCE_FIT_RATIO,
  type StageBackdropTransform,
  type StageDiagnostics,
  type StageLayerOverrides,
  type StageSceneTransform,
  type StageShape,
  sampleBlinkPlayback,
  samplePlaybackClock,
  uploadSampledVertexPositions,
} from "./stageModel";

const STAGE_SIZE = 720;
const EMPTY_JOINT_POSITIONS: readonly number[] = [];

export interface PuppetStageProps {
  readonly rig: RigArtifact;
  readonly clip: VersionedMotionClip;
  readonly sourceCanvas: SourceOnlyCanvas;
  readonly playing: boolean;
  readonly deterministicTimeMs?: number;
  readonly seekTimeMs?: number;
  readonly backgroundColor: string;
  readonly backdropUrl?: string;
  readonly backdropTransform: StageBackdropTransform;
  readonly caption: string;
  readonly shape: StageShape;
  readonly transform: StageSceneTransform;
  readonly layerOverrides: StageLayerOverrides;
  readonly voiceLevel?: number;
  readonly mouthExpression: MouthExpression;
  readonly showSkeletonDebug?: boolean;
  readonly showMeshDebug?: boolean;
  readonly showRendererBadge?: boolean;
  readonly onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
  readonly onDiagnostics?: (diagnostics: StageDiagnostics) => void;
  readonly onPlaybackTimeChange?: (timeMs: number) => void;
}

interface BackdropAsset {
  readonly url: string;
  sprite: Sprite | null;
  released: boolean;
  releasePromise: Promise<void> | null;
}

interface RuntimeMesh {
  readonly mesh: MeshSimple;
  readonly positionBuffer: Buffer;
}

interface MeshDebugGroupEdges {
  readonly bodyGroup: string;
  readonly edges: Uint32Array;
}

interface Runtime {
  readonly app: Application;
  readonly puppet: Container;
  readonly meshes: ReadonlyMap<string, RuntimeMesh>;
  readonly faceSprites: readonly {
    readonly name: "left-eye" | "mouth" | "right-eye";
    readonly region: FaceControlRegion;
    readonly sprite: Sprite | MeshPlane;
    readonly anchorX: number;
    readonly anchorY: number;
    readonly transform: Matrix;
    readonly mouthPlane?: {
      readonly mesh: MeshPlane;
      readonly restPositions: Float32Array;
      readonly width: number;
      readonly height: number;
    };
  }[];
  readonly caption: Text;
  readonly shape: Graphics;
  readonly skeletonDebug: Graphics;
  readonly meshDebug: Graphics;
  meshDebugEdges: readonly MeshDebugGroupEdges[] | null;
  texture: Texture;
  readonly faceTextures: readonly Texture[];
  backdrop: BackdropAsset | null;
  playbackClock: ReturnType<typeof createPlaybackClock>;
  blinkPlayback: ReturnType<typeof createBlinkPlayback>;
  validatedClip: VersionedMotionClip;
  depthByBodyGroup: ReturnType<typeof createBodyGroupDepthLookup>;
  readonly skeletalRuntime: SkeletalRuntime;
  readonly sampledVertexPositions: Float32Array;
  readonly sampledRootTranslation: Float32Array;
  sampledTrackRotations: Float32Array;
  footLockWorkspace: FootLockWorkspace | null;
  jointTrackToRigIndices: Int16Array;
  readonly sampledLocalRotations: Float32Array;
  readonly sampledNormalizedRootTranslation: Float32Array;
  readonly fkRootTranslation: Float32Array;
  readonly worldJointPositions: Float32Array;
  readonly worldJointRotations: Float32Array;
  readonly transitionFromVertexPositions: Float32Array;
  readonly transitionFromRootTranslation: Float32Array;
  readonly transitionFromLocalRotations: Float32Array;
  readonly transitionFromNormalizedRootTranslation: Float32Array;
  transitionUsesJointAngles: boolean;
  readonly rootScaleX: number;
  readonly rootScaleY: number;
  transitionStartedAtMs: number | null;
  clipCompatible: boolean;
  lastDiagnosticAt: number;
}

function createJointTrackMapping(clip: VersionedMotionClip, rig: RigArtifact): Int16Array {
  if (!isJointMotionClip(clip)) {
    return new Int16Array(0);
  }
  const rigIndexes = new Map(rig.skeleton.jointNames.map((name, index) => [name, index]));
  const mapping = new Int16Array(clip.jointNames.length);
  mapping.fill(-1);
  clip.jointNames.forEach((name, index) => {
    mapping[index] = rigIndexes.get(name) ?? -1;
  });
  return mapping;
}

function meshSize(restPositions: readonly number[]): readonly [number, number] {
  let minimumX = Number.POSITIVE_INFINITY;
  let minimumY = Number.POSITIVE_INFINITY;
  let maximumX = Number.NEGATIVE_INFINITY;
  let maximumY = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < restPositions.length; index += 2) {
    minimumX = Math.min(minimumX, restPositions[index] ?? minimumX);
    minimumY = Math.min(minimumY, restPositions[index + 1] ?? minimumY);
    maximumX = Math.max(maximumX, restPositions[index] ?? maximumX);
    maximumY = Math.max(maximumY, restPositions[index + 1] ?? maximumY);
  }
  return [Math.max(1, maximumX - minimumX), Math.max(1, maximumY - minimumY)];
}

function drawStageShape(graphics: Graphics, shape: StageShape): void {
  graphics.clear();
  graphics.visible = shape !== "none";
  if (shape === "sun") {
    graphics.circle(610, 104, 54).fill({ color: 0xf6c85f, alpha: 0.86 });
    return;
  }
  if (shape === "star") {
    const points: number[] = [];
    const centerX = 610;
    const centerY = 108;
    for (let pointIndex = 0; pointIndex < 10; pointIndex += 1) {
      const radius = pointIndex % 2 === 0 ? 58 : 27;
      const angle = -Math.PI / 2 + (pointIndex * Math.PI) / 5;
      points.push(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius);
    }
    graphics.poly(points).fill({ color: 0xef6a52, alpha: 0.88 });
  }
}

function drawSkeletonDebug(
  graphics: Graphics,
  rig: RigArtifact,
  jointPositions: ArrayLike<number>,
  visible: boolean,
): void {
  graphics.clear();
  graphics.visible = visible;
  if (!visible) {
    return;
  }
  for (let jointIndex = 0; jointIndex < rig.skeleton.jointNames.length; jointIndex += 1) {
    const parentIndex = rig.skeleton.parentIndices[jointIndex] ?? -1;
    if (
      parentIndex < 0 ||
      !rig.skeleton.enabledFlags[jointIndex] ||
      !rig.skeleton.enabledFlags[parentIndex]
    ) {
      continue;
    }
    graphics
      .moveTo(jointPositions[parentIndex * 2] ?? 0, jointPositions[parentIndex * 2 + 1] ?? 0)
      .lineTo(jointPositions[jointIndex * 2] ?? 0, jointPositions[jointIndex * 2 + 1] ?? 0);
  }
  graphics.stroke({ color: 0x2d7fb8, width: 2.5, alpha: 0.92 });
  for (let jointIndex = 0; jointIndex < rig.skeleton.jointNames.length; jointIndex += 1) {
    if (!rig.skeleton.enabledFlags[jointIndex]) {
      continue;
    }
    graphics
      .circle(jointPositions[jointIndex * 2] ?? 0, jointPositions[jointIndex * 2 + 1] ?? 0, 3.6)
      .fill({ color: 0xf4b942, alpha: 0.96 })
      .stroke({ color: 0x17324d, width: 1.3 });
  }
}

function createMeshDebugEdges(triangleIndices: ArrayLike<number>): Uint32Array {
  const edgeKeys = new Set<string>();
  const edges: number[] = [];
  for (let triangleIndex = 0; triangleIndex < triangleIndices.length; triangleIndex += 3) {
    const first = triangleIndices[triangleIndex] ?? 0;
    const second = triangleIndices[triangleIndex + 1] ?? 0;
    const third = triangleIndices[triangleIndex + 2] ?? 0;
    for (const [from, to] of [
      [first, second],
      [second, third],
      [third, first],
    ] as const) {
      const minimum = Math.min(from, to);
      const maximum = Math.max(from, to);
      const key = `${minimum}:${maximum}`;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        edges.push(minimum, maximum);
      }
    }
  }
  return new Uint32Array(edges);
}

function drawMeshDebug(
  graphics: Graphics,
  rig: RigArtifact,
  vertexPositions: ArrayLike<number>,
  cachedEdges: readonly MeshDebugGroupEdges[] | null,
): readonly MeshDebugGroupEdges[] {
  const groupedEdges =
    cachedEdges ??
    groupRigTriangles(rig).map(({ name, indices }) => ({
      bodyGroup: name,
      edges: createMeshDebugEdges(indices),
    }));
  graphics.clear();
  graphics.visible = true;
  for (const { bodyGroup, edges } of groupedEdges) {
    for (let edgeIndex = 0; edgeIndex < edges.length; edgeIndex += 2) {
      const from = edges[edgeIndex] ?? 0;
      const to = edges[edgeIndex + 1] ?? 0;
      graphics
        .moveTo(vertexPositions[from * 2] ?? 0, vertexPositions[from * 2 + 1] ?? 0)
        .lineTo(vertexPositions[to * 2] ?? 0, vertexPositions[to * 2 + 1] ?? 0);
    }
    graphics.stroke({
      color: resolveMeshDebugBodyGroupColor(bodyGroup),
      width: 1.35,
      alpha: 0.88,
    });
  }
  return groupedEdges;
}

export function PuppetStage(props: PuppetStageProps) {
  const captionDescriptionId = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<Runtime | null>(null);
  const backdropReleaseRef = useRef<Promise<void>>(Promise.resolve());
  const latestPropsRef = useRef(props);
  const onCanvasReadyRef = useRef(props.onCanvasReady);
  const [rendererName, setRendererName] = useState("starting");
  const [runtimeGeneration, setRuntimeGeneration] = useState(0);
  const [backdropError, setBackdropError] = useState<string>();
  latestPropsRef.current = props;
  onCanvasReadyRef.current = props.onCanvasReady;
  const displayedLayerDepths = useMemo(() => {
    const depths = createBodyGroupDepthLookup(props.clip);
    return {
      face: resolveFaceLayerDepth(depths, props.layerOverrides),
      leftArm: resolveBodyGroupDepth(depths, "left-arm", props.layerOverrides),
      rightArm: resolveBodyGroupDepth(depths, "right-arm", props.layerOverrides),
    };
  }, [props.clip, props.layerOverrides]);

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) {
      return;
    }
    const mountHost = host;

    let cancelled = false;
    let app: Application | null = null;
    let initialized = false;
    let ticker: (() => void) | null = null;

    async function mount(): Promise<void> {
      const initialClip = latestPropsRef.current.clip;
      assertStageMotionCompatible(props.rig, initialClip);
      assertSourceOnlyCanvasMatchesRig(props.sourceCanvas, props.rig);

      const nextApp = new Application();
      app = nextApp;
      await nextApp.init({
        width: STAGE_SIZE,
        height: STAGE_SIZE,
        preference: "webgl",
        antialias: true,
        autoDensity: false,
        resolution: 1,
        backgroundColor: "#fffaf0",
        preserveDrawingBuffer: true,
      });
      initialized = true;
      if (cancelled) {
        nextApp.destroy(true, true);
        return;
      }

      const faceCanvases = createFaceTextureCanvases(
        props.sourceCanvas,
        props.rig.faceControlRegions ?? [],
      );
      const texture = Texture.from(faceCanvases.base, true);
      const puppet = new Container({ sortableChildren: true });
      const meshes = new Map<string, RuntimeMesh>();
      for (const group of groupRigTriangles(props.rig)) {
        const mesh = new MeshSimple({
          texture,
          vertices: new Float32Array(props.rig.mesh.restPositions),
          uvs: new Float32Array(props.rig.mesh.textureUVs),
          indices: group.indices,
          topology: "triangle-list",
        });
        mesh.label = group.name;
        mesh.autoUpdate = false;
        meshes.set(group.name, {
          mesh,
          positionBuffer: mesh.geometry.getBuffer("aPosition"),
        });
        puppet.addChild(mesh);
      }
      const faceTextures: Texture[] = [];
      const regionsByName = new Map(
        (props.rig.faceControlRegions ?? []).map((region) => [region.name, region]),
      );
      const faceSprites = faceCanvases.layers.flatMap((layer) => {
        const region = regionsByName.get(layer.name);
        if (region === undefined) {
          return [];
        }
        const faceTexture = Texture.from(layer.canvas, true);
        faceTextures.push(faceTexture);
        const sprite =
          layer.name === "mouth"
            ? new MeshPlane({ texture: faceTexture, verticesX: 9, verticesY: 2 })
            : new Sprite(faceTexture);
        const mouthPlane =
          sprite instanceof MeshPlane
            ? {
                mesh: sprite,
                restPositions: new Float32Array(
                  sprite.geometry.getAttribute("aPosition").buffer.data,
                ),
                width: layer.canvas.width,
                height: layer.canvas.height,
              }
            : undefined;
        if (sprite instanceof Sprite) {
          sprite.anchor.set(0.5);
        }
        sprite.label = `face-${layer.name}`;
        const anchorX = layer.bounds.x + layer.bounds.width / 2;
        const anchorY = layer.bounds.y + layer.bounds.height / 2;
        sprite.position.set(anchorX, anchorY);
        puppet.addChild(sprite);
        return [
          {
            name: layer.name,
            region,
            sprite,
            anchorX,
            anchorY,
            transform: new Matrix(),
            mouthPlane,
          },
        ];
      });

      const shape = new Graphics();
      shape.label = "scene-shape";
      shape.zIndex = -50;
      const skeletonDebug = new Graphics();
      skeletonDebug.label = "skeleton-debug-overlay";
      skeletonDebug.zIndex = 2_000;
      skeletonDebug.visible = false;
      const meshDebug = new Graphics();
      meshDebug.label = "mesh-debug-overlay";
      meshDebug.zIndex = 1_900;
      meshDebug.visible = false;
      const skeletonBindings = bindSkeletonToMesh(props.rig);
      puppet.addChild(meshDebug);
      puppet.addChild(skeletonDebug);
      const caption = new Text({
        text: "",
        style: {
          fontFamily: "Atkinson Hyperlegible",
          fontSize: 30,
          fontWeight: "700",
          fill: 0x17324d,
          align: "center",
          wordWrap: true,
          wordWrapWidth: 620,
          stroke: { color: 0xfffaf0, width: 8 },
        },
      });
      caption.anchor.set(0.5, 1);
      caption.position.set(STAGE_SIZE / 2, STAGE_SIZE - 24);
      caption.zIndex = 500;

      nextApp.stage.sortableChildren = true;
      nextApp.stage.addChild(shape);
      nextApp.stage.addChild(puppet);
      nextApp.stage.addChild(caption);

      const skeletalRuntime = createSkeletalRuntime(props.rig);
      const [rootScaleX, rootScaleY] = meshSize(props.rig.mesh.restPositions);
      const runtime: Runtime = {
        app: nextApp,
        puppet,
        meshes,
        faceSprites,
        caption,
        shape,
        skeletonDebug,
        meshDebug,
        meshDebugEdges: null,
        texture,
        faceTextures,
        backdrop: null,
        playbackClock: createPlaybackClock(initialClip.id),
        blinkPlayback: createBlinkPlayback(props.rig.sourceHash),
        validatedClip: initialClip,
        depthByBodyGroup: createBodyGroupDepthLookup(initialClip, props.rig),
        skeletalRuntime,
        sampledVertexPositions: new Float32Array(props.rig.mesh.restPositions),
        sampledRootTranslation: new Float32Array(2),
        sampledTrackRotations: new Float32Array(
          isJointMotionClip(initialClip) ? initialClip.jointNames.length : 0,
        ),
        footLockWorkspace: isJointMotionClip(initialClip)
          ? createFootLockWorkspace(skeletalRuntime, initialClip)
          : null,
        jointTrackToRigIndices: createJointTrackMapping(initialClip, props.rig),
        sampledLocalRotations: new Float32Array(skeletalRuntime.jointCount),
        sampledNormalizedRootTranslation: new Float32Array(2),
        fkRootTranslation: new Float32Array(2),
        worldJointPositions: new Float32Array(skeletalRuntime.jointCount * 2),
        worldJointRotations: new Float32Array(skeletalRuntime.jointCount),
        transitionFromVertexPositions: new Float32Array(props.rig.mesh.restPositions.length),
        transitionFromRootTranslation: new Float32Array(2),
        transitionFromLocalRotations: new Float32Array(skeletalRuntime.jointCount),
        transitionFromNormalizedRootTranslation: new Float32Array(2),
        transitionUsesJointAngles: false,
        rootScaleX,
        rootScaleY,
        transitionStartedAtMs: null,
        clipCompatible: true,
        lastDiagnosticAt: -Infinity,
      };
      runtimeRef.current = runtime;
      setRuntimeGeneration((generation) => generation + 1);

      const sourceWidth = props.rig.artifacts.originalTexture.width;
      const sourceHeight = props.rig.artifacts.originalTexture.height;
      puppet.pivot.set(sourceWidth / 2, sourceHeight / 2);

      ticker = () => {
        const latest = latestPropsRef.current;
        const now = performance.now();
        if (runtime.validatedClip !== latest.clip) {
          const previousWasJointClip = isJointMotionClip(runtime.validatedClip);
          runtime.transitionFromVertexPositions.set(runtime.sampledVertexPositions);
          runtime.transitionFromRootTranslation.set(runtime.sampledRootTranslation);
          runtime.transitionFromLocalRotations.set(runtime.sampledLocalRotations);
          runtime.transitionFromNormalizedRootTranslation.set(
            runtime.sampledNormalizedRootTranslation,
          );
          runtime.transitionUsesJointAngles =
            previousWasJointClip && isJointMotionClip(latest.clip);
          runtime.transitionStartedAtMs = now;
          runtime.validatedClip = latest.clip;
          if (
            isJointMotionClip(latest.clip) &&
            runtime.sampledTrackRotations.length !== latest.clip.jointNames.length
          ) {
            runtime.sampledTrackRotations = new Float32Array(latest.clip.jointNames.length);
          }
          runtime.jointTrackToRigIndices = createJointTrackMapping(latest.clip, latest.rig);
          runtime.footLockWorkspace = isJointMotionClip(latest.clip)
            ? createFootLockWorkspace(runtime.skeletalRuntime, latest.clip)
            : null;
          try {
            assertStageMotionCompatible(latest.rig, latest.clip);
            runtime.clipCompatible = true;
            runtime.depthByBodyGroup = createBodyGroupDepthLookup(latest.clip, latest.rig);
            runtime.puppet.label = `puppet-${latest.clip.id}`;
            setRendererName(`PixiJS 8 / ${runtime.app.renderer.name}`);
          } catch (error) {
            runtime.clipCompatible = false;
            setRendererName(
              error instanceof Error ? `Renderer error: ${error.message}` : "Renderer error",
            );
          }
        }
        if (!runtime.clipCompatible) {
          return;
        }
        const playback = samplePlaybackClock(
          runtime.playbackClock,
          latest.clip.id,
          latest.playing,
          now,
        );
        runtime.playbackClock = playback.clock;
        const currentTimeMs = latest.deterministicTimeMs ?? playback.timeMs;
        let sourceTimeMs = 0;
        if (isJointMotionClip(latest.clip)) {
          const sample = sampleJointMotionClip(
            latest.clip,
            currentTimeMs,
            runtime.sampledTrackRotations,
            runtime.sampledNormalizedRootTranslation,
          );
          sourceTimeMs = sample.sourceTimeMs;
          accumulateJointRootMotion(
            latest.clip,
            currentTimeMs,
            runtime.sampledNormalizedRootTranslation,
            runtime.sampledNormalizedRootTranslation,
          );
          runtime.sampledLocalRotations.fill(0);
          for (
            let trackIndex = 0;
            trackIndex < runtime.jointTrackToRigIndices.length;
            trackIndex += 1
          ) {
            const rigJointIndex = runtime.jointTrackToRigIndices[trackIndex] ?? -1;
            if (rigJointIndex >= 0) {
              runtime.sampledLocalRotations[rigJointIndex] =
                runtime.sampledTrackRotations[trackIndex] ?? 0;
            }
          }
          if (runtime.transitionStartedAtMs !== null && runtime.transitionUsesJointAngles) {
            const progress = blendJointMotionTransition(
              runtime.transitionFromLocalRotations,
              runtime.sampledLocalRotations,
              runtime.transitionFromNormalizedRootTranslation,
              runtime.sampledNormalizedRootTranslation,
              now - runtime.transitionStartedAtMs,
              runtime.sampledNormalizedRootTranslation,
            );
            if (progress >= 1) {
              runtime.transitionStartedAtMs = null;
            }
          }
          runtime.fkRootTranslation[0] =
            (runtime.sampledNormalizedRootTranslation[0] ?? 0) * runtime.rootScaleX;
          runtime.fkRootTranslation[1] =
            (runtime.sampledNormalizedRootTranslation[1] ?? 0) * runtime.rootScaleY;
          evaluateForwardKinematics(
            runtime.skeletalRuntime,
            runtime.sampledLocalRotations,
            runtime.fkRootTranslation,
            runtime.worldJointPositions,
            runtime.worldJointRotations,
          );
          if (runtime.footLockWorkspace !== null) {
            applyAuthoredFootContacts(
              runtime.skeletalRuntime,
              latest.clip,
              currentTimeMs,
              sourceTimeMs,
              runtime.sampledLocalRotations,
              runtime.fkRootTranslation,
              runtime.worldJointPositions,
              runtime.worldJointRotations,
              runtime.rootScaleX,
              runtime.rootScaleY,
              runtime.footLockWorkspace,
            );
          }
          skinVerticesLinearBlend(
            runtime.skeletalRuntime,
            runtime.worldJointPositions,
            runtime.worldJointRotations,
            runtime.sampledVertexPositions,
          );
          runtime.sampledRootTranslation.fill(0);
        } else {
          const sample = sampleMotionClip(
            latest.clip,
            currentTimeMs,
            runtime.sampledVertexPositions,
          );
          sourceTimeMs = sample.sourceTimeMs;
          runtime.sampledRootTranslation.set(sample.rootTranslation);
          runtime.sampledLocalRotations.fill(0);
          runtime.sampledNormalizedRootTranslation.fill(0);
        }
        if (runtime.transitionStartedAtMs !== null && !runtime.transitionUsesJointAngles) {
          const progress = blendMotionTransition(
            runtime.transitionFromVertexPositions,
            runtime.sampledVertexPositions,
            runtime.transitionFromRootTranslation,
            runtime.sampledRootTranslation,
            now - runtime.transitionStartedAtMs,
            runtime.sampledRootTranslation,
          );
          if (progress >= 1) {
            runtime.transitionStartedAtMs = null;
          }
        }
        latest.onPlaybackTimeChange?.(sourceTimeMs);
        const voiceLevel = Math.max(0, Math.min(1, latest.voiceLevel ?? 0));
        const voice = applyVoiceDeformation(latest.rig, voiceLevel);
        const blinkSample = sampleBlinkPlayback(
          runtime.blinkPlayback,
          latest.rig.sourceHash,
          latest.playing,
          now,
          latest.deterministicTimeMs,
        );
        runtime.blinkPlayback = blinkSample.playback;
        const blink = applyBlinkDeformation(latest.rig, blinkSample.level);
        for (const [group, { mesh, positionBuffer }] of runtime.meshes) {
          uploadSampledVertexPositions(positionBuffer, runtime.sampledVertexPositions);
          mesh.zIndex = resolveBodyGroupDepth(
            runtime.depthByBodyGroup,
            group,
            latest.layerOverrides,
          );
        }
        const faceLayerDepth = resolveFaceLayerDepth(
          runtime.depthByBodyGroup,
          latest.layerOverrides,
        );
        for (const faceSprite of runtime.faceSprites) {
          const pose = resolveFacePose(
            latest.rig,
            faceSprite.region,
            runtime.sampledVertexPositions,
            faceSprite.anchorX,
            faceSprite.anchorY,
          );
          const eyeScaleY =
            faceSprite.mouthPlane === undefined ? 1 - blink.level * BLINK_CLOSE_FACTOR : 1;
          composeFaceLayerTransform(
            pose,
            1,
            eyeScaleY,
            faceSprite.transform,
            faceSprite.mouthPlane === undefined ? 0 : faceSprite.mouthPlane.width / 2,
            faceSprite.mouthPlane === undefined ? 0 : faceSprite.mouthPlane.height / 2,
          );
          faceSprite.sprite.setFromMatrix(faceSprite.transform);
          if (faceSprite.mouthPlane !== undefined) {
            const positionBuffer =
              faceSprite.mouthPlane.mesh.geometry.getAttribute("aPosition").buffer;
            positionBuffer.data.set(
              deformMouthPlane(
                faceSprite.mouthPlane.restPositions,
                faceSprite.mouthPlane.width,
                faceSprite.mouthPlane.height,
                latest.mouthExpression,
                voiceLevel,
              ),
            );
            positionBuffer.update();
          }
          faceSprite.sprite.zIndex = faceLayerDepth;
        }
        const showSkeletonDebug = latest.showSkeletonDebug ?? false;
        const debugJointPositions = showSkeletonDebug
          ? isJointMotionClip(latest.clip)
            ? runtime.worldJointPositions
            : (resolveSkeletonDebugJointPositions(
                true,
                skeletonBindings,
                runtime.sampledVertexPositions,
              ) ?? EMPTY_JOINT_POSITIONS)
          : EMPTY_JOINT_POSITIONS;
        drawSkeletonDebug(
          runtime.skeletonDebug,
          latest.rig,
          debugJointPositions,
          showSkeletonDebug,
        );
        if (latest.showMeshDebug ?? false) {
          runtime.meshDebugEdges = drawMeshDebug(
            runtime.meshDebug,
            latest.rig,
            runtime.sampledVertexPositions,
            runtime.meshDebugEdges,
          );
        } else if (runtime.meshDebug.visible) {
          runtime.meshDebug.clear();
          runtime.meshDebug.visible = false;
        }

        const baseScale = Math.min(
          (STAGE_SIZE * STAGE_SOURCE_FIT_RATIO) / sourceWidth,
          (STAGE_SIZE * STAGE_SOURCE_FIT_RATIO) / sourceHeight,
        );
        const bodyVoiceTransform = resolveBodyVoiceTransform(voice.mode, voiceLevel);
        runtime.puppet.scale.set(
          baseScale * latest.transform.scale * bodyVoiceTransform.scaleX,
          baseScale * latest.transform.scale * bodyVoiceTransform.scaleY,
        );
        runtime.puppet.rotation = (latest.transform.rotationDegrees * Math.PI) / 180;
        runtime.puppet.position.set(
          STAGE_SIZE / 2 + latest.transform.x + runtime.sampledRootTranslation[0] * baseScale,
          STAGE_SIZE / 2 +
            latest.transform.y +
            runtime.sampledRootTranslation[1] * baseScale +
            bodyVoiceTransform.yOffset,
        );
        if (runtime.backdrop?.sprite !== null && runtime.backdrop?.sprite !== undefined) {
          const backdrop = runtime.backdrop.sprite;
          const backdropScale =
            Math.max(STAGE_SIZE / backdrop.texture.width, STAGE_SIZE / backdrop.texture.height) *
            latest.backdropTransform.scale;
          backdrop.scale.set(backdropScale);
          backdrop.position.set(
            STAGE_SIZE / 2 + latest.backdropTransform.x,
            STAGE_SIZE / 2 + latest.backdropTransform.y,
          );
        }
        runtime.app.renderer.background.color = latest.backgroundColor;
        runtime.caption.text = latest.caption;
        runtime.caption.visible = latest.caption.trim().length > 0;
        drawStageShape(runtime.shape, latest.shape);

        if (now - runtime.lastDiagnosticAt >= 250 || latest.deterministicTimeMs !== undefined) {
          runtime.lastDiagnosticAt = now;
          latest.onDiagnostics?.(
            createStageDiagnostics(
              latest.rig,
              latest.clip,
              `PixiJS 8 / ${runtime.app.renderer.name}`,
              latest.playing,
              sourceTimeMs,
              blink.level,
              runtime.blinkPlayback.cycle,
            ),
          );
        }
      };
      nextApp.ticker.add(ticker);

      nextApp.canvas.className = "puppet-canvas";
      nextApp.canvas.setAttribute("role", "img");
      nextApp.canvas.setAttribute(
        "aria-label",
        "Animated character rendered only from the accepted source artwork",
      );
      nextApp.canvas.setAttribute("aria-describedby", captionDescriptionId);
      mountHost.replaceChildren(nextApp.canvas);
      setRendererName(`PixiJS 8 / ${nextApp.renderer.name}`);
      onCanvasReadyRef.current?.(nextApp.canvas);
    }

    void mount().catch((error: unknown) => {
      if (!cancelled) {
        setRendererName(
          error instanceof Error ? `Renderer error: ${error.message}` : "Renderer error",
        );
      }
    });

    return () => {
      cancelled = true;
      const runtime = runtimeRef.current;
      if (runtime !== null && runtime.app === app) {
        if (ticker !== null) {
          runtime.app.ticker.remove(ticker);
        }
        if (runtime.backdrop !== null) {
          backdropReleaseRef.current = releaseBackdropAsset(runtime.backdrop);
          runtime.backdrop = null;
        }
        runtime.texture.destroy(false);
        runtime.faceTextures.forEach((texture) => {
          texture.destroy(false);
        });
        runtime.app.destroy(true, true);
        runtimeRef.current = null;
      } else if (initialized) {
        app?.destroy(true, true);
      }
      onCanvasReadyRef.current?.(null);
    };
  }, [captionDescriptionId, props.rig, props.sourceCanvas]);

  useEffect(() => {
    if (runtimeGeneration === 0 || props.seekTimeMs === undefined) {
      return;
    }
    if (!Number.isFinite(props.seekTimeMs) || props.seekTimeMs < 0) {
      throw new RangeError("Playback seek time must be a non-negative finite number.");
    }
    const runtime = runtimeRef.current;
    if (runtime === null) {
      return;
    }
    runtime.playbackClock = {
      clipId: props.clip.id,
      accumulatedMs: props.seekTimeMs,
      runningSinceMs: null,
    };
  }, [props.clip.id, props.seekTimeMs, runtimeGeneration]);

  useEffect(() => {
    if (runtimeGeneration === 0) {
      return;
    }
    const runtime = runtimeRef.current;
    if (runtime === null) {
      return;
    }
    setBackdropError(undefined);
    if (props.backdropUrl === undefined) {
      return;
    }

    const asset: BackdropAsset = {
      url: props.backdropUrl,
      sprite: null,
      released: false,
      releasePromise: null,
    };
    runtime.backdrop = asset;
    void backdropReleaseRef.current
      .then(() => Assets.load<Texture>({ src: asset.url, parser: "texture" }))
      .then((texture) => {
        if (asset.released || runtimeRef.current !== runtime || runtime.backdrop !== asset) {
          return;
        }
        const backdrop = new Sprite(texture);
        backdrop.label = "uploaded-backdrop";
        backdrop.anchor.set(0.5);
        backdrop.zIndex = -100;
        runtime.app.stage.addChild(backdrop);
        asset.sprite = backdrop;
      })
      .catch((error: unknown) => {
        if (asset.released) {
          return;
        }
        if (runtime.backdrop === asset) {
          runtime.backdrop = null;
        }
        backdropReleaseRef.current = releaseBackdropAsset(asset);
        setBackdropError(
          error instanceof Error
            ? `Backdrop could not be displayed: ${error.message}`
            : "Backdrop could not be displayed.",
        );
      });

    return () => {
      if (runtime.backdrop === asset) {
        runtime.backdrop = null;
      }
      backdropReleaseRef.current = releaseBackdropAsset(asset);
    };
  }, [props.backdropUrl, runtimeGeneration]);

  return (
    <div
      className="puppet-stage-frame"
      data-renderer={rendererName}
      data-rig-provenance={props.rig.provenance.kind}
      data-skeleton-overlay={props.showSkeletonDebug ? "visible" : "hidden"}
      data-mesh-overlay={props.showMeshDebug ? "visible" : "hidden"}
      data-face-layer-depth={displayedLayerDepths.face}
      data-left-arm-layer-depth={displayedLayerDepths.leftArm}
      data-right-arm-layer-depth={displayedLayerDepths.rightArm}
    >
      <div className="puppet-stage" ref={hostRef} />
      <span className="sr-only" id={captionDescriptionId}>
        {props.caption.trim().length === 0 ? "" : `Scene caption: ${props.caption}`}
      </span>
      {props.showRendererBadge === false ? null : (
        <p className="renderer-badge" aria-live="polite">
          <span aria-hidden="true">◆</span> {rendererName} · source pixels only
          {props.showSkeletonDebug ? " · skeleton debug overlay" : ""}
          {props.showMeshDebug ? " · mesh debug overlay" : ""}
        </p>
      )}
      {backdropError === undefined ? null : (
        <p className="renderer-error" role="alert">
          {backdropError}
        </p>
      )}
    </div>
  );
}

function releaseBackdropAsset(asset: BackdropAsset): Promise<void> {
  if (asset.releasePromise !== null) {
    return asset.releasePromise;
  }
  asset.released = true;
  asset.sprite?.destroy({ texture: false, textureSource: false });
  asset.sprite = null;
  asset.releasePromise = Assets.unload(asset.url).catch(() => undefined);
  return asset.releasePromise;
}
