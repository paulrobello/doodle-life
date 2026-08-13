import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";

const SOURCE_WIDTH = 640;
const SOURCE_HEIGHT = 800;

test.setTimeout(120_000);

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

test("keeps spiky hair out of drawn joints and maps the coral mouth", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });

  await page.goto("/?deterministic=1&time=0");
  await page.getByRole("button", { name: /draw it here/i }).click();
  const canvas = page.getByRole("img", { name: "Transparent drawing canvas" });

  await selectBrush(page, "#272038", 12);
  await drawPolyline(canvas, ellipsePoints(320, 190, 78, 105, 36));
  await drawPolyline(canvas, [
    [280, 334],
    [258, 470],
    [270, 590],
  ]);
  await drawPolyline(canvas, [
    [280, 334],
    [370, 334],
  ]);
  await drawPolyline(canvas, [
    [370, 334],
    [386, 470],
    [370, 590],
  ]);
  await drawPolyline(canvas, [
    [270, 590],
    [370, 590],
  ]);
  await drawPolyline(canvas, [
    [294, 590],
    [286, 680],
    [258, 756],
    [205, 750],
  ]);
  await drawPolyline(canvas, [
    [348, 590],
    [356, 680],
    [372, 756],
    [440, 754],
  ]);
  await drawPolyline(canvas, [
    [280, 334],
    [180, 350],
    [104, 300],
    [82, 250],
  ]);
  await drawPolyline(canvas, [
    [370, 334],
    [468, 372],
    [554, 430],
  ]);
  await drawPolyline(canvas, [
    [90, 268],
    [62, 225],
  ]);
  await drawPolyline(canvas, [
    [90, 268],
    [54, 276],
  ]);
  await drawPolyline(canvas, [
    [540, 421],
    [578, 405],
  ]);
  await drawPolyline(canvas, [
    [540, 421],
    [582, 462],
  ]);

  await selectBrush(page, "#ef6a52", 12);
  await drawPolyline(canvas, [
    [292, 245],
    [350, 245],
  ]);
  await selectBrush(page, "#5eb6a2", 18);
  await drawPolyline(canvas, [[292, 172]]);
  await selectBrush(page, "#2d7fb8", 24);
  await drawPolyline(canvas, [[344, 172]]);
  await selectBrush(page, "#f4b942", 12);
  await drawPolyline(canvas, [
    [240, 130],
    [205, 76],
    [260, 118],
    [255, 48],
    [305, 112],
    [330, 68],
    [350, 118],
    [382, 72],
    [390, 132],
  ]);

  await page.getByRole("button", { name: "Animate my drawing" }).click();
  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();

  await expectJointNear(confirmation, "left shoulder", 280, 334, 18);
  await expectJointNear(confirmation, "left elbow", 181, 347, 22);
  await expectJointNear(confirmation, "left hand", 82, 250, 18);
  await expectJointNear(confirmation, "right shoulder", 370, 334, 18);
  await expectJointNear(confirmation, "right hand", 554, 430, 18);
  await confirmation.screenshot({ path: testInfo.outputPath("drawn-joints-with-spiky-hair.png") });

  await confirmation.getByRole("button", { name: "Bring my character to life" }).click();
  await expect(page.getByRole("heading", { name: "Meet My Doodle" })).toBeVisible();
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Face" }).click();
  const faceEditor = page.getByRole("region", { name: "Fix character" });
  await expect(faceEditor.locator(".dl-face-map-summary")).toContainText("3 of 3 found");
  const mouthButton = faceEditor.getByRole("button", { name: "Mouth", exact: true });
  await expect(mouthButton).toHaveAttribute("data-face-source", "automatic");
  await mouthButton.click();

  const faceCanvas = faceEditor.getByRole("img", {
    name: "Automatic face map and brush for mouth",
  });
  const samples = await faceCanvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("The Face map must be rendered on a canvas.");
    }
    const context = element.getContext("2d");
    if (context === null) {
      throw new Error("The Face map must expose readable pixels.");
    }
    const pixel = (x: number, y: number): readonly number[] =>
      Array.from(context.getImageData(x, y, 1, 1).data).slice(0, 3);
    return {
      mouth: pixel(320, 245),
      head: pixel(242, 190),
      hair: pixel(255, 52),
    };
  });
  expect(samples.mouth).toEqual([161, 73, 187]);
  expect(samples.head).toEqual([39, 32, 56]);
  expect(samples.hair).toEqual([244, 185, 66]);
  await faceEditor.screenshot({ path: testInfo.outputPath("drawn-coral-mouth-map.png") });
  expect(consoleErrors).toEqual([]);
});

test("keeps a near-closed head and hair out of the arm pair", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });

  await page.goto("/?deterministic=1&time=0");
  await page.getByRole("button", { name: /draw it here/i }).click();
  const canvas = page.getByRole("img", { name: "Transparent drawing canvas" });

  await selectBrush(page, "#272038", 12);
  await drawPolyline(canvas, [...ellipsePoints(320, 190, 78, 105, 36).slice(0, -1), [397, 184]]);
  await selectBrush(page, "#f4b942", 12);
  await drawPolyline(canvas, [
    [240, 130],
    [205, 76],
    [260, 118],
    [255, 48],
    [305, 112],
    [330, 68],
    [350, 118],
    [382, 72],
    [390, 132],
  ]);
  await selectBrush(page, "#5eb6a2", 18);
  await drawPolyline(canvas, [[292, 172]]);
  await selectBrush(page, "#2d7fb8", 24);
  await drawPolyline(canvas, [[344, 172]]);
  await selectBrush(page, "#ef6a52", 12);
  await drawPolyline(canvas, [
    [292, 245],
    [350, 245],
  ]);
  await selectBrush(page, "#272038", 14);
  await drawPolyline(canvas, [
    [280, 300],
    [258, 390],
    [270, 480],
  ]);
  await drawPolyline(canvas, [
    [280, 300],
    [370, 300],
  ]);
  await drawPolyline(canvas, [
    [370, 300],
    [386, 390],
    [370, 480],
  ]);
  await drawPolyline(canvas, [
    [270, 480],
    [370, 480],
  ]);
  await drawPolyline(canvas, [
    [294, 480],
    [286, 530],
    [258, 580],
    [205, 578],
  ]);
  await drawPolyline(canvas, [
    [348, 480],
    [356, 530],
    [372, 580],
    [440, 578],
  ]);
  await selectBrush(page, "#272038", 16);
  await drawPolyline(canvas, [
    [280, 300],
    [230, 342],
    [170, 350],
  ]);
  await drawPolyline(canvas, [
    [370, 300],
    [420, 342],
    [480, 350],
  ]);

  await page.getByRole("button", { name: "Animate my drawing" }).click();
  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expectJointNear(confirmation, "left shoulder", 280, 300, 18);
  await expectJointNear(confirmation, "left hand", 170, 350, 18);
  await expectJointNear(confirmation, "right shoulder", 370, 300, 18);
  await expectJointNear(confirmation, "right hand", 480, 350, 18);
  await confirmation.screenshot({ path: testInfo.outputPath("near-closed-head-joints.png") });

  await confirmation.getByRole("button", { name: "Bring my character to life" }).click();
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Face" }).click();
  const faceEditor = page.getByRole("region", { name: "Fix character" });
  await expect(faceEditor.locator(".dl-face-map-summary")).toContainText("3 of 3 found");
  await faceEditor.getByRole("button", { name: "Mouth", exact: true }).click();
  const samples = await faceEditor
    .getByRole("img", { name: "Automatic face map and brush for mouth" })
    .evaluate((element) => {
      if (!(element instanceof HTMLCanvasElement)) {
        throw new Error("The Face map must be rendered on a canvas.");
      }
      const context = element.getContext("2d");
      if (context === null) {
        throw new Error("The Face map must expose readable pixels.");
      }
      const pixel = (x: number, y: number): readonly number[] =>
        Array.from(context.getImageData(x, y, 1, 1).data).slice(0, 3);
      return { mouth: pixel(320, 245), head: pixel(242, 190), hair: pixel(255, 52) };
    });
  expect(samples.mouth).toEqual([161, 73, 187]);
  expect(samples.head).toEqual([39, 32, 56]);
  expect(samples.hair).toEqual([244, 185, 66]);
  await faceEditor.screenshot({ path: testInfo.outputPath("near-closed-head-face-map.png") });
  expect(consoleErrors).toEqual([]);
});

function requireDesktop(testInfo: TestInfo): void {
  test.skip(
    testInfo.project.name !== "desktop-chrome",
    "The in-app pointer and pixel acceptance path runs once on desktop Chrome.",
  );
}

async function selectBrush(page: Page, color: string, size: number): Promise<void> {
  await page.getByRole("button", { name: `Use ${color} ink` }).click();
  await page.locator(".dl-drawing-tools input[type='range']").fill(String(size));
  await expect(page.getByRole("button", { name: `Use ${color} ink` })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
}

async function drawPolyline(
  canvas: Locator,
  points: readonly (readonly [number, number])[],
): Promise<void> {
  const first = points[0];
  if (first === undefined) {
    return;
  }
  await canvas.scrollIntoViewIfNeeded();
  const bounds = await canvas.boundingBox();
  if (bounds === null) {
    throw new Error("The drawing canvas has no visible bounds.");
  }
  const clientPoint = ([x, y]: readonly [number, number]): readonly [number, number] => [
    bounds.x + (x / SOURCE_WIDTH) * bounds.width,
    bounds.y + (y / SOURCE_HEIGHT) * bounds.height,
  ];
  const [startX, startY] = clientPoint(first);
  await canvas.page().mouse.move(startX, startY);
  await canvas.page().mouse.down();
  for (const point of points.slice(1)) {
    const [x, y] = clientPoint(point);
    await canvas.page().mouse.move(x, y, { steps: 3 });
  }
  await canvas.page().mouse.up();
}

async function expectJointNear(
  confirmation: Locator,
  name: string,
  expectedX: number,
  expectedY: number,
  tolerance: number,
): Promise<void> {
  const marker = confirmation.getByRole("button", { name: `Move ${name} joint` });
  const x = Number(await marker.getAttribute("cx"));
  const y = Number(await marker.getAttribute("cy"));
  expect(Math.hypot(x - expectedX, y - expectedY), `${name} was (${x}, ${y})`).toBeLessThanOrEqual(
    tolerance,
  );
}

function ellipsePoints(
  centerX: number,
  centerY: number,
  radiusX: number,
  radiusY: number,
  steps: number,
): readonly (readonly [number, number])[] {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const angle = (index / steps) * Math.PI * 2;
    return [centerX + Math.cos(angle) * radiusX, centerY + Math.sin(angle) * radiusY] as const;
  });
}
