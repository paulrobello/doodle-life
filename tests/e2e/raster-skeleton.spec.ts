import { Buffer } from "node:buffer";

import { expect, type Locator, type Page, test } from "@playwright/test";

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

test("places a big-head upload's hanging arms from its raster skeleton", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop-chrome",
    "The rendered raster-skeleton acceptance runs once in desktop Chrome.",
  );
  await page.goto("/?deterministic=1&time=0");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "big-head-hanging-arms.png",
    mimeType: "image/png",
    buffer: await browserGeneratedRasterSkeletonPng(page),
  });

  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expect(confirmation.getByRole("button", { name: "Joints" })).toHaveAttribute(
    "aria-current",
    "step",
  );

  await expectJointNear(confirmation, "left shoulder", 90, 150, 10);
  await expectJointNear(confirmation, "left elbow", 55, 163, 5);
  await expectJointNear(confirmation, "left hand", 55, 215, 8);
  await expectJointNear(confirmation, "right shoulder", 90, 150, 10);
  await expectJointNear(confirmation, "right elbow", 125, 164, 5);
  await expectJointNear(confirmation, "right hand", 125, 215, 8);
  await expectJointNear(confirmation, "head", 90, 50, 10);

  await page.evaluate(() => document.fonts.ready);
  await confirmation.screenshot({ path: testInfo.outputPath("raster-skeleton-joints.png") });

  await confirmation.getByRole("button", { name: "Bring my character to life" }).click();
  const stage = page.locator(".puppet-stage-frame");
  await expect(stage).toHaveAttribute("data-rig-provenance", "automatic-analysis");
  await page.getByRole("button", { name: "Show skeleton overlay" }).click();
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "visible");
  await expect(page.getByText("Automatic result accepted with no corrections.")).toBeVisible();
  await stage.screenshot({ path: testInfo.outputPath("raster-skeleton-reveal.png") });
});

async function expectJointNear(
  confirmation: Locator,
  label: string,
  expectedX: number,
  expectedY: number,
  tolerance: number,
): Promise<void> {
  const target = confirmation.getByRole("button", { name: `Move ${label} joint` });
  await expect(target.locator("..")).toHaveAttribute("data-joint-source", "found");
  const x = Number(await target.getAttribute("cx"));
  const y = Number(await target.getAttribute("cy"));
  if (Math.abs(x - expectedX) > tolerance || Math.abs(y - expectedY) > tolerance) {
    throw new Error(
      `${label} was (${x}, ${y}), expected (${expectedX}, ${expectedY}) ±${tolerance}`,
    );
  }
}

async function browserGeneratedRasterSkeletonPng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 180;
    canvas.height = 260;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the raster-skeleton fixture.");
    }
    context.fillStyle = "#2d1e3c";
    context.strokeStyle = "#2d1e3c";
    context.lineWidth = 10;
    context.lineCap = "round";
    context.beginPath();
    context.arc(90, 50, 45, 0, Math.PI * 2);
    context.fill();
    context.fillRect(75, 92, 31, 99);
    context.beginPath();
    context.moveTo(75, 150);
    context.lineTo(55, 150);
    context.lineTo(55, 215);
    context.moveTo(105, 150);
    context.lineTo(125, 150);
    context.lineTo(125, 215);
    context.moveTo(83, 188);
    context.lineTo(66, 255);
    context.moveTo(97, 188);
    context.lineTo(114, 255);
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
