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
