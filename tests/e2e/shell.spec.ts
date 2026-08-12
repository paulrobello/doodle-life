import { expect, test } from "@playwright/test";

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
