import { Buffer } from "node:buffer";
import { writeFile } from "node:fs/promises";

import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";

interface RendererDiagnostics {
  readonly clip: string;
  readonly currentTimeMs: number;
  readonly sourcePixelContract: string;
  readonly supportMaskRendered: boolean;
}

interface DiagnosticDump {
  readonly renderer: RendererDiagnostics | null;
}

interface RenderedPixelDelta {
  readonly changedPixels: number;
  readonly totalChannelDelta: number;
}

const LOOPING_MOTIONS = [
  { id: "walk", name: "Walk", durationMs: 1200 },
  { id: "run", name: "Run", durationMs: 800 },
  { id: "jump", name: "Jump", durationMs: 1200 },
  { id: "surprise", name: "Surprise", durationMs: 1000 },
  { id: "bow", name: "Bow", durationMs: 1400 },
] as const;
const CONTINUOUS_ROOT_MOTIONS = new Set(["walk", "run"]);

test.beforeEach(async ({ context }) => {
  await context.route(/^https?:\/\//u, async (route) => {
    const hostname = new URL(route.request().url()).hostname;
    if (hostname === "127.0.0.1" || hostname === "localhost") {
      await route.continue();
      return;
    }
    await route.abort("blockedbyclient");
  });
});

function requireDesktop(testInfo: TestInfo): void {
  test.skip(
    testInfo.project.name !== "desktop-chrome",
    "Rendered loop-boundary evidence runs once on desktop Chrome.",
  );
}

async function readRendererDiagnostics(page: Page): Promise<RendererDiagnostics | null> {
  const text = await page.getByTestId("diagnostic-json").textContent();
  return (JSON.parse(text ?? "null") as DiagnosticDump).renderer;
}

async function setDeterministicTime(
  page: Page,
  timeMs: number,
  expectedSourceTimeMs: number,
): Promise<void> {
  await page.evaluate((nextTimeMs) => {
    globalThis.history.replaceState(
      {},
      "",
      `/diagnostics?fixture=1&deterministic=1&time=${nextTimeMs}`,
    );
  }, timeMs);
  await page.getByRole("button", { name: "Pause animation" }).click();
  await page.getByRole("button", { name: "Play animation" }).click();
  await expect
    .poll(async () => (await readRendererDiagnostics(page))?.currentTimeMs)
    .toBe(expectedSourceTimeMs);
}

async function storeRenderedFrame(canvas: Locator, key: string): Promise<void> {
  await canvas.evaluate((element, snapshotKey) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("Motion loop evidence requires the rendered Pixi canvas.");
    }
    const snapshot = document.createElement("canvas");
    snapshot.width = element.width;
    snapshot.height = element.height;
    const context = snapshot.getContext("2d");
    if (context === null) {
      throw new Error("Motion loop evidence requires a 2D canvas snapshot.");
    }
    context.drawImage(element, 0, 0);
    const target = globalThis as typeof globalThis & {
      __doodleMotionLoopFrames?: Record<string, Uint8ClampedArray>;
    };
    target.__doodleMotionLoopFrames ??= {};
    const frames = target.__doodleMotionLoopFrames;
    frames[snapshotKey] = new Uint8ClampedArray(
      context.getImageData(0, 0, element.width, element.height).data,
    );
  }, key);
}

async function renderedPixelDelta(
  canvas: Locator,
  firstKey: string,
  secondKey: string,
): Promise<RenderedPixelDelta> {
  return canvas.evaluate(
    (_, keys) => {
      const frames = (
        globalThis as typeof globalThis & {
          __doodleMotionLoopFrames?: Record<string, Uint8ClampedArray>;
        }
      ).__doodleMotionLoopFrames;
      const first = frames?.[keys.firstKey];
      const second = frames?.[keys.secondKey];
      if (first === undefined || second === undefined || first.length !== second.length) {
        throw new Error("Motion loop pixel snapshots must exist with matching dimensions.");
      }
      let changedPixels = 0;
      let totalChannelDelta = 0;
      for (let index = 0; index < first.length; index += 4) {
        let pixelChanged = false;
        for (let channel = 0; channel < 4; channel += 1) {
          const difference = Math.abs(
            (first[index + channel] ?? 0) - (second[index + channel] ?? 0),
          );
          totalChannelDelta += difference;
          pixelChanged ||= difference > 0;
        }
        changedPixels += pixelChanged ? 1 : 0;
      }
      return { changedPixels, totalChannelDelta };
    },
    { firstKey, secondKey },
  );
}

test("locomotion remains continuous and formerly one-shot motions repeat across boundaries", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await page.goto("/diagnostics?fixture=1&deterministic=1&time=0");
  await expect(page.getByRole("heading", { name: "Meet Fixture Friend" })).toBeVisible();
  const canvas = page.locator(".puppet-canvas");
  await expect(canvas).toBeVisible();

  for (const motion of LOOPING_MOTIONS) {
    await page.getByRole("button", { name: motion.name, exact: true }).click();
    await expect(page.getByRole("button", { name: motion.name, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect.poll(async () => (await readRendererDiagnostics(page))?.clip).toBe(motion.id);
    await expect
      .poll(async () => readRendererDiagnostics(page))
      .toMatchObject({
        sourcePixelContract: "originalTexture × visualMask",
        supportMaskRendered: false,
      });

    const sampleTimes = [
      motion.durationMs - 24,
      motion.durationMs - 8,
      motion.durationMs + 8,
      motion.durationMs + 24,
    ] as const;
    for (const timeMs of sampleTimes) {
      await setDeterministicTime(page, timeMs, timeMs % motion.durationMs);
      await storeRenderedFrame(canvas, `${motion.id}-${timeMs}`);
      if (timeMs === motion.durationMs - 8 || timeMs === motion.durationMs + 8) {
        await canvas.screenshot({
          path: testInfo.outputPath(`${motion.id}-${timeMs}-loop-boundary.png`),
        });
      }
    }

    const beforeDelta = await renderedPixelDelta(
      canvas,
      `${motion.id}-${motion.durationMs - 24}`,
      `${motion.id}-${motion.durationMs - 8}`,
    );
    const wrapDelta = await renderedPixelDelta(
      canvas,
      `${motion.id}-${motion.durationMs - 8}`,
      `${motion.id}-${motion.durationMs + 8}`,
    );
    const afterDelta = await renderedPixelDelta(
      canvas,
      `${motion.id}-${motion.durationMs + 8}`,
      `${motion.id}-${motion.durationMs + 24}`,
    );
    const ordinaryChangedPixelEnvelope = Math.max(
      beforeDelta.changedPixels,
      afterDelta.changedPixels,
    );
    const ordinaryChannelDeltaEnvelope = Math.max(
      beforeDelta.totalChannelDelta,
      afterDelta.totalChannelDelta,
    );

    expect(beforeDelta.changedPixels).toBeGreaterThan(0);
    expect(beforeDelta.totalChannelDelta).toBeGreaterThan(0);
    expect(afterDelta.changedPixels).toBeGreaterThan(0);
    expect(afterDelta.totalChannelDelta).toBeGreaterThan(0);
    if (CONTINUOUS_ROOT_MOTIONS.has(motion.id)) {
      expect(wrapDelta.changedPixels).toBeGreaterThan(0);
      expect(wrapDelta.totalChannelDelta).toBeGreaterThan(0);
      expect(wrapDelta.changedPixels).toBeLessThanOrEqual(ordinaryChangedPixelEnvelope);
      expect(wrapDelta.totalChannelDelta).toBeLessThanOrEqual(ordinaryChannelDeltaEnvelope);
    }
    const evidence = Buffer.from(
      JSON.stringify(
        {
          motion: motion.id,
          sampleTimes,
          beforeDelta,
          wrapDelta,
          afterDelta,
          ordinaryChangedPixelEnvelope,
          ordinaryChannelDeltaEnvelope,
        },
        null,
        2,
      ),
    );
    const evidencePath = testInfo.outputPath(`${motion.id}-loop-pixel-evidence.json`);
    await writeFile(evidencePath, evidence);
    await testInfo.attach(`${motion.id}-loop-pixel-evidence`, {
      path: evidencePath,
      contentType: "application/json",
    });
  }
});
