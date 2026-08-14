import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_SCENE_SETTINGS,
  MotionControls,
  type SceneSettings,
  StudioControls,
} from "./StudioControls";

const MOTIONS = [
  { id: "idle", name: "Idle" },
  { id: "wave", name: "Wave" },
  { id: "happy-dance", name: "Happy dance" },
] as const;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root !== null) {
    act(() => root?.unmount());
  }
  container?.remove();
  root = null;
  container = null;
});

function mountControls(scene: SceneSettings = DEFAULT_SCENE_SETTINGS): {
  readonly onMotionChange: ReturnType<typeof vi.fn>;
  readonly onFrameChange: ReturnType<typeof vi.fn>;
  readonly onPlayingChange: ReturnType<typeof vi.fn>;
  readonly onShowSkeletonDebugChange: ReturnType<typeof vi.fn>;
  readonly onShowMeshDebugChange: ReturnType<typeof vi.fn>;
  readonly onSceneChange: ReturnType<typeof vi.fn>;
  readonly onBackdropFile: ReturnType<typeof vi.fn>;
} {
  const onMotionChange = vi.fn();
  const onFrameChange = vi.fn();
  const onPlayingChange = vi.fn();
  const onShowSkeletonDebugChange = vi.fn();
  const onShowMeshDebugChange = vi.fn();
  const onSceneChange = vi.fn();
  const onBackdropFile = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <>
        <MotionControls
          motions={MOTIONS}
          selectedMotion="idle"
          frameIndex={0}
          frameCount={120}
          playing={true}
          showSkeletonDebug={false}
          showMeshDebug={false}
          onMotionChange={onMotionChange}
          onFrameChange={onFrameChange}
          onPlayingChange={onPlayingChange}
          onShowSkeletonDebugChange={onShowSkeletonDebugChange}
          onShowMeshDebugChange={onShowMeshDebugChange}
        />
        <StudioControls
          scene={scene}
          onSceneChange={onSceneChange}
          onBackdropFile={onBackdropFile}
        />
      </>,
    );
  });
  return {
    onMotionChange,
    onFrameChange,
    onPlayingChange,
    onShowSkeletonDebugChange,
    onShowMeshDebugChange,
    onSceneChange,
    onBackdropFile,
  };
}

function requiredElement<T extends Element>(selector: string): T {
  const element = container?.querySelector<T>(selector);
  if (element === null || element === undefined) {
    throw new Error(`Missing test element: ${selector}`);
  }
  return element;
}

describe("StudioControls", () => {
  it("renders the named motion count and every controlled scene input", () => {
    const motionMarkup = renderToStaticMarkup(
      <MotionControls
        motions={MOTIONS}
        selectedMotion="wave"
        frameIndex={24}
        frameCount={96}
        playing={false}
        showSkeletonDebug={false}
        showMeshDebug={false}
        onMotionChange={vi.fn()}
        onFrameChange={vi.fn()}
        onPlayingChange={vi.fn()}
        onShowSkeletonDebugChange={vi.fn()}
        onShowMeshDebugChange={vi.fn()}
      />,
    );
    const sceneMarkup = renderToStaticMarkup(
      <StudioControls
        scene={DEFAULT_SCENE_SETTINGS}
        onSceneChange={vi.fn()}
        onBackdropFile={vi.fn()}
      />,
    );
    const meshDebugMarkup = renderToStaticMarkup(
      <MotionControls
        motions={MOTIONS}
        selectedMotion="wave"
        frameIndex={24}
        frameCount={96}
        playing={false}
        showSkeletonDebug={false}
        showMeshDebug={true}
        onMotionChange={vi.fn()}
        onFrameChange={vi.fn()}
        onPlayingChange={vi.fn()}
        onShowSkeletonDebugChange={vi.fn()}
        onShowMeshDebugChange={vi.fn()}
      />,
    );

    expect(motionMarkup).toContain("Motions (3)");
    expect(motionMarkup.match(/data-motion-id=/gu)).toHaveLength(3);
    expect(motionMarkup).toContain("Idle");
    expect(motionMarkup).toContain("Wave");
    expect(motionMarkup).toContain("Happy dance");
    expect(motionMarkup).toContain("Play animation");
    expect(motionMarkup).toContain("Frame 25 of 96");
    expect(motionMarkup).toContain('aria-valuetext="Frame 25 of 96"');
    expect(motionMarkup).toContain("Show skeleton overlay");
    expect(motionMarkup).toContain("Show mesh overlay");
    expect(motionMarkup).not.toContain("Mesh ownership");
    expect(meshDebugMarkup).toContain("Mesh ownership");
    expect(meshDebugMarkup).toContain("Left arm");
    expect(meshDebugMarkup).toContain("Right leg");
    expect(sceneMarkup).not.toContain("Motions");
    expect(sceneMarkup).toContain('accept="image/png,image/jpeg,image/webp"');
    expect(sceneMarkup).toContain("Backdrop horizontal position");
    expect(sceneMarkup).toContain("Character rotation");
    expect(sceneMarkup).toContain("Mouth expression");
    expect(sceneMarkup).toContain("Neutral");
    expect(sceneMarkup).toContain("Happy");
    expect(sceneMarkup).toContain("Frown");
    expect(sceneMarkup).toContain("Caption");
    expect(sceneMarkup).toContain("Scene shape");
  });

  it("delivers motion, playback, scene, and local backdrop callbacks", () => {
    const callbacks = mountControls();

    act(() => requiredElement<HTMLButtonElement>('[data-motion-id="wave"]').click());
    const scrubber = requiredElement<HTMLInputElement>('[data-animation-scrubber="true"]');
    const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setInputValue === undefined) {
      throw new Error("Missing native input value setter");
    }
    act(() => {
      setInputValue.call(scrubber, "25");
      scrubber.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => requiredElement<HTMLButtonElement>('[data-playback-control="true"]').click());
    act(() => requiredElement<HTMLButtonElement>('[data-skeleton-debug-control="true"]').click());
    act(() => requiredElement<HTMLButtonElement>('[data-mesh-debug-control="true"]').click());
    act(() => requiredElement<HTMLButtonElement>('[data-background-color="#bde7f7"]').click());
    act(() => requiredElement<HTMLButtonElement>('[data-scene-shape="star"]').click());
    act(() => requiredElement<HTMLButtonElement>('[data-mouth-expression="happy"]').click());

    const file = new File(["local backdrop"], "backdrop.png", { type: "image/png" });
    const input = requiredElement<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    act(() => input.dispatchEvent(new Event("change", { bubbles: true })));

    expect(callbacks.onMotionChange).toHaveBeenCalledWith("wave");
    expect(callbacks.onFrameChange).toHaveBeenCalledWith(24);
    expect(callbacks.onPlayingChange).toHaveBeenCalledWith(false);
    expect(callbacks.onShowSkeletonDebugChange).toHaveBeenCalledWith(true);
    expect(callbacks.onShowMeshDebugChange).toHaveBeenCalledWith(true);
    expect(callbacks.onSceneChange).toHaveBeenNthCalledWith(1, {
      ...DEFAULT_SCENE_SETTINGS,
      backgroundColor: "#bde7f7",
    });
    expect(callbacks.onSceneChange).toHaveBeenNthCalledWith(2, {
      ...DEFAULT_SCENE_SETTINGS,
      shape: "star",
    });
    expect(callbacks.onSceneChange).toHaveBeenNthCalledWith(3, {
      ...DEFAULT_SCENE_SETTINGS,
      mouthExpression: "happy",
    });
    expect(callbacks.onBackdropFile).toHaveBeenCalledWith(file);
  });

  it("removes only backdrop identity while retaining the controlled transforms", () => {
    const scene: SceneSettings = {
      ...DEFAULT_SCENE_SETTINGS,
      backdropUrl: "blob:local-only",
      backdropName: "paper.png",
      backdropTransform: { x: 12, y: -8, scale: 1.4 },
    };
    const { onSceneChange } = mountControls(scene);

    const remove = Array.from(container?.querySelectorAll("button") ?? []).find(
      (button) => button.textContent === "Remove backdrop",
    );
    if (remove === undefined) {
      throw new Error("Missing remove backdrop button");
    }
    act(() => remove.click());

    expect(onSceneChange).toHaveBeenCalledWith({
      backgroundColor: scene.backgroundColor,
      backdropTransform: scene.backdropTransform,
      characterTransform: scene.characterTransform,
      caption: scene.caption,
      shape: scene.shape,
      mouthExpression: scene.mouthExpression,
    });
  });

  it("disables mouth expressions when the rig has no mouth region", () => {
    const markup = renderToStaticMarkup(
      <StudioControls
        scene={DEFAULT_SCENE_SETTINGS}
        mouthAvailable={false}
        onSceneChange={vi.fn()}
        onBackdropFile={vi.fn()}
      />,
    );

    expect(markup.match(/data-mouth-expression=/gu)).toHaveLength(3);
    expect(markup.match(/data-mouth-expression="[^"]+"[^>]+disabled=""/gu)).toHaveLength(3);
    expect(markup).toContain("Detect or paint a mouth");
  });
});
