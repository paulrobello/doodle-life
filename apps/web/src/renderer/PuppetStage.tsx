import {
  type FaceControlRegion,
  type MotionClip,
  type RigArtifact,
  sampleMotionClip,
} from "@doodle-life/rig-format";
import {
  Application,
  Assets,
  Container,
  Graphics,
  MeshPlane,
  MeshSimple,
  Sprite,
  Text,
  Texture,
} from "pixi.js";
import { useEffect, useId, useRef, useState } from "react";
import {
  assertSourceOnlyCanvasMatchesRig,
  createFaceTextureCanvases,
  type SourceOnlyCanvas,
} from "./sourceCanvas";
import {
  applyBlinkDeformation,
  applyVoiceDeformation,
  assertStageMotionCompatible,
  bindSkeletonToMesh,
  createBlinkCycle,
  createPlaybackClock,
  createStageDiagnostics,
  deformMouthPlane,
  groupRigTriangles,
  resolveBodyGroupDepth,
  resolveSkeletonJointPositions,
  type StageBackdropTransform,
  type StageDiagnostics,
  type StageLayerOverrides,
  type StageSceneTransform,
  type StageShape,
  type MouthExpression,
  sampleBlinkLevel,
  samplePlaybackClock,
} from "./stageModel";

const STAGE_SIZE = 720;

export interface PuppetStageProps {
  readonly rig: RigArtifact;
  readonly clip: MotionClip;
  readonly sourceCanvas: SourceOnlyCanvas;
  readonly playing: boolean;
  readonly deterministicTimeMs?: number;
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
  readonly showRendererBadge?: boolean;
  readonly onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
  readonly onDiagnostics?: (diagnostics: StageDiagnostics) => void;
}

interface BackdropAsset {
  readonly url: string;
  sprite: Sprite | null;
  released: boolean;
  releasePromise: Promise<void> | null;
}

interface Runtime {
  readonly app: Application;
  readonly puppet: Container;
  readonly meshes: ReadonlyMap<string, MeshSimple>;
  readonly faceSprites: readonly {
    readonly name: "left-eye" | "mouth" | "right-eye";
    readonly region: FaceControlRegion;
    readonly sprite: Sprite | MeshPlane;
    readonly anchorX: number;
    readonly anchorY: number;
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
  texture: Texture;
  readonly faceTextures: readonly Texture[];
  backdrop: BackdropAsset | null;
  playbackClock: ReturnType<typeof createPlaybackClock>;
  readonly blinkStartedAtMs: number;
  blinkSourceHash: string;
  blinkCycle: ReturnType<typeof createBlinkCycle>;
  validatedClip: MotionClip;
  clipCompatible: boolean;
  lastDiagnosticAt: number;
}

interface FacePose {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly scale: number;
}

function resolveFacePose(
  rig: RigArtifact,
  region: FaceControlRegion,
  vertexPositions: readonly number[],
  anchorX: number,
  anchorY: number,
): FacePose {
  const indices = region.vertexIndices.filter(
    (index) =>
      Number.isInteger(index) &&
      index >= 0 &&
      index * 2 + 1 < rig.mesh.restPositions.length &&
      index * 2 + 1 < vertexPositions.length,
  );
  if (indices.length === 0) {
    return { x: anchorX, y: anchorY, rotation: 0, scale: 1 };
  }

  const restCenterX =
    indices.reduce((sum, index) => sum + (rig.mesh.restPositions[index * 2] ?? 0), 0) /
    indices.length;
  const restCenterY =
    indices.reduce((sum, index) => sum + (rig.mesh.restPositions[index * 2 + 1] ?? 0), 0) /
    indices.length;
  const currentCenterX =
    indices.reduce((sum, index) => sum + (vertexPositions[index * 2] ?? 0), 0) / indices.length;
  const currentCenterY =
    indices.reduce((sum, index) => sum + (vertexPositions[index * 2 + 1] ?? 0), 0) / indices.length;

  let dot = 0;
  let cross = 0;
  let restMagnitude = 0;
  for (const index of indices) {
    const restX = (rig.mesh.restPositions[index * 2] ?? restCenterX) - restCenterX;
    const restY = (rig.mesh.restPositions[index * 2 + 1] ?? restCenterY) - restCenterY;
    const currentX = (vertexPositions[index * 2] ?? currentCenterX) - currentCenterX;
    const currentY = (vertexPositions[index * 2 + 1] ?? currentCenterY) - currentCenterY;
    dot += restX * currentX + restY * currentY;
    cross += restX * currentY - restY * currentX;
    restMagnitude += restX * restX + restY * restY;
  }
  const rotation = restMagnitude > 1e-6 ? Math.atan2(cross, dot) : 0;
  const scale = restMagnitude > 1e-6 ? Math.hypot(dot, cross) / restMagnitude : 1;
  const offsetX = anchorX - restCenterX;
  const offsetY = anchorY - restCenterY;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  return {
    x: currentCenterX + scale * (offsetX * cosine - offsetY * sine),
    y: currentCenterY + scale * (offsetX * sine + offsetY * cosine),
    rotation,
    scale,
  };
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
  jointPositions: readonly number[],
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
      const meshes = new Map<string, MeshSimple>();
      for (const group of groupRigTriangles(props.rig)) {
        const mesh = new MeshSimple({
          texture,
          vertices: new Float32Array(props.rig.mesh.restPositions),
          uvs: new Float32Array(props.rig.mesh.textureUVs),
          indices: group.indices,
          topology: "triangle-list",
        });
        mesh.label = group.name;
        mesh.autoUpdate = true;
        meshes.set(group.name, mesh);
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
        } else {
          sprite.pivot.set(layer.canvas.width / 2, layer.canvas.height / 2);
        }
        sprite.label = `face-${layer.name}`;
        const anchorX = layer.bounds.x + layer.bounds.width / 2;
        const anchorY = layer.bounds.y + layer.bounds.height / 2;
        sprite.position.set(anchorX, anchorY);
        puppet.addChild(sprite);
        return [{ name: layer.name, region, sprite, anchorX, anchorY, mouthPlane }];
      });

      const shape = new Graphics();
      shape.label = "scene-shape";
      shape.zIndex = -50;
      const skeletonDebug = new Graphics();
      skeletonDebug.label = "skeleton-debug-overlay";
      skeletonDebug.zIndex = 2_000;
      skeletonDebug.visible = false;
      const skeletonBindings = bindSkeletonToMesh(props.rig);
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

      const runtime: Runtime = {
        app: nextApp,
        puppet,
        meshes,
        faceSprites,
        caption,
        shape,
        skeletonDebug,
        texture,
        faceTextures,
        backdrop: null,
        playbackClock: createPlaybackClock(initialClip.id),
        blinkStartedAtMs: performance.now(),
        blinkSourceHash: props.rig.sourceHash,
        blinkCycle: createBlinkCycle(props.rig.sourceHash),
        validatedClip: initialClip,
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
          runtime.validatedClip = latest.clip;
          try {
            assertStageMotionCompatible(latest.rig, latest.clip);
            runtime.clipCompatible = true;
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
        const sample = sampleMotionClip(latest.clip, currentTimeMs);
        const voiceLevel = Math.max(0, Math.min(1, latest.voiceLevel ?? 0));
        const voice = applyVoiceDeformation(latest.rig, sample.vertexPositions, voiceLevel);
        const blinkTimeMs =
          latest.deterministicTimeMs ?? Math.max(0, now - runtime.blinkStartedAtMs);
        if (runtime.blinkSourceHash !== latest.rig.sourceHash) {
          runtime.blinkSourceHash = latest.rig.sourceHash;
          runtime.blinkCycle = createBlinkCycle(latest.rig.sourceHash);
        }
        const blink = applyBlinkDeformation(
          latest.rig,
          sample.vertexPositions,
          sampleBlinkLevel(runtime.blinkCycle, blinkTimeMs),
        );
        for (const [group, mesh] of runtime.meshes) {
          mesh.vertices = new Float32Array(sample.vertexPositions);
          mesh.zIndex = resolveBodyGroupDepth(latest.clip, group, latest.layerOverrides);
        }
        for (const faceSprite of runtime.faceSprites) {
          const pose = resolveFacePose(
            latest.rig,
            faceSprite.region,
            sample.vertexPositions,
            faceSprite.anchorX,
            faceSprite.anchorY,
          );
          faceSprite.sprite.position.set(pose.x, pose.y);
          faceSprite.sprite.rotation = pose.rotation;
          if (faceSprite.mouthPlane === undefined) {
            faceSprite.sprite.scale.set(pose.scale, pose.scale * (1 - blink.level * 0.92));
          } else {
            faceSprite.sprite.scale.set(pose.scale);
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
          faceSprite.sprite.zIndex =
            resolveBodyGroupDepth(latest.clip, "head", latest.layerOverrides) + 0.5;
        }
        drawSkeletonDebug(
          runtime.skeletonDebug,
          latest.rig,
          resolveSkeletonJointPositions(skeletonBindings, sample.vertexPositions),
          latest.showSkeletonDebug ?? false,
        );

        const baseScale = Math.min(
          (STAGE_SIZE * 0.68) / sourceWidth,
          (STAGE_SIZE * 0.68) / sourceHeight,
        );
        const bodyVoiceLevel = voice.mode === "body" ? voiceLevel : 0;
        runtime.puppet.scale.set(
          baseScale * latest.transform.scale * (1 + bodyVoiceLevel * 0.018),
          baseScale * latest.transform.scale * (1 - bodyVoiceLevel * 0.028),
        );
        runtime.puppet.rotation = (latest.transform.rotationDegrees * Math.PI) / 180;
        runtime.puppet.position.set(
          STAGE_SIZE / 2 + latest.transform.x + sample.rootTranslation[0] * baseScale,
          STAGE_SIZE / 2 +
            latest.transform.y +
            sample.rootTranslation[1] * baseScale -
            bodyVoiceLevel * 7,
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
              sample.sourceTimeMs,
              blink.level,
              runtime.blinkCycle,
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
    >
      <div className="puppet-stage" ref={hostRef} />
      <span className="sr-only" id={captionDescriptionId}>
        {props.caption.trim().length === 0 ? "" : `Scene caption: ${props.caption}`}
      </span>
      {props.showRendererBadge === false ? null : (
        <p className="renderer-badge" aria-live="polite">
          <span aria-hidden="true">◆</span> {rendererName} · source pixels only
          {props.showSkeletonDebug ? " · skeleton debug overlay" : ""}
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
