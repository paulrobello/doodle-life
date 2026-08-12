import { expect, type Page, test } from "@playwright/test";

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
