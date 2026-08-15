import { expect, type Locator, type Page, test } from "@playwright/test";

const DRAWING_WIDTH = 640;
const DRAWING_HEIGHT = 800;

interface ThemeState {
  readonly backgroundColor: string;
  readonly color: string;
  readonly colorScheme: string;
  readonly prefersDark: boolean;
}

async function readThemeState(page: Page): Promise<ThemeState> {
  return page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    return {
      backgroundColor: rootStyle.backgroundColor,
      color: rootStyle.color,
      colorScheme: rootStyle.colorScheme,
      prefersDark: window.matchMedia("(prefers-color-scheme: dark)").matches,
    };
  });
}

async function readDrawingPixel(canvas: Locator, x: number, y: number): Promise<readonly number[]> {
  return canvas.evaluate(
    (element, point) => {
      const context = (element as HTMLCanvasElement).getContext("2d");
      if (context === null) {
        throw new Error("The drawing surface must expose a 2D context.");
      }
      return Array.from(context.getImageData(point.x, point.y, 1, 1).data);
    },
    { x, y },
  );
}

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

test("presents upload and drawing entries", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: /your drawing/i })).toBeVisible();
  await expect(page.getByText("Upload a photo", { exact: true })).toBeVisible();
  await expect(page.getByLabel(/upload a photo/i)).toHaveAttribute(
    "accept",
    "image/png,image/jpeg,image/webp",
  );
  await expect(page.getByRole("button", { name: /draw it here/i })).toBeVisible();
  await expect(page.getByText(/stays in this browser/i)).toBeVisible();
});

test("exposes a valid installable PWA manifest and local icon suite", async ({ page }) => {
  const failedResources: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) {
      failedResources.push(`${response.status()} ${new URL(response.url()).pathname}`);
    }
  });
  page.on("requestfailed", (request) => {
    failedResources.push(`failed ${new URL(request.url()).pathname}`);
  });
  await page.goto("/");

  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/site.webmanifest");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    "href",
    "/apple-touch-icon.png",
  );
  const manifestResponse = await page.request.get("/site.webmanifest");
  expect(manifestResponse.ok()).toBe(true);
  expect(manifestResponse.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = (await manifestResponse.json()) as {
    readonly name: string;
    readonly start_url: string;
    readonly scope: string;
    readonly display: string;
    readonly icons: readonly {
      readonly src: string;
      readonly sizes: string;
      readonly purpose: string;
    }[];
  };
  expect(manifest).toMatchObject({
    name: "Doodle Life",
    start_url: "/",
    scope: "/",
    display: "standalone",
  });
  expect(manifest.icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sizes: "192x192", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", purpose: "maskable" }),
    ]),
  );

  const iconSizes = [
    ["/favicon-16x16.png", 16],
    ["/favicon-32x32.png", 32],
    ["/apple-touch-icon.png", 180],
    ["/favicon-192x192.png", 192],
    ["/favicon-512x512.png", 512],
    ["/icon-maskable-512x512.png", 512],
  ] as const;
  for (const [source, expectedSize] of iconSizes) {
    const dimensions = await page.evaluate(
      async ([iconSource, size]) => {
        const image = new Image();
        image.src = iconSource;
        await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight, size };
      },
      [source, expectedSize] as const,
    );
    expect(dimensions).toEqual({ width: expectedSize, height: expectedSize, size: expectedSize });
  }
  expect((await page.request.get("/favicon.ico")).ok()).toBe(true);

  const browserManifest = await page.context().newCDPSession(page);
  const parsed = await browserManifest.send("Page.getAppManifest");
  expect(parsed.url).toContain("/site.webmanifest");
  expect(parsed.errors).toEqual([]);
  expect(failedResources).toEqual([]);
});

test("follows live system color-scheme changes without touching artwork pixels", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");

  await expect
    .poll(() => readThemeState(page))
    .toEqual({
      backgroundColor: "rgb(247, 239, 220)",
      color: "rgb(23, 50, 77)",
      colorScheme: "light",
      prefersDark: false,
    });

  const navigationCount = await page.evaluate(
    () => performance.getEntriesByType("navigation").length,
  );
  await page.emulateMedia({ colorScheme: "dark" });

  await expect
    .poll(() => readThemeState(page))
    .toEqual({
      backgroundColor: "rgb(15, 25, 35)",
      color: "rgb(237, 245, 246)",
      colorScheme: "dark",
      prefersDark: true,
    });
  expect(await page.evaluate(() => performance.getEntriesByType("navigation").length)).toBe(
    navigationCount,
  );

  await page.getByRole("button", { name: /draw it here/i }).click();
  const canvas = page.getByRole("img", { name: "Transparent drawing canvas" });
  await expect(canvas).toBeVisible();
  expect(
    await canvas.evaluate((element) => {
      const context = (element as HTMLCanvasElement).getContext("2d");
      if (context === null) {
        throw new Error("The drawing surface must expose its transparent RGBA pixels.");
      }
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    }),
  ).toEqual([0, 0, 0, 0]);
});

test("styles reveal actions in both system color schemes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?fixture=1&deterministic=1&time=500");

  const startOver = page.getByRole("button", { name: /start over/i });
  const fixCharacter = page.getByRole("button", { name: "Fix character", exact: true });
  const backgroundColors = page.getByRole("group", { name: "Background color" });
  const backgroundPresetNames = ["Paper", "Sky", "Sunshine", "Mint", "Lavender"] as const;
  await expect(startOver).toHaveCSS("background-color", "rgb(43, 64, 80)");
  await expect(startOver).toHaveCSS("border-top-width", "2px");
  await expect(startOver).toHaveCSS("font-weight", "800");
  await expect(fixCharacter).toHaveCSS("background-color", "rgb(244, 185, 66)");
  await expect(fixCharacter).toHaveCSS("font-weight", "800");
  for (const name of backgroundPresetNames) {
    await expect(
      backgroundColors.getByRole("button", { name: `Use ${name} background`, exact: true }),
    ).toHaveCSS("color", "rgb(23, 50, 77)");
  }

  await startOver.focus();
  await expect(startOver).toHaveCSS("outline-width", "4px");
  await fixCharacter.hover();
  await expect
    .poll(() => fixCharacter.evaluate((element) => getComputedStyle(element).transform))
    .not.toBe("none");

  await page.emulateMedia({ colorScheme: "light" });
  await expect(startOver).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(fixCharacter).toHaveCSS("background-color", "rgb(244, 185, 66)");
  for (const name of backgroundPresetNames) {
    await expect(
      backgroundColors.getByRole("button", { name: `Use ${name} background`, exact: true }),
    ).toHaveCSS("color", "rgb(23, 50, 77)");
  }
});

test("places motion controls directly below the animated canvas", async ({ page }) => {
  await page.goto("/?fixture=1&deterministic=1&time=500");

  const motionControls = page.locator(".stage-column > .puppet-stage-frame + .motion-controls");
  await expect(motionControls).toBeVisible();
  await expect(motionControls.getByRole("group", { name: "Motions (10)" })).toBeVisible();

  const sceneControls = page.locator(".controls-column");
  await expect(sceneControls.locator(".motion-controls")).toHaveCount(0);
  await expect(sceneControls.getByRole("group", { name: "Background color" })).toBeVisible();
  await expect(sceneControls.getByRole("group", { name: "Character placement" })).toBeVisible();
  await expect(sceneControls.getByLabel("Caption", { exact: true })).toBeVisible();
  await expect(sceneControls.getByRole("group", { name: "Scene shape" })).toBeVisible();
});

test("scrubs, reports, and resumes deterministic animation frames", async ({ page }) => {
  await page.goto("/diagnostics?fixture=1");

  const scrubber = page.getByRole("slider", { name: "Animation frame" });
  const frameLabel = page.getByTestId("animation-frame-number");
  const canvas = page.locator(".puppet-stage-frame canvas");
  await page.getByRole("button", { name: "Pause animation" }).click();
  await expect(page.getByRole("button", { name: "Play animation" })).toBeVisible();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(scrubber).toHaveAttribute("max", "48");
  await expect(scrubber).toHaveValue("1");
  await page.getByRole("button", { name: "Wave" }).click();

  await expect(scrubber).toHaveAttribute("min", "1");
  await expect(scrubber).toHaveAttribute("max", "96");
  await expect(scrubber).toHaveValue("1");
  await expect(frameLabel).toHaveText("Frame 1 of 96");

  await scrubber.fill("25");
  await expect(page.getByRole("button", { name: "Play animation" })).toBeVisible();
  await expect(scrubber).toHaveAttribute("aria-valuetext", "Frame 25 of 96");
  await expect(frameLabel).toHaveText("Frame 25 of 96");
  await expect
    .poll(async () => {
      const text = await page.getByTestId("diagnostic-json").textContent();
      return (JSON.parse(text ?? "null") as { renderer?: { currentTimeMs?: number } }).renderer
        ?.currentTimeMs;
    })
    .toBe(400);
  const frame25 = await canvas.evaluate((element: HTMLCanvasElement) =>
    element.toDataURL("image/png"),
  );

  await scrubber.press("ArrowRight");
  await expect(scrubber).toHaveValue("26");
  await expect(frameLabel).toHaveText("Frame 26 of 96");
  await expect
    .poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL("image/png")))
    .not.toBe(frame25);

  await page.getByRole("button", { name: "Play animation" }).click();
  await expect
    .poll(async () => Number(await scrubber.inputValue()), { timeout: 1_500 })
    .toBeGreaterThan(26);

  await page.getByRole("button", { name: "Pause animation" }).click();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(scrubber).toHaveAttribute("max", "48");
  await expect(scrubber).toHaveValue("1");
  await expect(frameLabel).toHaveText("Frame 1 of 48");
});

test("toggles an animated skeleton debug overlay without changing the default render", async ({
  page,
}) => {
  await page.goto("/?fixture=1&deterministic=1&time=500");

  const stage = page.locator(".puppet-stage-frame");
  const canvas = stage.locator("canvas");
  const showOverlay = page.getByRole("button", { name: "Show skeleton overlay" });
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "hidden");
  const sourceOnlyFrame = await canvas.evaluate((element: HTMLCanvasElement) =>
    element.toDataURL("image/png"),
  );

  await showOverlay.click();
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "visible");
  await expect(page.locator(".reveal-studio .renderer-badge")).toHaveCount(0);
  await expect
    .poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL("image/png")))
    .not.toBe(sourceOnlyFrame);

  await page.getByRole("button", { name: "Hide skeleton overlay" }).click();
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "hidden");
  await expect
    .poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL("image/png")))
    .toBe(sourceOnlyFrame);
});

test("keeps the page stationary when a drawing stroke starts", async ({ page }, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: /draw it here/i }).click();

  const canvas = page.getByRole("img", { name: "Transparent drawing canvas" });
  await expect(canvas).toBeVisible();
  await canvas.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const lowestPartiallyVisibleTop = window.innerHeight - 100;
    if (bounds.top > lowestPartiallyVisibleTop) {
      window.scrollBy(0, bounds.top - lowestPartiallyVisibleTop);
    }
  });

  const bounds = await canvas.boundingBox();
  const viewport = page.viewportSize();
  if (bounds === null || viewport === null) {
    throw new Error("The drawing canvas needs visible bounds and a fixed viewport.");
  }

  const x = bounds.x + bounds.width / 2;
  const y = Math.min(bounds.y + bounds.height - 24, viewport.height - 40);
  const initialScrollY = await page.evaluate(() => window.scrollY);

  if (testInfo.project.name === "desktop-chrome") {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.up();
  } else {
    await page.touchscreen.tap(x, y);
  }

  expect(await page.evaluate(() => window.scrollY)).toBe(initialScrollY);
  await expect(page.getByRole("button", { name: "Animate my drawing" })).toBeEnabled();
});

test("draws Line and center-out Circle shapes and keeps bounded Fill in one-step history", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: /draw it here/i }).click();

  const canvas = page.getByRole("img", { name: "Transparent drawing canvas" });
  await expect(canvas).toBeVisible();
  await canvas.scrollIntoViewIfNeeded();

  const dragOnCanvas = async (
    start: { readonly x: number; readonly y: number },
    end: { readonly x: number; readonly y: number },
    previewPoint: { readonly x: number; readonly y: number } = {
      x: (start.x + end.x) / 2,
      y: start.y,
    },
  ): Promise<void> => {
    await canvas.scrollIntoViewIfNeeded();
    const bounds = await canvas.boundingBox();
    if (bounds === null) {
      throw new Error("The drawing canvas needs visible bounds.");
    }
    const clientPoint = (point: { readonly x: number; readonly y: number }) => ({
      x: bounds.x + (point.x / DRAWING_WIDTH) * bounds.width,
      y: bounds.y + (point.y / DRAWING_HEIGHT) * bounds.height,
    });
    const from = clientPoint(start);
    const to = clientPoint(end);
    const initialScrollY = await page.evaluate(() => window.scrollY);
    let finishDrag: () => Promise<void>;
    if (testInfo.project.name === "desktop-chrome") {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 6 });
      finishDrag = async () => page.mouse.up();
    } else {
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: from.x, y: from.y }],
      });
      for (let step = 1; step <= 6; step += 1) {
        await session.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [
            {
              x: from.x + ((to.x - from.x) * step) / 6,
              y: from.y + ((to.y - from.y) * step) / 6,
            },
          ],
        });
      }
      finishDrag = async () => {
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await session.detach();
      };
    }
    await expect
      .poll(() => readDrawingPixel(canvas, Math.round(previewPoint.x), Math.round(previewPoint.y)))
      .not.toEqual([0, 0, 0, 0]);
    await finishDrag();
    expect(await page.evaluate(() => window.scrollY)).toBe(initialScrollY);
  };

  await page.getByRole("button", { name: "Box", exact: true }).click();
  await page.getByRole("button", { name: "Use #ef6a52 ink" }).click();
  await expect(canvas).toHaveAttribute("data-drawing-tool", "box");
  await dragOnCanvas({ x: 80, y: 80 }, { x: 280, y: 280 });
  await expect.poll(() => readDrawingPixel(canvas, 180, 80)).toEqual([239, 106, 82, 255]);
  expect(await readDrawingPixel(canvas, 180, 180)).toEqual([0, 0, 0, 0]);

  await page.getByRole("button", { name: "Line", exact: true }).click();
  await page.getByRole("button", { name: "Use #5eb6a2 ink" }).click();
  await expect(canvas).toHaveAttribute("data-drawing-tool", "line");
  await dragOnCanvas({ x: 80, y: 360 }, { x: 280, y: 460 }, { x: 180, y: 410 });
  await expect.poll(() => readDrawingPixel(canvas, 180, 410)).toEqual([94, 182, 162, 255]);
  expect(await readDrawingPixel(canvas, 180, 360)).toEqual([0, 0, 0, 0]);

  await page.getByRole("button", { name: "Circle", exact: true }).click();
  await page.getByRole("button", { name: "Use #f4b942 ink" }).click();
  await expect(canvas).toHaveAttribute("data-drawing-tool", "circle");
  await dragOnCanvas({ x: 440, y: 180 }, { x: 540, y: 180 }, { x: 540, y: 180 });
  await expect.poll(() => readDrawingPixel(canvas, 440, 80)).toEqual([244, 185, 66, 255]);
  expect(await readDrawingPixel(canvas, 440, 280)).toEqual([244, 185, 66, 255]);
  expect(await readDrawingPixel(canvas, 340, 180)).toEqual([244, 185, 66, 255]);
  expect(await readDrawingPixel(canvas, 540, 180)).toEqual([244, 185, 66, 255]);
  expect(await readDrawingPixel(canvas, 440, 180)).toEqual([0, 0, 0, 0]);

  await page.getByRole("button", { name: "Fill", exact: true }).click();
  await page.getByRole("button", { name: "Use #2d7fb8 ink" }).click();
  await expect(canvas).toHaveAttribute("data-drawing-tool", "fill");
  await canvas.scrollIntoViewIfNeeded();
  const fillBounds = await canvas.boundingBox();
  if (fillBounds === null) {
    throw new Error("The drawing canvas needs visible bounds.");
  }
  const fillX = fillBounds.x + (180 / DRAWING_WIDTH) * fillBounds.width;
  const fillY = fillBounds.y + (180 / DRAWING_HEIGHT) * fillBounds.height;
  const scrollY = await page.evaluate(() => window.scrollY);
  if (testInfo.project.name === "desktop-chrome") {
    await page.mouse.click(fillX, fillY);
  } else {
    await page.touchscreen.tap(fillX, fillY);
  }

  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  await expect.poll(() => readDrawingPixel(canvas, 180, 180)).toEqual([45, 127, 184, 255]);
  expect(await readDrawingPixel(canvas, 40, 40)).toEqual([0, 0, 0, 0]);
  expect(await readDrawingPixel(canvas, 440, 180)).toEqual([0, 0, 0, 0]);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => readDrawingPixel(canvas, 180, 180)).toEqual([0, 0, 0, 0]);
  expect(await readDrawingPixel(canvas, 180, 80)).toEqual([239, 106, 82, 255]);

  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => readDrawingPixel(canvas, 180, 180)).toEqual([45, 127, 184, 255]);
  await expect(page.getByRole("button", { name: "Animate my drawing" })).toBeEnabled();

  if (testInfo.project.name === "desktop-chrome") {
    await page.screenshot({ path: testInfo.outputPath("drawing-tools.png"), fullPage: true });
  }

  await page.getByRole("button", { name: "Animate my drawing" }).click();
  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await expect(confirmation).toBeVisible();
  await expect(confirmation.getByRole("button", { name: "Frame", exact: true })).toHaveAttribute(
    "aria-current",
    "step",
  );
});
