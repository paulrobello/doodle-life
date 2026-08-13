import { Buffer } from "node:buffer";
import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";

interface FeatureGeometry {
  readonly count: number;
  readonly centerX: number;
  readonly centerY: number;
}

interface FaceGeometry {
  readonly head: FeatureGeometry & {
    readonly minimumX: number;
    readonly maximumX: number;
    readonly minimumY: number;
    readonly maximumY: number;
  };
  readonly leftEye: FeatureGeometry;
  readonly rightEye: FeatureGeometry;
  readonly mouth: FeatureGeometry;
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

function requireDesktop(testInfo: TestInfo): void {
  test.skip(
    testInfo.project.name !== "desktop-chrome",
    "Face binding visual acceptance runs once in desktop Chrome.",
  );
}

async function faceBindingDoodle(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 270;
    canvas.height = 356;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("Face binding acceptance requires a 2D fixture canvas.");
    }
    context.fillStyle = "#fffaf0";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#2d1e3c";
    context.lineWidth = 7;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.ellipse(112, 94, 25, 31, 0, 0, Math.PI * 2);
    context.moveTo(112, 125);
    context.lineTo(112, 139);
    context.moveTo(102, 139);
    context.lineTo(99, 218);
    context.quadraticCurveTo(108, 238, 116, 242);
    context.quadraticCurveTo(126, 235, 131, 218);
    context.lineTo(130, 141);
    context.moveTo(102, 139);
    context.lineTo(50, 184);
    context.moveTo(130, 141);
    context.lineTo(205, 202);
    context.moveTo(109, 238);
    context.lineTo(98, 289);
    context.lineTo(76, 286);
    context.moveTo(124, 238);
    context.lineTo(142, 301);
    context.lineTo(171, 296);
    context.stroke();

    context.strokeStyle = "#f7b536";
    context.lineWidth = 8;
    context.beginPath();
    context.moveTo(88, 74);
    context.lineTo(98, 51);
    context.lineTo(105, 72);
    context.lineTo(113, 48);
    context.lineTo(119, 73);
    context.lineTo(132, 57);
    context.lineTo(135, 82);
    context.stroke();
    context.fillStyle = "#2b8ac6";
    context.beginPath();
    context.arc(104, 92, 4, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#419664";
    context.beginPath();
    context.arc(120, 93, 4, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#f06455";
    context.lineWidth = 6;
    context.beginPath();
    context.arc(112, 101, 11, 0.25, Math.PI - 0.25);
    context.stroke();

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => {
        if (value === null) reject(new Error("Face fixture PNG encoding failed."));
        else resolve(value);
      }, "image/png");
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

async function completeConfirmation(page: Page): Promise<void> {
  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await confirmation.getByRole("button", { name: "Bring my character to life" }).click();
  await expect(confirmation).toHaveCount(0);
}

async function openFaceBindingDoodle(page: Page, timeMs = 700): Promise<void> {
  await page.goto(`/?deterministic=1&time=${timeMs}`);
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "affine-face-binding.png",
    mimeType: "image/png",
    buffer: await faceBindingDoodle(page),
  });
  await completeConfirmation(page);
  await expect(page.locator(".puppet-canvas")).toBeVisible();
}

async function readFaceGeometry(page: Page): Promise<FaceGeometry> {
  return page.locator(".puppet-canvas").evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("Face binding acceptance requires the rendered canvas.");
    }
    const snapshot = document.createElement("canvas");
    snapshot.width = element.width;
    snapshot.height = element.height;
    const context = snapshot.getContext("2d");
    if (context === null) {
      throw new Error("Face binding acceptance requires readable canvas pixels.");
    }
    context.drawImage(element, 0, 0);
    const data = context.getImageData(0, 0, element.width, element.height).data;
    const matches = {
      head: [] as number[],
      leftEye: [] as number[],
      rightEye: [] as number[],
      mouth: [] as number[],
    };
    for (let dataIndex = 0; dataIndex < data.length; dataIndex += 4) {
      const red = data[dataIndex] ?? 0;
      const green = data[dataIndex + 1] ?? 0;
      const blue = data[dataIndex + 2] ?? 0;
      const pixelIndex = dataIndex / 4;
      if (red > 180 && green > 135 && blue < 135 && red > green + 20) {
        matches.head.push(pixelIndex);
      }
      if (blue > 120 && blue > red + 35 && blue > green + 15) {
        matches.leftEye.push(pixelIndex);
      }
      if (green > 110 && green > red + 35 && green > blue + 5) {
        matches.rightEye.push(pixelIndex);
      }
      if (red > 150 && red > green + 55 && Math.abs(green - blue) < 75) {
        matches.mouth.push(pixelIndex);
      }
    }
    const geometry = (indices: readonly number[]) => {
      if (indices.length === 0) {
        return {
          count: 0,
          centerX: 0,
          centerY: 0,
          minimumX: 0,
          maximumX: 0,
          minimumY: 0,
          maximumY: 0,
        };
      }
      const xs = indices.map((index) => index % element.width);
      const ys = indices.map((index) => Math.floor(index / element.width));
      return {
        count: indices.length,
        centerX: xs.reduce((sum, value) => sum + value, 0) / indices.length,
        centerY: ys.reduce((sum, value) => sum + value, 0) / indices.length,
        minimumX: Math.min(...xs),
        maximumX: Math.max(...xs),
        minimumY: Math.min(...ys),
        maximumY: Math.max(...ys),
      };
    };
    return {
      head: geometry(matches.head),
      leftEye: geometry(matches.leftEye),
      rightEye: geometry(matches.rightEye),
      mouth: geometry(matches.mouth),
    };
  });
}

async function readPresentedFaceGeometry(page: Page): Promise<FaceGeometry> {
  await expect.poll(async () => (await readFaceGeometry(page)).head.count).toBeGreaterThan(100);
  return readFaceGeometry(page);
}

function expectFaceInsideHead(geometry: FaceGeometry): void {
  expect(geometry.head.count).toBeGreaterThan(100);
  for (const feature of [geometry.leftEye, geometry.rightEye, geometry.mouth]) {
    expect(feature.count).toBeGreaterThan(4);
    expect(feature.centerX).toBeGreaterThanOrEqual(geometry.head.minimumX - 12);
    expect(feature.centerX).toBeLessThanOrEqual(geometry.head.maximumX + 12);
    expect(feature.centerY).toBeGreaterThanOrEqual(geometry.head.minimumY - 12);
    expect(feature.centerY).toBeLessThanOrEqual(geometry.head.maximumY + 12);
  }
  expect(geometry.leftEye.centerX).toBeLessThan(geometry.rightEye.centerX);
  expect(geometry.mouth.centerY).toBeGreaterThan(
    Math.min(geometry.leftEye.centerY, geometry.rightEye.centerY),
  );
}

async function paintLeftEyeCorrection(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Face" }).click();
  const editor = page.getByRole("region", { name: "Fix character" });
  await editor.getByRole("button", { name: "Left eye", exact: true }).click();
  const canvas = editor.getByRole("img", { name: "Automatic face map and brush for left eye" });
  await canvas.scrollIntoViewIfNeeded();
  const bounds = await canvas.boundingBox();
  if (bounds === null) {
    throw new Error("Face correction canvas must have measurable bounds.");
  }
  await page.mouse.move(bounds.x + bounds.width * 0.37, bounds.y + bounds.height * 0.26);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.4, bounds.y + bounds.height * 0.26);
  await page.mouse.up();
  await expect(editor.locator(".dl-correction-summary strong")).toHaveText("1");
  await page.getByRole("button", { name: "Close fixes" }).click();
  await expect(editor).toHaveCount(0);
}

async function installRhythmicMicrophone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const destination = context.createMediaStreamDestination();
        oscillator.frequency.value = 440;
        gain.gain.value = 0.45;
        oscillator.connect(gain);
        gain.connect(destination);
        oscillator.start();
        return destination.stream;
      },
    });
  });
}

async function storeCanvasBaseline(page: Page): Promise<void> {
  await page.locator(".puppet-canvas").evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("Face locality acceptance requires the rendered canvas.");
    }
    const snapshot = document.createElement("canvas");
    snapshot.width = element.width;
    snapshot.height = element.height;
    const context = snapshot.getContext("2d");
    if (context === null) throw new Error("Face locality acceptance requires readable pixels.");
    context.drawImage(element, 0, 0);
    const pixels = context.getImageData(0, 0, element.width, element.height).data;
    (
      globalThis as typeof globalThis & { __faceBindingBaseline?: Uint8ClampedArray }
    ).__faceBindingBaseline = new Uint8ClampedArray(pixels);
  });
}

async function readLocalPixelDelta(
  page: Page,
  feature: "eyes" | "mouth",
): Promise<{
  readonly changedPixels: number;
  readonly changedOutsideFeature: number;
  readonly changedBounds: readonly [number, number, number, number];
  readonly featureBounds: readonly [number, number, number, number];
}> {
  return page.locator(".puppet-canvas").evaluate((element, target) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("Face locality acceptance requires the rendered canvas.");
    }
    const baseline = (
      globalThis as typeof globalThis & {
        __faceBindingBaseline?: Uint8ClampedArray;
      }
    ).__faceBindingBaseline;
    if (baseline === undefined) throw new Error("Face locality baseline is missing.");
    const snapshot = document.createElement("canvas");
    snapshot.width = element.width;
    snapshot.height = element.height;
    const context = snapshot.getContext("2d");
    if (context === null) throw new Error("Face locality acceptance requires readable pixels.");
    context.drawImage(element, 0, 0);
    const current = context.getImageData(0, 0, element.width, element.height).data;
    const featurePixels: number[] = [];
    for (let dataIndex = 0; dataIndex < current.length; dataIndex += 4) {
      const colors = [baseline, current].map((pixels) => ({
        red: pixels[dataIndex] ?? 0,
        green: pixels[dataIndex + 1] ?? 0,
        blue: pixels[dataIndex + 2] ?? 0,
      }));
      if (
        colors.some(
          ({ red, green, blue }) =>
            (target === "eyes" &&
              ((blue > 120 && blue > red + 35 && blue > green + 15) ||
                (green > 110 && green > red + 35 && green > blue + 5))) ||
            (target === "mouth" && red > 150 && red > green + 55 && Math.abs(green - blue) < 75),
        )
      ) {
        featurePixels.push(dataIndex / 4);
      }
    }
    if (featurePixels.length === 0) {
      throw new Error(`Face locality acceptance found no ${target} pixels.`);
    }
    const allowed = new Uint8Array(element.width * element.height);
    for (const featurePixel of featurePixels) {
      const featureX = featurePixel % element.width;
      const featureY = Math.floor(featurePixel / element.width);
      for (let offsetY = -8; offsetY <= 8; offsetY += 1) {
        for (let offsetX = -8; offsetX <= 8; offsetX += 1) {
          const x = featureX + offsetX;
          const y = featureY + offsetY;
          if (x >= 0 && x < element.width && y >= 0 && y < element.height) {
            allowed[y * element.width + x] = 1;
          }
        }
      }
    }
    let changedPixels = 0;
    let changedOutsideFeature = 0;
    let minimumChangedX = element.width;
    let maximumChangedX = 0;
    let minimumChangedY = element.height;
    let maximumChangedY = 0;
    for (let dataIndex = 0; dataIndex < current.length; dataIndex += 4) {
      const changed = [0, 1, 2, 3].some(
        (channel) =>
          Math.abs((current[dataIndex + channel] ?? 0) - (baseline[dataIndex + channel] ?? 0)) > 6,
      );
      if (!changed) {
        continue;
      }
      changedPixels += 1;
      const pixelIndex = dataIndex / 4;
      const x = pixelIndex % element.width;
      const y = Math.floor(pixelIndex / element.width);
      minimumChangedX = Math.min(minimumChangedX, x);
      maximumChangedX = Math.max(maximumChangedX, x);
      minimumChangedY = Math.min(minimumChangedY, y);
      maximumChangedY = Math.max(maximumChangedY, y);
      if (allowed[pixelIndex] === 0) {
        changedOutsideFeature += 1;
      }
    }
    const featureXs = featurePixels.map((index) => index % element.width);
    const featureYs = featurePixels.map((index) => Math.floor(index / element.width));
    return {
      changedPixels,
      changedOutsideFeature,
      changedBounds: [minimumChangedX, maximumChangedX, minimumChangedY, maximumChangedY],
      featureBounds: [
        Math.min(...featureXs),
        Math.max(...featureXs),
        Math.min(...featureYs),
        Math.max(...featureYs),
      ],
    };
  }, feature);
}

test("keeps corrected face pixels aligned through Bow, Surprise, and save/reload", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await openFaceBindingDoodle(page);
  await paintLeftEyeCorrection(page);

  await page.getByRole("button", { name: "Bow" }).click();
  const bow = await readPresentedFaceGeometry(page);
  expectFaceInsideHead(bow);
  await page
    .locator(".puppet-stage-frame")
    .screenshot({ path: testInfo.outputPath("affine-bow.png") });

  await page.getByRole("button", { name: "Surprise" }).click();
  const surprise = await readPresentedFaceGeometry(page);
  expectFaceInsideHead(surprise);
  await page
    .locator(".puppet-stage-frame")
    .screenshot({ path: testInfo.outputPath("affine-surprise.png") });

  await page.getByRole("button", { name: "Bow" }).click();
  await page.getByRole("button", { name: "Save in this browser" }).click();
  await expect(page.getByText(/Saved .* in this browser/u)).toBeVisible();
  await page.goto("/?deterministic=1&time=700");
  await page.getByRole("listitem").getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("button", { name: "Bow" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await readFaceGeometry(page)).head.count).toBeGreaterThan(100);
  expectFaceInsideHead(await readFaceGeometry(page));
  await page
    .locator(".puppet-stage-frame")
    .screenshot({ path: testInfo.outputPath("affine-bow-reloaded.png") });
});

test("composes Blink and Talk after the affine parent with zero unrelated pixel changes", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await installRhythmicMicrophone(page);
  await openFaceBindingDoodle(page, 0);
  await page.evaluate(() => {
    globalThis.history.replaceState({}, "", "/diagnostics?deterministic=1&time=0");
  });
  await page.getByRole("button", { name: "Pause animation" }).click();
  const diagnosticJson = page.getByTestId("diagnostic-json");
  const readRenderer = async () => {
    const diagnostics = JSON.parse((await diagnosticJson.textContent()) ?? "null") as {
      renderer: {
        blinkStartsMs: readonly number[];
        blinkLevel: number;
        currentTimeMs: number;
      } | null;
    };
    if (diagnostics.renderer === null) throw new Error("Renderer diagnostics are unavailable.");
    return diagnostics.renderer;
  };
  await expect.poll(async () => (await readRenderer()).blinkStartsMs.length).toBeGreaterThan(0);
  const peakBlinkTimeMs = ((await readRenderer()).blinkStartsMs[0] ?? 0) + 80;
  const setTime = async (timeMs: number, motionTimeMs: number, blinkLevel: number) => {
    await page.evaluate((nextTime) => {
      globalThis.history.replaceState({}, "", `/diagnostics?deterministic=1&time=${nextTime}`);
    }, timeMs);
    await page.getByRole("button", { name: "Play animation" }).click();
    await page.getByRole("button", { name: "Pause animation" }).click();
    await expect
      .poll(async () => {
        const renderer = await readRenderer();
        return { currentTimeMs: renderer.currentTimeMs, blinkLevel: renderer.blinkLevel };
      })
      .toEqual({ currentTimeMs: motionTimeMs, blinkLevel });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
  };
  const matchingMotionTimeMs = peakBlinkTimeMs % 1_600;
  await setTime(matchingMotionTimeMs, matchingMotionTimeMs, 0);
  await storeCanvasBaseline(page);
  await page
    .locator(".puppet-stage-frame")
    .screenshot({ path: testInfo.outputPath("affine-open.png") });
  await setTime(peakBlinkTimeMs, matchingMotionTimeMs, 1);
  const blinkDelta = await readLocalPixelDelta(page, "eyes");
  expect(blinkDelta.changedPixels).toBeGreaterThan(0);
  await page
    .locator(".puppet-stage-frame")
    .screenshot({ path: testInfo.outputPath("affine-blink.png") });
  expect(blinkDelta.changedOutsideFeature, JSON.stringify(blinkDelta)).toBe(0);

  await setTime(0, 0, 0);
  await page.getByRole("button", { name: "Open voice step" }).click();
  await page.getByRole("button", { name: "Record voice" }).click();
  await expect(page.getByRole("button", { name: "Stop recording" })).toBeVisible();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByText("Voice take ready")).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await storeCanvasBaseline(page);
  await page.getByRole("button", { name: "Play voice", exact: true }).click();
  await expect
    .poll(async () => (await readLocalPixelDelta(page, "mouth")).changedPixels)
    .toBeGreaterThan(0);
  const talkDelta = await readLocalPixelDelta(page, "mouth");
  expect(talkDelta.changedOutsideFeature, JSON.stringify(talkDelta)).toBe(0);
  await page
    .locator(".puppet-stage-frame")
    .screenshot({ path: testInfo.outputPath("affine-talk.png") });
  await writeFile(
    testInfo.outputPath("face-binding-evidence.json"),
    `${JSON.stringify({ blinkDelta, talkDelta }, null, 2)}\n`,
  );
});
