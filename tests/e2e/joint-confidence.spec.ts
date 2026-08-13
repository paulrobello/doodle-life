import { Buffer } from "node:buffer";

import { expect, type Page, type TestInfo, test } from "@playwright/test";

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
    "The rendered joint-confidence acceptance runs once on desktop Chrome.",
  );
}

async function browserGeneratedHangingArmPng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 220;
    canvas.height = 360;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the hanging-arm fixture.");
    }
    context.strokeStyle = "#2d1e3c";
    context.fillStyle = "#2d1e3c";
    context.lineWidth = 7;
    context.lineCap = "round";
    context.beginPath();
    context.arc(110, 50, 28, 0, Math.PI * 2);
    context.stroke();
    context.fillRect(80, 82, 61, 179);
    context.beginPath();
    context.moveTo(52, 125);
    context.lineTo(52, 225);
    context.moveTo(96, 260);
    context.lineTo(90, 340);
    context.moveTo(124, 260);
    context.lineTo(130, 340);
    context.stroke();
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => {
        if (value === null) reject(new Error("PNG encoding failed."));
        else resolve(value);
      }, "image/png");
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

test("flags template fallback joints while keeping confirmation and correction available", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await page.goto("/?deterministic=1");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "hanging-arm-fallback.png",
    mimeType: "image/png",
    buffer: await browserGeneratedHangingArmPng(page),
  });

  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expect(confirmation.getByRole("button", { name: "Joints" })).toHaveAttribute(
    "aria-current",
    "step",
  );

  const summary = confirmation.locator(".dl-joint-map-summary");
  const fallbackItems = confirmation.getByRole("list", { name: "Template fallback joints" });
  const fallbackCount = await fallbackItems.getByRole("listitem").count();
  expect(fallbackCount).toBeGreaterThan(0);
  await expect(summary).toContainText(`${15 - fallbackCount} of 15 found`);
  await expect(summary).toContainText(`${fallbackCount} template fallback`);
  await expect(fallbackItems.getByText("left elbow", { exact: true })).toBeVisible();
  await expect(fallbackItems.getByText("left hand", { exact: true })).toBeVisible();

  const leftElbow = confirmation.getByRole("button", { name: "Move left elbow joint" });
  await expect(leftElbow.locator("..")).toHaveAttribute("data-joint-source", "fallback");
  const continueButton = confirmation.getByRole("button", {
    name: "Bring my character to life",
  });
  await expect(continueButton).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  await confirmation.screenshot({ path: testInfo.outputPath("hanging-arm-joint-fallbacks.png") });

  await leftElbow.press("ArrowRight");
  await expect(fallbackItems.getByRole("listitem").filter({ hasText: "left elbow" })).toContainText(
    "Fallback corrected",
  );
  await confirmation.getByRole("button", { name: "Back to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expect(fallbackItems.getByRole("listitem").filter({ hasText: "left elbow" })).toContainText(
    "Fallback corrected",
  );

  await continueButton.click();
  await expect(confirmation).toHaveCount(0);
  await expect(page.locator(".puppet-stage-frame")).toHaveAttribute(
    "data-rig-provenance",
    "guardian-corrected",
  );
  await expect(page.getByText("Showing your accepted corrections.")).toBeVisible();
});
