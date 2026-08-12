import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SCENE_SETTINGS, type SceneSettings, StudioControls } from "./StudioControls";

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

function mountControls(overrides: Partial<React.ComponentProps<typeof StudioControls>> = {}): {
  readonly onMotionChange: ReturnType<typeof vi.fn>;
  readonly onPlayingChange: ReturnType<typeof vi.fn>;
  readonly onSceneChange: ReturnType<typeof vi.fn>;
  readonly onBackdropFile: ReturnType<typeof vi.fn>;
} {
  const onMotionChange = vi.fn();
  const onPlayingChange = vi.fn();
  const onSceneChange = vi.fn();
  const onBackdropFile = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <StudioControls
        motions={MOTIONS}
        selectedMotion="idle"
        playing={true}
        scene={DEFAULT_SCENE_SETTINGS}
        onMotionChange={onMotionChange}
        onPlayingChange={onPlayingChange}
        onSceneChange={onSceneChange}
        onBackdropFile={onBackdropFile}
        {...overrides}
      />,
    );
  });
  return { onMotionChange, onPlayingChange, onSceneChange, onBackdropFile };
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
    const markup = renderToStaticMarkup(
      <StudioControls
        motions={MOTIONS}
        selectedMotion="wave"
        playing={false}
        scene={DEFAULT_SCENE_SETTINGS}
        onMotionChange={vi.fn()}
        onPlayingChange={vi.fn()}
        onSceneChange={vi.fn()}
        onBackdropFile={vi.fn()}
      />,
    );

    expect(markup).toContain("Motions (3)");
    expect(markup.match(/data-motion-id=/gu)).toHaveLength(3);
    expect(markup).toContain("Idle");
    expect(markup).toContain("Wave");
    expect(markup).toContain("Happy dance");
    expect(markup).toContain("Play animation");
    expect(markup).toContain('accept="image/png,image/jpeg,image/webp"');
    expect(markup).toContain("Backdrop horizontal position");
    expect(markup).toContain("Character rotation");
    expect(markup).toContain("Caption");
    expect(markup).toContain("Scene shape");
  });

  it("delivers motion, playback, scene, and local backdrop callbacks", () => {
    const callbacks = mountControls();

    act(() => requiredElement<HTMLButtonElement>('[data-motion-id="wave"]').click());
    act(() => requiredElement<HTMLButtonElement>('[data-playback-control="true"]').click());
    act(() => requiredElement<HTMLButtonElement>('[data-background-color="#bde7f7"]').click());
    act(() => requiredElement<HTMLButtonElement>('[data-scene-shape="star"]').click());

    const file = new File(["local backdrop"], "backdrop.png", { type: "image/png" });
    const input = requiredElement<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    act(() => input.dispatchEvent(new Event("change", { bubbles: true })));

    expect(callbacks.onMotionChange).toHaveBeenCalledWith("wave");
    expect(callbacks.onPlayingChange).toHaveBeenCalledWith(false);
    expect(callbacks.onSceneChange).toHaveBeenNthCalledWith(1, {
      ...DEFAULT_SCENE_SETTINGS,
      backgroundColor: "#bde7f7",
    });
    expect(callbacks.onSceneChange).toHaveBeenNthCalledWith(2, {
      ...DEFAULT_SCENE_SETTINGS,
      shape: "star",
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
    const { onSceneChange } = mountControls({ scene });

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
    });
  });
});
