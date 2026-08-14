import { Buffer } from "node:buffer";
import { writeFile } from "node:fs/promises";
import {
  type Download,
  expect,
  type Locator,
  type Page,
  type TestInfo,
  test,
} from "@playwright/test";

const FIXTURE_PATH = "/?fixture=1&deterministic=1&time=500";
const DIAGNOSTICS_PATH = "/diagnostics?fixture=1&deterministic=1&time=500";
const MOTION_NAMES = [
  "Idle",
  "Walk",
  "Run",
  "Wave",
  "Jump",
  "Happy dance",
  "Surprise",
  "Bow",
  "Sway",
  "Rest",
] as const;

interface DiagnosticDump {
  readonly workspace: string;
  readonly project: null | {
    readonly sourceHash: string;
    readonly rigFormatVersion: string;
    readonly selectedMotion: string;
    readonly motionCount: number;
    readonly acceptance: string;
  };
  readonly renderer: null | {
    readonly sourceHash: string;
    readonly clip: string;
    readonly renderer: string;
    readonly currentTimeMs: number;
    readonly sourcePixelContract: string;
    readonly supportMaskRendered: boolean;
    readonly blinkConfigured: boolean;
    readonly blinkLevel: number;
    readonly blinkStartsMs: readonly number[];
  };
  readonly privacy: {
    readonly localOnly: boolean;
    readonly network: { readonly requests: number; readonly destinations: readonly string[] };
  };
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
    "The full interaction and screenshot acceptance paths run once on desktop Chrome.",
  );
}

async function completeCharacterConfirmation(page: Page): Promise<void> {
  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await expect(confirmation).toBeVisible();
  await expect(confirmation.getByRole("button", { name: "Frame", exact: true })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await expect(confirmation.getByRole("button", { name: "Outline" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await expect(
    confirmation.getByRole("heading", { name: "Keep the marks that belong" }),
  ).toBeVisible();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expect(confirmation.getByRole("button", { name: "Joints" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await expect(
    confirmation.getByRole("heading", { name: "Put the dots on the bends" }),
  ).toBeVisible();
  await confirmation.getByRole("button", { name: "Bring my character to life" }).click();
  await expect(confirmation).toHaveCount(0);
}

async function installAudibleTestMicrophone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const destination = context.createMediaStreamDestination();
        oscillator.frequency.value = 440;
        gain.gain.value = 0.35;
        oscillator.connect(gain);
        gain.connect(destination);
        oscillator.start();
        return destination.stream;
      },
    });
  });
}

async function installRhythmicTestMicrophone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const destination = context.createMediaStreamDestination();
        oscillator.frequency.value = 440;
        const startedAt = context.currentTime;
        for (let step = 0; step < 12; step += 1) {
          gain.gain.setValueAtTime(step % 2 === 0 ? 0.005 : 0.45, startedAt + step * 0.1);
        }
        oscillator.connect(gain);
        gain.connect(destination);
        oscillator.start();
        return destination.stream;
      },
    });
  });
}

async function openFixture(page: Page): Promise<void> {
  await page.goto(FIXTURE_PATH);
  await expect(page.getByRole("heading", { name: "Meet Fixture Friend" })).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: "Animated character rendered only from the accepted source artwork",
    }),
  ).toBeVisible();
  await expect(page.locator(".reveal-studio .renderer-badge")).toHaveCount(0);
}

async function readRenderedCanvasPng(page: Page): Promise<string> {
  return page.locator(".reveal-studio .puppet-canvas").evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("Debug overlay acceptance requires the rendered canvas.");
    }
    return element.toDataURL("image/png");
  });
}

async function meshPaintGroupCount(page: Page, bodyGroup: string): Promise<number> {
  return page.locator(`.dl-mesh-paint-overlay polygon[data-body-group="${bodyGroup}"]`).count();
}

async function readFeaturePixels(
  page: Page,
  feature: "eyes" | "mouth" | "hair" | "outline",
): Promise<readonly string[]> {
  return page.locator(".puppet-canvas").evaluate((canvas, target) => {
    const snapshot = document.createElement("canvas");
    snapshot.width = canvas.width;
    snapshot.height = canvas.height;
    const context = snapshot.getContext("2d");
    if (context === null) {
      throw new Error("Face acceptance requires a 2D canvas snapshot.");
    }
    context.drawImage(canvas, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const matches: string[] = [];
    for (let pixelIndex = 0; pixelIndex < pixels.length; pixelIndex += 4) {
      const red = pixels[pixelIndex] ?? 0;
      const green = pixels[pixelIndex + 1] ?? 0;
      const blue = pixels[pixelIndex + 2] ?? 0;
      const isTarget =
        (target === "eyes" &&
          ((blue > 120 && blue > red + 40 && blue > green + 20) ||
            (green > 120 && green > red + 50 && green > blue + 20))) ||
        (target === "mouth" && red > 150 && red > green + 60 && Math.abs(green - blue) < 70) ||
        (target === "hair" && red > 170 && green > 120 && red > green + 30 && green > blue + 50) ||
        (target === "outline" && red < 110 && green < 110 && blue < 120);
      if (isTarget) {
        const coordinate = pixelIndex / 4;
        matches.push(`${coordinate % canvas.width},${Math.floor(coordinate / canvas.width)}`);
      }
    }
    return matches;
  }, feature);
}

function pixelsOutsideFeatureBounds(
  pixels: readonly string[],
  featurePixels: readonly string[],
  padding = 4,
): readonly string[] {
  const coordinates = featurePixels.map((coordinate) => coordinate.split(",").map(Number));
  const xs = coordinates.map(([x]) => x ?? 0);
  const ys = coordinates.map(([, y]) => y ?? 0);
  const minimumX = Math.min(...xs) - padding;
  const maximumX = Math.max(...xs) + padding;
  const minimumY = Math.min(...ys) - padding;
  const maximumY = Math.max(...ys) + padding;
  return pixels.filter((coordinate) => {
    const [x = 0, y = 0] = coordinate.split(",").map(Number);
    return x < minimumX || x > maximumX || y < minimumY || y > maximumY;
  });
}

async function captureBlinkPixelBaseline(page: Page): Promise<void> {
  await page.locator(".puppet-canvas").evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("Blink acceptance requires the rendered canvas.");
    }
    const snapshot = document.createElement("canvas");
    snapshot.width = element.width;
    snapshot.height = element.height;
    const snapshotContext = snapshot.getContext("2d");
    if (snapshotContext === null) {
      throw new Error("Blink acceptance requires a 2D canvas snapshot.");
    }
    snapshotContext.drawImage(element, 0, 0);
    const pixels = snapshotContext.getImageData(0, 0, element.width, element.height).data;
    const eyePixels: number[] = [];
    for (let dataIndex = 0; dataIndex < pixels.length; dataIndex += 4) {
      const red = pixels[dataIndex] ?? 0;
      const green = pixels[dataIndex + 1] ?? 0;
      const blue = pixels[dataIndex + 2] ?? 0;
      if (blue > 120 && blue > red + 40 && blue > green + 20) {
        eyePixels.push(dataIndex / 4);
      }
    }
    if (eyePixels.length === 0) {
      throw new Error("Blink acceptance requires detected eye pixels in the open frame.");
    }
    (
      globalThis as typeof globalThis & {
        __doodleBlinkBaseline?: {
          readonly pixels: Uint8ClampedArray;
          readonly eyePixels: readonly number[];
          readonly width: number;
          readonly height: number;
        };
      }
    ).__doodleBlinkBaseline = {
      pixels,
      eyePixels,
      width: element.width,
      height: element.height,
    };
  });
}

async function readBlinkPixelDiff(page: Page): Promise<{
  readonly changedPixels: number;
  readonly changedOutsideEyeMarks: number;
  readonly changedBelowEyes: number;
  readonly openEyeCenterY: number;
  readonly closedEyeCenterY: number;
  readonly openEyeSpan: number;
  readonly closedEyeSpan: number;
}> {
  return page.locator(".puppet-canvas").evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("Blink acceptance requires the rendered canvas.");
    }
    const baseline = (
      globalThis as typeof globalThis & {
        __doodleBlinkBaseline?: {
          readonly pixels: Uint8ClampedArray;
          readonly eyePixels: readonly number[];
          readonly width: number;
          readonly height: number;
        };
      }
    ).__doodleBlinkBaseline;
    if (baseline === undefined) {
      throw new Error("Blink acceptance requires an open-eye baseline.");
    }
    const snapshot = document.createElement("canvas");
    snapshot.width = element.width;
    snapshot.height = element.height;
    const context = snapshot.getContext("2d");
    if (context === null) {
      throw new Error("Blink acceptance requires a 2D canvas snapshot.");
    }
    context.drawImage(element, 0, 0);
    const current = context.getImageData(0, 0, element.width, element.height).data;
    const allowed = new Uint8Array(baseline.width * baseline.height);
    let minimumEyeY = baseline.height;
    let maximumEyeY = 0;
    for (const eyePixel of baseline.eyePixels) {
      const eyeX = eyePixel % baseline.width;
      const eyeY = Math.floor(eyePixel / baseline.width);
      minimumEyeY = Math.min(minimumEyeY, eyeY);
      maximumEyeY = Math.max(maximumEyeY, eyeY);
      for (let offsetY = -2; offsetY <= 2; offsetY += 1) {
        for (let offsetX = -2; offsetX <= 2; offsetX += 1) {
          const x = eyeX + offsetX;
          const y = eyeY + offsetY;
          if (x >= 0 && x < baseline.width && y >= 0 && y < baseline.height) {
            allowed[y * baseline.width + x] = 1;
          }
        }
      }
    }

    let changedPixels = 0;
    let changedOutsideEyeMarks = 0;
    let changedBelowEyes = 0;
    let minimumClosedEyeY = baseline.height;
    let maximumClosedEyeY = 0;
    for (let dataIndex = 0; dataIndex < current.length; dataIndex += 4) {
      const red = current[dataIndex] ?? 0;
      const green = current[dataIndex + 1] ?? 0;
      const blue = current[dataIndex + 2] ?? 0;
      if (blue > 120 && blue > red + 40 && blue > green + 20) {
        const y = Math.floor(dataIndex / 4 / baseline.width);
        minimumClosedEyeY = Math.min(minimumClosedEyeY, y);
        maximumClosedEyeY = Math.max(maximumClosedEyeY, y);
      }
      const changed = [0, 1, 2, 3].some(
        (channel) =>
          Math.abs(
            (current[dataIndex + channel] ?? 0) - (baseline.pixels[dataIndex + channel] ?? 0),
          ) > 6,
      );
      if (!changed) {
        continue;
      }
      const pixelIndex = dataIndex / 4;
      changedPixels += 1;
      if (allowed[pixelIndex] === 0) {
        changedOutsideEyeMarks += 1;
      }
      if (Math.floor(pixelIndex / baseline.width) > maximumEyeY) {
        changedBelowEyes += 1;
      }
    }
    return {
      changedPixels,
      changedOutsideEyeMarks,
      changedBelowEyes,
      openEyeCenterY: (minimumEyeY + maximumEyeY) / 2,
      closedEyeCenterY: (minimumClosedEyeY + maximumClosedEyeY) / 2,
      openEyeSpan: maximumEyeY - minimumEyeY,
      closedEyeSpan: maximumClosedEyeY - minimumClosedEyeY,
    };
  });
}

async function browserGeneratedPng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 96;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the upload fixture.");
    }
    context.strokeStyle = "#272038";
    context.lineWidth = 6;
    context.lineCap = "round";
    context.beginPath();
    context.arc(32, 16, 10, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.moveTo(32, 26);
    context.lineTo(32, 61);
    context.moveTo(10, 42);
    context.lineTo(54, 42);
    context.moveTo(32, 61);
    context.lineTo(18, 88);
    context.moveTo(32, 61);
    context.lineTo(46, 88);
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

async function browserGeneratedJunctionPng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 144;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the thin-stick fixture.");
    }
    context.strokeStyle = "#272038";
    context.lineWidth = 7;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.arc(48, 23, 16, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.moveTo(48, 39);
    context.lineTo(48, 110);
    context.moveTo(48, 52);
    context.lineTo(13, 86);
    context.moveTo(48, 52);
    context.lineTo(83, 86);
    context.moveTo(48, 110);
    context.lineTo(35, 138);
    context.moveTo(48, 110);
    context.lineTo(61, 138);
    context.moveTo(35, 138);
    context.lineTo(23, 138);
    context.moveTo(61, 138);
    context.lineTo(73, 138);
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

async function browserGeneratedOffCenterStickPng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 220;
    canvas.height = 360;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the off-center stick fixture.");
    }
    context.fillStyle = "#fffaf0";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#272038";
    context.lineWidth = 7;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.arc(100, 70, 30, 0, Math.PI * 2);
    context.moveTo(100, 100);
    context.lineTo(102, 150);
    context.lineTo(110, 245);
    context.moveTo(102, 150);
    context.lineTo(60, 185);
    context.lineTo(8, 215);
    context.moveTo(102, 150);
    context.lineTo(155, 165);
    context.lineTo(215, 195);
    context.moveTo(110, 245);
    context.lineTo(85, 320);
    context.lineTo(65, 320);
    context.moveTo(110, 245);
    context.lineTo(140, 320);
    context.lineTo(160, 320);
    context.stroke();
    context.fillStyle = "#2b8ac6";
    context.beginPath();
    context.arc(90, 65, 3, 0, Math.PI * 2);
    context.arc(110, 65, 3, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#f06455";
    context.lineWidth = 6;
    context.beginPath();
    context.moveTo(90, 82);
    context.lineTo(110, 82);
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

async function browserGeneratedAsymmetricHollowPng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 270;
    canvas.height = 356;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the asymmetric hollow fixture.");
    }
    context.fillStyle = "#fffaf0";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#272038";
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
    context.arc(104, 92, 3, 0, Math.PI * 2);
    context.arc(120, 93, 3, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#f06455";
    context.lineWidth = 6;
    context.beginPath();
    context.arc(112, 101, 11, 0.25, Math.PI - 0.25);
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

async function browserGeneratedReportedAsymmetricHollowPng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 270;
    canvas.height = 356;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the reported asymmetric fixture.");
    }
    context.fillStyle = "#fffaf0";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#272038";
    context.lineWidth = 7;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.arc(123, 91, 30, 0, Math.PI * 2);
    context.moveTo(123, 121);
    context.lineTo(120, 135);
    context.moveTo(103, 140);
    context.lineTo(88, 180);
    context.lineTo(82, 223);
    context.lineTo(90, 242);
    context.lineTo(102, 249);
    context.lineTo(113, 247);
    context.lineTo(134, 220);
    context.lineTo(136, 184);
    context.lineTo(139, 145);
    context.moveTo(103, 140);
    context.lineTo(74, 139);
    context.lineTo(39, 138);
    context.moveTo(39, 123);
    context.lineTo(39, 153);
    context.moveTo(139, 145);
    context.lineTo(174, 145);
    context.lineTo(222, 140);
    context.moveTo(222, 122);
    context.lineTo(222, 159);
    context.moveTo(90, 242);
    context.lineTo(78, 273);
    context.lineTo(63, 321);
    context.lineTo(31, 306);
    context.moveTo(113, 247);
    context.lineTo(120, 281);
    context.lineTo(120, 331);
    context.lineTo(158, 331);
    context.stroke();

    context.strokeStyle = "#f7b536";
    context.lineWidth = 8;
    context.beginPath();
    context.moveTo(96, 72);
    context.lineTo(104, 39);
    context.lineTo(114, 64);
    context.lineTo(123, 32);
    context.lineTo(133, 63);
    context.lineTo(146, 42);
    context.lineTo(150, 75);
    context.stroke();

    context.fillStyle = "#2b8ac6";
    context.beginPath();
    context.arc(113, 90, 3, 0, Math.PI * 2);
    context.arc(133, 90, 3, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#f06455";
    context.lineWidth = 6;
    context.beginPath();
    context.moveTo(113, 104);
    context.lineTo(133, 104);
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

async function browserGeneratedFilledFacePng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 220;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the filled face fixture.");
    }
    context.fillStyle = "#fffaf0";
    context.beginPath();
    context.arc(60, 45, 32, 0, Math.PI * 2);
    context.fill();

    context.strokeStyle = "#2d1e3c";
    context.lineWidth = 7;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.arc(60, 45, 32, 0, Math.PI * 2);
    context.moveTo(60, 77);
    context.lineTo(60, 150);
    context.moveTo(60, 100);
    context.lineTo(30, 125);
    context.moveTo(60, 100);
    context.lineTo(90, 125);
    context.moveTo(60, 150);
    context.lineTo(42, 210);
    context.moveTo(60, 150);
    context.lineTo(78, 210);
    context.stroke();

    context.strokeStyle = "#f7b536";
    context.lineWidth = 7;
    context.beginPath();
    context.moveTo(43, 18);
    context.lineTo(49, 7);
    context.lineTo(55, 20);
    context.lineTo(63, 8);
    context.lineTo(70, 21);
    context.lineTo(78, 12);
    context.stroke();

    context.fillStyle = "#2b8ac6";
    context.beginPath();
    context.arc(50, 49, 3, 0, Math.PI * 2);
    context.arc(70, 49, 3, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#f06455";
    context.lineWidth = 6;
    context.beginPath();
    context.moveTo(50, 62);
    context.lineTo(70, 62);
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

async function browserGeneratedFusedFacePng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 220;
    canvas.height = 520;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the fused face fixture.");
    }
    context.fillStyle = "#fffaf0";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#2d1e3c";
    context.lineWidth = 9;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.arc(110, 70, 34, 0, Math.PI * 2);
    context.moveTo(110, 104);
    context.lineTo(110, 160);
    context.lineTo(35, 160);
    context.moveTo(110, 160);
    context.lineTo(185, 160);
    context.moveTo(110, 160);
    context.lineTo(110, 350);
    context.lineTo(72, 510);
    context.moveTo(110, 350);
    context.lineTo(148, 510);
    context.stroke();

    context.strokeStyle = "#f7b536";
    context.beginPath();
    context.moveTo(82, 47);
    context.lineTo(92, 20);
    context.lineTo(102, 46);
    context.lineTo(113, 22);
    context.lineTo(124, 48);
    context.lineTo(136, 27);
    context.stroke();

    context.fillStyle = "#2b8ac6";
    context.beginPath();
    context.arc(100, 68, 3, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#419664";
    context.beginPath();
    context.arc(120, 68, 3, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#f06455";
    context.lineWidth = 9;
    context.beginPath();
    context.moveTo(98, 84);
    context.lineTo(122, 84);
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

async function browserGeneratedNarrowFacePng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 326;
    canvas.height = 427;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the narrow face fixture.");
    }
    context.fillStyle = "#fffaf0";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#272038";
    context.lineWidth = 8;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(139, 83);
    context.lineTo(126, 92);
    context.lineTo(126, 111);
    context.lineTo(140, 131);
    context.lineTo(154, 134);
    context.lineTo(177, 127);
    context.lineTo(190, 119);
    context.lineTo(190, 92);
    context.lineTo(177, 82);
    context.moveTo(153, 134);
    context.lineTo(153, 166);
    context.lineTo(48, 165);
    context.moveTo(48, 151);
    context.lineTo(48, 179);
    context.moveTo(153, 166);
    context.lineTo(289, 163);
    context.moveTo(270, 148);
    context.lineTo(270, 181);
    context.moveTo(140, 166);
    context.lineTo(134, 283);
    context.moveTo(166, 166);
    context.lineTo(175, 281);
    context.lineTo(153, 294);
    context.lineTo(134, 283);
    context.moveTo(143, 289);
    context.lineTo(105, 371);
    context.moveTo(164, 290);
    context.lineTo(192, 371);
    context.stroke();

    context.strokeStyle = "#f4b942";
    context.beginPath();
    context.moveTo(137, 84);
    context.lineTo(143, 56);
    context.lineTo(152, 82);
    context.lineTo(161, 53);
    context.lineTo(171, 83);
    context.lineTo(183, 61);
    context.stroke();

    context.fillStyle = "#2b8ac6";
    context.beginPath();
    context.arc(150, 94, 3, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#419664";
    context.beginPath();
    context.arc(165, 96, 3, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#ef6a52";
    context.lineWidth = 7;
    context.beginPath();
    context.moveTo(145, 120);
    context.lineTo(169, 120);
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

async function browserGeneratedOutstretchedReferencePng(
  page: Page,
  includeHands = false,
): Promise<Buffer> {
  const bytes = await page.evaluate(async (withHands) => {
    const canvas = document.createElement("canvas");
    canvas.width = 220;
    canvas.height = 360;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("A 2D canvas is required to make the outstretched reference fixture.");
    }
    context.fillStyle = "#fffaf0";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#272038";
    context.lineWidth = 7;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.ellipse(110, 74, 30, 34, 0, 0, Math.PI * 2);
    context.moveTo(110, 108);
    context.lineTo(110, 145);
    context.lineTo(90, 165);
    context.lineTo(88, 225);
    context.lineTo(100, 245);
    context.lineTo(120, 245);
    context.lineTo(132, 225);
    context.lineTo(130, 165);
    context.lineTo(110, 145);
    context.moveTo(90, 165);
    context.lineTo(50, 175);
    context.lineTo(12, 172);
    context.moveTo(130, 165);
    context.lineTo(170, 158);
    context.lineTo(208, 158);
    context.moveTo(100, 245);
    context.lineTo(95, 285);
    context.lineTo(93, 328);
    context.lineTo(65, 328);
    context.moveTo(120, 245);
    context.lineTo(125, 285);
    context.lineTo(127, 328);
    context.lineTo(155, 328);
    context.stroke();

    if (withHands) {
      context.beginPath();
      context.moveTo(12, 158);
      context.lineTo(12, 186);
      context.moveTo(208, 132);
      context.lineTo(208, 190);
      context.moveTo(208, 144);
      context.lineTo(217, 150);
      context.stroke();
    }

    context.strokeStyle = "#f7b536";
    context.lineWidth = 8;
    context.beginPath();
    context.moveTo(94, 25);
    context.lineTo(104, 17);
    context.lineTo(114, 27);
    context.lineTo(124, 18);
    context.lineTo(134, 28);
    context.stroke();
    context.fillStyle = "#2b8ac6";
    context.beginPath();
    context.arc(101, 73, 3, 0, Math.PI * 2);
    context.arc(119, 73, 3, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#f06455";
    context.lineWidth = 6;
    context.beginPath();
    context.arc(110, 82, 12, 0.25, Math.PI - 0.25);
    context.stroke();

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => {
        if (value === null) reject(new Error("PNG encoding failed."));
        else resolve(value);
      }, "image/png");
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, includeHands);
  return Buffer.from(bytes);
}

async function openAutomaticStickSkeleton(page: Page, timeMs = 0): Promise<Locator> {
  await page.goto(`/?deterministic=1&time=${timeMs}`);
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-stick.png",
    mimeType: "image/png",
    buffer: await browserGeneratedJunctionPng(page),
  });
  await completeCharacterConfirmation(page);
  const stage = page.locator(".puppet-stage-frame");
  await expect(stage).toHaveAttribute("data-rig-provenance", "automatic-analysis");
  await page.getByRole("button", { name: "Show skeleton overlay" }).click();
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "visible");
  await expect(page.getByText("Automatic result accepted with no corrections.")).toBeVisible();
  return stage;
}

async function openAutomaticOffCenterStickSkeleton(page: Page, timeMs = 0): Promise<Locator> {
  await page.goto(`/?deterministic=1&time=${timeMs}`);
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-off-center-stick.png",
    mimeType: "image/png",
    buffer: await browserGeneratedOffCenterStickPng(page),
  });
  await completeCharacterConfirmation(page);
  const stage = page.locator(".puppet-stage-frame");
  await expect(stage).toHaveAttribute("data-rig-provenance", "automatic-analysis");
  await page.getByRole("button", { name: "Show skeleton overlay" }).click();
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "visible");
  return stage;
}

async function openAutomaticOffCenterStickJoints(page: Page): Promise<Locator> {
  await page.goto("/?deterministic=1");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-off-center-stick.png",
    mimeType: "image/png",
    buffer: await browserGeneratedOffCenterStickPng(page),
  });
  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expect(confirmation.getByRole("button", { name: "Joints" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  return confirmation.locator(".dl-correction-preview");
}

async function openAutomaticAsymmetricHollowSkeleton(page: Page, timeMs = 0): Promise<Locator> {
  await page.goto(`/?deterministic=1&time=${timeMs}`);
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-asymmetric-hollow.png",
    mimeType: "image/png",
    buffer: await browserGeneratedAsymmetricHollowPng(page),
  });
  await completeCharacterConfirmation(page);
  const stage = page.locator(".puppet-stage-frame");
  await expect(stage).toHaveAttribute("data-rig-provenance", "automatic-analysis");
  await page.getByRole("button", { name: "Show skeleton overlay" }).click();
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "visible");
  await expect(page.getByText("Automatic result accepted with no corrections.")).toBeVisible();
  return stage;
}

async function openAutomaticAsymmetricHollowJoints(page: Page): Promise<Locator> {
  await page.goto("/?deterministic=1");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-asymmetric-hollow.png",
    mimeType: "image/png",
    buffer: await browserGeneratedAsymmetricHollowPng(page),
  });
  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expect(confirmation.getByRole("button", { name: "Joints" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await expect(confirmation.locator(".dl-correction-summary strong")).toHaveText("0");
  return confirmation.locator(".dl-correction-preview");
}

async function openAutomaticReportedAsymmetricHollowJoints(page: Page): Promise<Locator> {
  await page.goto("/?deterministic=1");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-reported-asymmetric-hollow.png",
    mimeType: "image/png",
    buffer: await browserGeneratedReportedAsymmetricHollowPng(page),
  });
  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expect(confirmation.getByRole("button", { name: "Joints" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await expect(confirmation.locator(".dl-correction-summary strong")).toHaveText("0");
  return confirmation.locator(".dl-correction-preview");
}

async function openAutomaticOutstretchedReferenceJoints(page: Page): Promise<Locator> {
  await page.goto("/?deterministic=1");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-outstretched-reference.png",
    mimeType: "image/png",
    buffer: await browserGeneratedOutstretchedReferencePng(page),
  });
  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expect(confirmation.getByRole("button", { name: "Joints" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  return confirmation.locator(".dl-correction-preview");
}

async function openAutomaticCrossHandWave(page: Page, timeMs: number): Promise<Locator> {
  await page.goto(`/?deterministic=1&time=${timeMs}`);
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-cross-hand-reference.png",
    mimeType: "image/png",
    buffer: await browserGeneratedOutstretchedReferencePng(page, true),
  });
  await completeCharacterConfirmation(page);
  const stage = page.locator(".puppet-stage-frame");
  await expect(stage).toHaveAttribute("data-rig-provenance", "automatic-analysis");
  await expect(page.getByRole("button", { name: "Wave" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Show skeleton overlay" }).click();
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "visible");
  return stage;
}

async function openCorrectedWave(page: Page): Promise<Locator> {
  await page.goto("/?deterministic=1&time=400");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "corrected-doodle.png",
    mimeType: "image/png",
    buffer: await browserGeneratedPng(page),
  });
  await completeCharacterConfirmation(page);

  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Skeleton" }).click();
  const shoulder = page.getByRole("button", { name: "Move right shoulder joint" });
  await shoulder.press("Shift+ArrowLeft");
  await shoulder.press("Shift+ArrowDown");

  const stage = page.locator(".puppet-stage-frame");
  await expect(stage).toHaveAttribute("data-rig-provenance", "guardian-corrected");

  await page.getByRole("button", { name: "Close fixes", exact: true }).click();
  await page.getByRole("button", { name: "Show skeleton overlay" }).click();
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "visible");
  return stage;
}

async function downloadedBytes(download: Download): Promise<Buffer> {
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function exportProject(page: Page): Promise<Download> {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export project" }).click();
  return download;
}

test("reveals the deterministic source-only fixture before optional corrections", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await openFixture(page);

  await expect(page.getByText("Automatic result accepted with no corrections.")).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Character corrections" })).toHaveCount(0);

  const motionGroup = page.getByRole("group", { name: "Motions (10)" });
  await expect(motionGroup).toBeVisible();
  await expect(motionGroup.locator("button[data-motion-id]")).toHaveText(MOTION_NAMES);
  await expect(motionGroup.locator("button[data-motion-id]")).toHaveCount(10);

  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  const correctionTabs = page.getByRole("tablist", { name: "Character corrections" });
  await expect(correctionTabs).toBeVisible();

  const tabExpectations = [
    ["Cutout", "Keep the marks that belong"],
    ["Skeleton", "Put the dots on the bends"],
    ["Mesh paint", "Tell each patch what it belongs to"],
    ["Layering", "Which arm passes in front?"],
    ["Face", "Paint over what is already there"],
  ] as const;
  for (const [tabName, panelHeading] of tabExpectations) {
    const tab = correctionTabs.getByRole("tab", { name: tabName });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: panelHeading })).toBeVisible();
  }
});

test("keeps mesh and skeleton debug overlays independent and transient", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await openFixture(page);

  const stage = page.locator(".puppet-stage-frame");
  const meshToggle = page.getByRole("button", { name: "Show mesh overlay" });
  const skeletonToggle = page.getByRole("button", { name: "Show skeleton overlay" });
  await expect(stage).toHaveAttribute("data-mesh-overlay", "hidden");
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "hidden");
  const baselinePixels = await readRenderedCanvasPng(page);
  const baselineExport = await exportProject(page);

  await meshToggle.click();
  await expect(stage).toHaveAttribute("data-mesh-overlay", "visible");
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "hidden");
  await expect(page.getByLabel("Mesh ownership colors")).toContainText("Head");
  await expect(page.getByLabel("Mesh ownership colors")).toContainText("Right arm");
  await expect(page.getByLabel("Mesh ownership colors")).toContainText("Right leg");
  await expect.poll(() => readRenderedCanvasPng(page)).not.toBe(baselinePixels);
  const meshOnlyPixels = await readRenderedCanvasPng(page);

  await skeletonToggle.click();
  await expect(stage).toHaveAttribute("data-mesh-overlay", "visible");
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "visible");
  await expect.poll(() => readRenderedCanvasPng(page)).not.toBe(meshOnlyPixels);
  await stage.screenshot({ path: testInfo.outputPath("mesh-and-skeleton-debug.png") });

  const overlayExport = await exportProject(page);
  const baselineExportBytes = await downloadedBytes(baselineExport);
  const overlayExportBytes = await downloadedBytes(overlayExport);
  expect(overlayExportBytes).toEqual(baselineExportBytes);
  expect(overlayExportBytes.toString("utf8")).not.toContain("showMeshDebug");
  expect(overlayExportBytes.toString("utf8")).not.toContain("meshOverlay");

  await page.getByRole("button", { name: "Save in this browser" }).click();
  await expect(page.getByText("Saved “Fixture Friend” in this browser.")).toBeVisible();

  await page.getByRole("button", { name: "Hide mesh overlay" }).click();
  await expect(stage).toHaveAttribute("data-mesh-overlay", "hidden");
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "visible");
  await page.getByRole("button", { name: "Hide skeleton overlay" }).click();
  await expect(stage).toHaveAttribute("data-skeleton-overlay", "hidden");
  await expect.poll(() => readRenderedCanvasPng(page)).toBe(baselinePixels);

  await page.goto("/?deterministic=1&time=500");
  const savedProject = page.getByRole("listitem").filter({ hasText: "Fixture Friend" });
  await savedProject.getByRole("button", { name: "Open" }).click();
  const reopenedStage = page.locator(".puppet-stage-frame");
  await expect(reopenedStage).toHaveAttribute("data-mesh-overlay", "hidden");
  await expect(reopenedStage).toHaveAttribute("data-skeleton-overlay", "hidden");
});

test("paints mesh ownership once per gesture and persists it through save and import", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await page.goto("/?deterministic=1&time=500");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "mesh-paint-doodle.png",
    mimeType: "image/png",
    buffer: await browserGeneratedJunctionPng(page),
  });
  await completeCharacterConfirmation(page);
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Mesh paint" }).click();

  const editor = page.getByRole("region", { name: "Fix character" });
  const sourceCanvas = editor.getByRole("img", { name: "Original artwork correction preview" });
  const sourcePixels = await sourceCanvas.evaluate((canvas) =>
    canvas instanceof HTMLCanvasElement ? canvas.toDataURL("image/png") : "",
  );
  const overlay = editor.getByRole("img", { name: "Painted mesh ownership map" });
  await expect(overlay.locator("polygon")).not.toHaveCount(0);
  for (const label of ["Head", "Torso", "Left arm", "Right arm", "Left leg", "Right leg"]) {
    await expect(editor.getByRole("button", { name: label, exact: true })).toBeVisible();
  }

  const rightArmCount = await meshPaintGroupCount(page, "right-arm");
  await editor.getByRole("button", { name: "Right arm", exact: true }).click();
  const torsoTriangle = overlay.locator('polygon[data-body-group="torso"]').first();
  const triangleCenter = await torsoTriangle.evaluate((polygon) => {
    const points = Array.from(polygon.points);
    const matrix = polygon.getScreenCTM();
    if (points.length !== 3 || matrix === null) {
      return null;
    }
    return new DOMPoint(
      points.reduce((sum, point) => sum + point.x, 0) / 3,
      points.reduce((sum, point) => sum + point.y, 0) / 3,
    ).matrixTransform(matrix);
  });
  const overlayBounds = await overlay.boundingBox();
  if (triangleCenter === null || overlayBounds === null) {
    throw new Error("Mesh paint acceptance requires a measurable torso triangle.");
  }
  await overlay.click({
    force: true,
    position: {
      x: triangleCenter.x - overlayBounds.x,
      y: triangleCenter.y - overlayBounds.y,
    },
  });

  await expect(editor.locator(".dl-correction-summary strong")).toHaveText("1");
  await expect.poll(() => meshPaintGroupCount(page, "right-arm")).toBeGreaterThan(rightArmCount);
  expect(
    await sourceCanvas.evaluate((canvas) =>
      canvas instanceof HTMLCanvasElement ? canvas.toDataURL("image/png") : "",
    ),
  ).toBe(sourcePixels);

  const paintedRightArmCount = await meshPaintGroupCount(page, "right-arm");
  const exported = await exportProject(page);
  const exportedBytes = await downloadedBytes(exported);
  const bundle = JSON.parse(exportedBytes.toString("utf8")) as {
    readonly project: {
      readonly scene: {
        readonly corrections: {
          readonly meshPaintStrokes: readonly { readonly bodyGroup: string }[];
        };
      };
    };
  };
  expect(bundle.project.scene.corrections.meshPaintStrokes).toMatchObject([
    { bodyGroup: "right-arm" },
  ]);
  const exportedPath = await exported.path();
  if (exportedPath === null) {
    throw new Error("Mesh paint acceptance requires a readable local project export.");
  }

  await page.getByRole("button", { name: "Save in this browser" }).click();
  await expect(page.getByText("Saved “My Doodle” in this browser.")).toBeVisible();
  await page.goto("/?deterministic=1&time=500");
  const savedProject = page.getByRole("listitem").filter({ hasText: "My Doodle" });
  await savedProject.getByRole("button", { name: "Open" }).click();
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Mesh paint" }).click();
  await expect.poll(() => meshPaintGroupCount(page, "right-arm")).toBe(paintedRightArmCount);

  await page.goto("/");
  await page.locator('input[accept*=".doodle.json"]').setInputFiles(exportedPath);
  await expect(page.getByText("Imported “My Doodle” locally. Nothing was uploaded.")).toBeVisible();
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Mesh paint" }).click();
  await expect.poll(() => meshPaintGroupCount(page, "right-arm")).toBe(paintedRightArmCount);
});

test("scrolls the Fix character editor into view on every device", async ({ page }, testInfo) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Fix character", exact: true }).click();

  const editor = page.getByRole("region", { name: "Fix character" });
  const anchor = page.locator("#fix-character-area");
  await expect(editor).toBeVisible();
  await expect(page.getByRole("button", { name: "Close fixes", exact: true })).toHaveAttribute(
    "aria-controls",
    "fix-character-area",
  );
  await expect
    .poll(async () => {
      const bounds = await anchor.boundingBox();
      const viewport = page.viewportSize();
      return (
        bounds !== null && viewport !== null && bounds.y >= 0 && bounds.y < viewport.height / 3
      );
    })
    .toBe(true);
  const bounds = await anchor.boundingBox();
  const viewport = page.viewportSize();
  if (bounds === null || viewport === null) {
    throw new Error("The Fix character area must have measurable responsive bounds.");
  }
  expect(bounds.y).toBeLessThan(viewport.height / 3);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await page.screenshot({ path: testInfo.outputPath("fix-character-scrolled.png") });
});

test("colors face corrections on desktop, tablet, and phone", async ({ page }, testInfo) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Face" }).click();

  const faceEditor = page.getByRole("region", { name: "Fix character" });
  const picker = faceEditor.locator(".dl-face-region-picker");
  await picker.scrollIntoViewIfNeeded();
  const pickerBounds = await picker.boundingBox();
  const viewport = page.viewportSize();
  if (pickerBounds === null || viewport === null) {
    throw new Error("The responsive face controls must have measurable bounds.");
  }
  expect(pickerBounds.x).toBeGreaterThanOrEqual(0);
  expect(pickerBounds.x + pickerBounds.width).toBeLessThanOrEqual(viewport.width + 1);

  const leftEyeButton = faceEditor.getByRole("button", { name: "Left eye", exact: true });
  const rightEyeButton = faceEditor.getByRole("button", { name: "Right eye", exact: true });
  const mouthButton = faceEditor.getByRole("button", { name: "Mouth", exact: true });
  await expect(leftEyeButton.locator(".dl-face-color")).toHaveCSS(
    "background-color",
    "rgb(79, 156, 219)",
  );
  await expect(rightEyeButton.locator(".dl-face-color")).toHaveCSS(
    "background-color",
    "rgb(87, 173, 119)",
  );
  await expect(mouthButton.locator(".dl-face-color")).toHaveCSS(
    "background-color",
    "rgb(124, 58, 237)",
  );

  const paintFeature = async (
    canvas: Locator,
    start: readonly [number, number],
    end: readonly [number, number],
  ): Promise<void> => {
    await canvas.scrollIntoViewIfNeeded();
    const bounds = await canvas.boundingBox();
    if (bounds === null) {
      throw new Error("The face painting canvas must have visible bounds.");
    }
    await page.mouse.move(bounds.x + bounds.width * start[0], bounds.y + bounds.height * start[1]);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * end[0], bounds.y + bounds.height * end[1]);
    await page.mouse.up();
  };

  await leftEyeButton.press("Enter");
  const faceCanvas = faceEditor.getByRole("img", {
    name: "Automatic face map and brush for left eye",
  });
  const pixelsBeforeBrush = await faceCanvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("The Face map must be rendered on a canvas.");
    }
    const context = element.getContext("2d");
    if (context === null) {
      throw new Error("The Face map must expose readable pixels.");
    }
    return Array.from(context.getImageData(0, 0, element.width, element.height).data);
  });
  await paintFeature(faceCanvas, [0.41, 0.15], [0.45, 0.15]);
  const changedBrushHeight = await faceCanvas.evaluate((element, baseline) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("The Face map must be rendered on a canvas.");
    }
    const context = element.getContext("2d");
    if (context === null) {
      throw new Error("The Face map must expose readable pixels.");
    }
    const current = context.getImageData(0, 0, element.width, element.height).data;
    let minimumY = element.height;
    let maximumY = -1;
    for (let pixelIndex = 0; pixelIndex < current.length; pixelIndex += 4) {
      if (
        current[pixelIndex] !== baseline[pixelIndex] ||
        current[pixelIndex + 1] !== baseline[pixelIndex + 1] ||
        current[pixelIndex + 2] !== baseline[pixelIndex + 2] ||
        current[pixelIndex + 3] !== baseline[pixelIndex + 3]
      ) {
        const y = Math.floor(pixelIndex / 4 / element.width);
        minimumY = Math.min(minimumY, y);
        maximumY = Math.max(maximumY, y);
      }
    }
    return maximumY < minimumY ? 0 : maximumY - minimumY + 1;
  }, pixelsBeforeBrush);
  expect(changedBrushHeight).toBeGreaterThanOrEqual(22);
  expect(changedBrushHeight).toBeLessThanOrEqual(26);
  await expect(faceEditor.getByRole("button", { name: "Clear selected" })).toBeEnabled();

  await rightEyeButton.press("Enter");
  await paintFeature(
    faceEditor.getByRole("img", { name: "Automatic face map and brush for right eye" }),
    [0.55, 0.15],
    [0.59, 0.15],
  );
  await mouthButton.press("Enter");
  await paintFeature(
    faceEditor.getByRole("img", { name: "Automatic face map and brush for mouth" }),
    [0.42, 0.22],
    [0.58, 0.22],
  );
  await expect(faceEditor.locator(".dl-correction-summary strong")).toHaveText("3");
  await expect(mouthButton).toHaveAttribute("data-face-source", "edited");
  await faceEditor.getByRole("button", { name: "Clear selected" }).press("Enter");
  await expect(faceEditor.locator(".dl-correction-summary strong")).toHaveText("2");
  await faceEditor.screenshot({ path: testInfo.outputPath("responsive-face-brush.png") });
});

test("reports deterministic renderer and browser-local diagnostics", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  await page.goto(DIAGNOSTICS_PATH);
  const diagnosticJson = page.getByTestId("diagnostic-json");

  await expect
    .poll(async () => {
      const text = await diagnosticJson.textContent();
      if (text === null) return null;
      return (JSON.parse(text) as DiagnosticDump).renderer?.currentTimeMs ?? null;
    })
    .toBe(500);

  const diagnostics = JSON.parse((await diagnosticJson.textContent()) ?? "null") as DiagnosticDump;
  expect(diagnostics.workspace).toBe("reveal");
  expect(diagnostics.project).toMatchObject({
    rigFormatVersion: "1.0.0",
    selectedMotion: "wave",
    motionCount: 10,
    acceptance: "no-correction",
  });
  expect(diagnostics.project?.sourceHash).toMatch(/^sha256:[0-9a-f]{64}$/u);
  expect(diagnostics.renderer).toMatchObject({
    sourceHash: diagnostics.project?.sourceHash,
    clip: "wave",
    currentTimeMs: 500,
    sourcePixelContract: "originalTexture × visualMask",
    supportMaskRendered: false,
  });
  expect(diagnostics.renderer?.renderer).toMatch(/^PixiJS 8 \/ webgl$/iu);
  expect(diagnostics.privacy).toMatchObject({
    localOnly: true,
    network: { requests: 0, destinations: [] },
  });
});

test("blinks configured eyes at deterministic playback times and holds the paused pose", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await page.goto("/?deterministic=1&time=0");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "blink-doodle.png",
    mimeType: "image/png",
    buffer: await browserGeneratedAsymmetricHollowPng(page),
  });
  await completeCharacterConfirmation(page);
  await page.evaluate(() => {
    globalThis.history.replaceState({}, "", "/diagnostics?deterministic=1&time=0");
  });
  await page.getByRole("button", { name: "Pause animation" }).click();
  await expect(page.getByRole("button", { name: "Play animation" })).toBeVisible();

  const diagnosticJson = page.getByTestId("diagnostic-json");
  const readRenderer = async (): Promise<NonNullable<DiagnosticDump["renderer"]>> => {
    const diagnostics = JSON.parse(
      (await diagnosticJson.textContent()) ?? "null",
    ) as DiagnosticDump;
    if (diagnostics.renderer === null) {
      throw new Error("Blink acceptance requires live renderer diagnostics.");
    }
    return diagnostics.renderer;
  };
  await expect.poll(async () => (await readRenderer()).blinkConfigured).toBe(true);
  const firstBlinkStartMs = (await readRenderer()).blinkStartsMs[0];
  if (firstBlinkStartMs === undefined) {
    throw new Error("The configured face must expose a seeded blink schedule.");
  }

  const setDeterministicTime = async (timeMs: number, expectedLevel: number): Promise<void> => {
    await page.evaluate((nextTimeMs) => {
      globalThis.history.replaceState({}, "", `/diagnostics?deterministic=1&time=${nextTimeMs}`);
    }, timeMs);
    await page.getByRole("button", { name: "Play animation" }).click();
    await page.getByRole("button", { name: "Pause animation" }).click();
    await expect.poll(async () => (await readRenderer()).blinkLevel).toBe(expectedLevel);
  };

  const peakBlinkTimeMs = firstBlinkStartMs + 80;
  const matchingOpenMotionTimeMs = peakBlinkTimeMs % 1600;
  await setDeterministicTime(matchingOpenMotionTimeMs, 0);
  const stage = page.locator(".puppet-stage-frame");
  const openEyes = await readFeaturePixels(page, "eyes");
  const openMouth = await readFeaturePixels(page, "mouth");
  const openHair = await readFeaturePixels(page, "hair");
  const openOutline = await readFeaturePixels(page, "outline");
  const openFrame = await stage.screenshot({
    path: testInfo.outputPath("configured-face-open.png"),
  });
  await captureBlinkPixelBaseline(page);
  await setDeterministicTime(peakBlinkTimeMs, 1);
  const closedEyes = await readFeaturePixels(page, "eyes");
  const closedMouth = await readFeaturePixels(page, "mouth");
  const closedHair = await readFeaturePixels(page, "hair");
  const closedOutline = await readFeaturePixels(page, "outline");
  const blinkFrame = await stage.screenshot({
    path: testInfo.outputPath("configured-face-blink.png"),
  });
  const pixelDiff = await readBlinkPixelDiff(page);

  expect(blinkFrame).not.toEqual(openFrame);
  expect(pixelDiff.changedPixels).toBeGreaterThan(0);
  expect(pixelDiff.changedOutsideEyeMarks).toBe(0);
  expect(pixelDiff.changedBelowEyes).toBe(0);
  expect(pixelDiff.closedEyeSpan).toBeLessThan(pixelDiff.openEyeSpan);
  expect(Math.abs(pixelDiff.closedEyeCenterY - pixelDiff.openEyeCenterY)).toBeLessThanOrEqual(1);
  expect(closedEyes).not.toEqual(openEyes);
  expect(closedMouth).toEqual(openMouth);
  expect(closedHair).toEqual(openHair);
  expect(closedOutline).toEqual(openOutline);
  await expect.poll(async () => (await readRenderer()).state).toBe("paused");
});

test("turns actual pointer drawing into an automatic reveal", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  await page.goto("/");
  await page.getByRole("button", { name: /draw it here/i }).click();
  const canvas = page.getByRole("img", { name: "Transparent drawing canvas" });
  await canvas.scrollIntoViewIfNeeded();
  const bounds = await canvas.boundingBox();
  if (bounds === null) {
    throw new Error("The drawing canvas has no visible bounds.");
  }

  const strokes = [
    [
      [0.5, 0.18],
      [0.5, 0.68],
    ],
    [
      [0.25, 0.38],
      [0.75, 0.38],
    ],
    [
      [0.5, 0.68],
      [0.32, 0.92],
    ],
    [
      [0.5, 0.68],
      [0.68, 0.92],
    ],
  ] as const;
  for (const stroke of strokes) {
    const [start, end] = stroke;
    await page.mouse.move(bounds.x + start[0] * bounds.width, bounds.y + start[1] * bounds.height);
    await page.mouse.down();
    await page.mouse.move(bounds.x + end[0] * bounds.width, bounds.y + end[1] * bounds.height, {
      steps: 8,
    });
    await page.mouse.up();
  }

  const animate = page.getByRole("button", { name: "Animate my drawing" });
  await expect(animate).toBeEnabled();
  await animate.click();
  await completeCharacterConfirmation(page);
  await expect(page.getByRole("heading", { name: "Meet My Doodle" })).toBeVisible();
  await expect(page.getByText("Automatic result accepted with no corrections.")).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: "Animated character rendered only from the accepted source artwork",
    }),
  ).toBeVisible();
});

test("decodes an actual PNG upload into the automatic reveal", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  await page.goto("/");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "uploaded-doodle.png",
    mimeType: "image/png",
    buffer: await browserGeneratedPng(page),
  });
  await completeCharacterConfirmation(page);

  await expect(page.getByRole("heading", { name: "Meet My Doodle" })).toBeVisible();
  await expect(page.getByText("Automatic result accepted with no corrections.")).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: "Animated character rendered only from the accepted source artwork",
    }),
  ).toBeVisible();
});

test("requires Frame, Outline, and Joints confirmation before the first reveal", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "confirmation-doodle.png",
    mimeType: "image/png",
    buffer: await browserGeneratedPng(page),
  });

  const confirmation = page.getByRole("region", { name: "Confirm your character" });
  await expect(confirmation).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: "Animated character rendered only from the accepted source artwork",
    }),
  ).toHaveCount(0);
  await expect(confirmation.getByRole("img", { name: "Detected character frame" })).toBeVisible();

  await confirmation.getByRole("button", { name: "Continue to outline" }).click();
  await expect(
    confirmation.getByRole("img", { name: "Keep visual mask brush preview" }),
  ).toBeVisible();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();

  const shoulder = confirmation.getByRole("button", { name: "Move right shoulder joint" });
  await shoulder.press("Shift+ArrowLeft");
  await confirmation.getByRole("button", { name: "Back to outline" }).click();
  await confirmation.getByRole("button", { name: "Continue to joints" }).click();
  await expect(shoulder).toBeVisible();

  await confirmation.getByRole("button", { name: "Bring my character to life" }).click();
  const stage = page.locator(".puppet-stage-frame");
  await expect(stage).toHaveAttribute("data-rig-provenance", "guardian-corrected");
  await expect(page.getByRole("heading", { name: "Meet My Doodle" })).toBeVisible();
  await expect(
    page.getByText("Showing your accepted corrections.", { exact: false }),
  ).toBeVisible();
});

test("applies corrected shoulder anchors to the animated overlay", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  await openCorrectedWave(page);
});

test("places automatic stick joints on the animated overlay", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  await openAutomaticStickSkeleton(page, 400);
});

test("anchors an off-center thin torso to the drawn arm branch", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  const preview = await openAutomaticOffCenterStickJoints(page);
  const position = async (name: string): Promise<readonly [number, number]> =>
    preview.getByRole("button", { name: `Move ${name} joint` }).evaluate((element) => {
      const circle = element as SVGCircleElement;
      return [Number(circle.getAttribute("cx")), Number(circle.getAttribute("cy"))] as const;
    });
  const torso = await position("torso");
  const leftShoulder = await position("left shoulder");
  const rightShoulder = await position("right shoulder");

  expect(Math.hypot(torso[0] - 102, torso[1] - 150)).toBeLessThanOrEqual(8);
  expect(rightShoulder[0] - leftShoulder[0]).toBeLessThan(20);
  expect(Math.abs((leftShoulder[0] + rightShoulder[0]) / 2 - torso[0])).toBeLessThan(5);
});

test("defaults the Face brush to 12 px", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  await openFixture(page);
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Face" }).click();

  await expect(page.getByRole("slider", { name: "Face brush size" })).toHaveValue("12");
  await expect(page.locator(".dl-face-size output")).toHaveText("12px");
});

test("shows automatic eye and mouth classifications in Face edit", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  await page.goto("/?deterministic=1&time=0");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-face-map.png",
    mimeType: "image/png",
    buffer: await browserGeneratedAsymmetricHollowPng(page),
  });
  await completeCharacterConfirmation(page);
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Face" }).click();

  const faceEditor = page.getByRole("region", { name: "Fix character" });
  await expect(faceEditor.locator(".dl-face-map-summary")).toContainText("3 of 3 found");
  for (const label of ["Left eye", "Right eye", "Mouth"] as const) {
    const region = faceEditor.getByRole("button", { name: label, exact: true });
    await expect(region).toHaveAttribute("data-face-source", "automatic");
    const pixelCount = Number(await region.getAttribute("data-face-pixel-count"));
    expect(pixelCount, `${label} must expose its classified source pixels`).toBeGreaterThan(0);
  }
  await expect(
    faceEditor.getByRole("img", { name: "Automatic face map and brush for left eye" }),
  ).toBeVisible();
  await faceEditor.screenshot({ path: testInfo.outputPath("automatic-face-map.png") });
});

test("keeps filled-face automatic classifications off the head outline and hair", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await page.goto("/?deterministic=1&time=0");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-filled-face-map.png",
    mimeType: "image/png",
    buffer: await browserGeneratedFilledFacePng(page),
  });
  await completeCharacterConfirmation(page);
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Face" }).click();

  const faceEditor = page.getByRole("region", { name: "Fix character" });
  await expect(faceEditor.locator(".dl-face-map-summary")).toContainText("3 of 3 found");
  const canvas = faceEditor.getByRole("img", {
    name: "Automatic face map and brush for left eye",
  });
  const sampled = await canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("The Face map must be rendered on a canvas.");
    }
    const context = element.getContext("2d");
    if (context === null) {
      throw new Error("The Face map must expose readable pixels.");
    }
    const pixel = (x: number, y: number): readonly number[] =>
      Array.from(context.getImageData(x, y, 1, 1).data);
    return {
      leftEye: pixel(50, 49),
      rightEye: pixel(70, 49),
      mouth: pixel(60, 62),
      leftOutline: pixel(28, 45),
      rightOutline: pixel(92, 45),
      hair: pixel(49, 8),
    };
  });

  expect(sampled.leftEye.slice(0, 3)).not.toEqual([43, 138, 198]);
  expect(sampled.rightEye.slice(0, 3)).not.toEqual([43, 138, 198]);
  expect(sampled.mouth.slice(0, 3)).not.toEqual([240, 100, 85]);
  expect(sampled.leftOutline.slice(0, 3)).toEqual([45, 30, 60]);
  expect(sampled.rightOutline.slice(0, 3)).toEqual([45, 30, 60]);
  expect(sampled.hair.slice(0, 3)).toEqual([247, 181, 54]);
  await faceEditor.screenshot({ path: testInfo.outputPath("automatic-filled-face-map.png") });
});

test("keeps the automatic mouth off a fused body stroke and shows it in purple", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await page.goto("/?deterministic=1&time=0");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "automatic-fused-face-map.png",
    mimeType: "image/png",
    buffer: await browserGeneratedFusedFacePng(page),
  });
  await completeCharacterConfirmation(page);
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Face" }).click();

  const faceEditor = page.getByRole("region", { name: "Fix character" });
  await expect(faceEditor.locator(".dl-face-map-summary")).toContainText("3 of 3 found");
  const mouthRegion = faceEditor.getByRole("button", { name: "Mouth", exact: true });
  await expect(mouthRegion).toHaveAttribute("data-face-source", "automatic");
  expect(Number(await mouthRegion.getAttribute("data-face-pixel-count"))).toBeGreaterThan(0);
  await expect(mouthRegion.locator(".dl-face-color")).toHaveCSS(
    "background-color",
    "rgb(124, 58, 237)",
  );
  await mouthRegion.click();
  const canvas = faceEditor.getByRole("img", {
    name: "Automatic face map and brush for mouth",
  });
  const sampled = await canvas.evaluate((element) => {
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
      mouth: pixel(110, 84),
      leftEye: pixel(100, 68),
      rightEye: pixel(120, 68),
      head: pixel(76, 70),
      hair: pixel(92, 20),
      neck: pixel(110, 125),
      leftArm: pixel(60, 160),
      rightArm: pixel(170, 160),
    };
  });

  expect(sampled.mouth).toEqual([161, 71, 188]);
  expect(sampled.leftEye).toEqual([67, 150, 212]);
  expect(sampled.rightEye).toEqual([80, 166, 113]);
  expect(sampled.head).toEqual([45, 30, 60]);
  expect(sampled.hair).toEqual([247, 181, 54]);
  expect(sampled.neck).toEqual([45, 30, 60]);
  expect(sampled.leftArm).toEqual([45, 30, 60]);
  expect(sampled.rightArm).toEqual([45, 30, 60]);
  await faceEditor.screenshot({
    path: testInfo.outputPath("automatic-fused-face-map-purple-mouth.png"),
  });
});

test("detects a coral mouth whose antialiased fringe touches the head outline", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await installAudibleTestMicrophone(page);
  await page.goto("/?deterministic=1&time=0");
  const artworkBuffer = await browserGeneratedNarrowFacePng(page);
  await writeFile(testInfo.outputPath("connected-fringe-source.png"), artworkBuffer);
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "connected-fringe-mouth.png",
    mimeType: "image/png",
    buffer: artworkBuffer,
  });
  await completeCharacterConfirmation(page);
  await page.getByRole("button", { name: "Fix character", exact: true }).click();
  await page.getByRole("tab", { name: "Face" }).click();

  const faceEditor = page.getByRole("region", { name: "Fix character" });
  await expect(faceEditor.locator(".dl-face-map-summary")).toContainText("3 of 3 found");
  const mouthRegion = faceEditor.getByRole("button", { name: "Mouth", exact: true });
  await expect(mouthRegion).toHaveAttribute("data-face-source", "automatic");
  expect(Number(await mouthRegion.getAttribute("data-face-pixel-count"))).toBeGreaterThan(0);
  await expect(mouthRegion.locator(".dl-face-color")).toHaveCSS(
    "background-color",
    "rgb(124, 58, 237)",
  );
  await mouthRegion.click();
  const canvas = faceEditor.getByRole("img", {
    name: "Automatic face map and brush for mouth",
  });
  const sampled = await canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error("The Face map must be rendered on a canvas.");
    }
    const context = element.getContext("2d");
    if (context === null) {
      throw new Error("The Face map must expose readable pixels.");
    }
    const pixel = (x: number, y: number): readonly number[] =>
      Array.from(context.getImageData(x, y, 1, 1).data).slice(0, 3);
    const countColor = (
      minimumX: number,
      minimumY: number,
      maximumX: number,
      maximumY: number,
      color: readonly [number, number, number],
    ): number => {
      const pixels = context.getImageData(
        minimumX,
        minimumY,
        maximumX - minimumX + 1,
        maximumY - minimumY + 1,
      ).data;
      let count = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        if (
          pixels[index] === color[0] &&
          pixels[index + 1] === color[1] &&
          pixels[index + 2] === color[2]
        ) {
          count += 1;
        }
      }
      return count;
    };
    return {
      mouth: pixel(157, 120),
      head: pixel(126, 100),
      neck: pixel(153, 150),
      hair: pixel(161, 53),
      coralPixels: countColor(135, 106, 180, 128, [239, 106, 82]),
      purplePixels: countColor(135, 106, 180, 128, [161, 73, 187]),
      darkPurplePixels: countColor(120, 80, 195, 170, [161, 73, 187]),
    };
  });
  expect(sampled.mouth).toEqual([161, 73, 187]);
  expect(sampled.head).toEqual([39, 32, 56]);
  expect(sampled.neck).toEqual([39, 32, 56]);
  expect(sampled.hair).toEqual([244, 185, 66]);
  expect(sampled.coralPixels).toBe(0);
  expect(sampled.purplePixels).toBeGreaterThan(0);
  expect(sampled.darkPurplePixels).toBe(sampled.purplePixels);
  await faceEditor.screenshot({ path: testInfo.outputPath("connected-fringe-face-map.png") });

  await page.getByRole("button", { name: "Close fixes", exact: true }).click();
  await page.getByRole("button", { name: "Pause animation" }).click();
  const restingEyes = await readFeaturePixels(page, "eyes");
  const restingMouth = await readFeaturePixels(page, "mouth");
  const restingHair = await readFeaturePixels(page, "hair");
  const restingOutline = await readFeaturePixels(page, "outline");
  const restingNonMouthOutline = pixelsOutsideFeatureBounds(restingOutline, restingMouth);

  await page.getByRole("button", { name: "Open voice step" }).click();
  await page.getByRole("button", { name: "Record voice" }).click();
  const stop = page.getByRole("button", { name: "Stop recording" });
  await expect(stop).toBeVisible();
  await page.waitForTimeout(400);
  await stop.click();
  await expect(page.getByText("Voice take ready")).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Play voice", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause voice", exact: true })).toBeVisible();

  await expect.poll(() => readFeaturePixels(page, "mouth")).not.toEqual(restingMouth);
  expect(await readFeaturePixels(page, "eyes")).toEqual(restingEyes);
  expect(await readFeaturePixels(page, "hair")).toEqual(restingHair);
  expect(
    pixelsOutsideFeatureBounds(await readFeaturePixels(page, "outline"), restingMouth),
  ).toEqual(restingNonMouthOutline);
  await page.screenshot({
    path: testInfo.outputPath("connected-fringe-main-studio-talking.png"),
    fullPage: true,
  });
});

test("places automatic asymmetric arm joints on the source strokes", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  const preview = await openAutomaticAsymmetricHollowJoints(page);
  for (const jointName of ["left elbow", "left hand", "right elbow", "right hand"]) {
    const joint = preview.getByRole("button", { name: `Move ${jointName} joint` });
    const touchesSourceStroke = await joint.evaluate((element) => {
      const circle = element as SVGCircleElement;
      const canvas = circle.closest(".dl-correction-preview")?.querySelector("canvas");
      const context = canvas?.getContext("2d");
      if (canvas === null || canvas === undefined || context === null || context === undefined) {
        return false;
      }
      const centerX = Math.round(Number(circle.getAttribute("cx")));
      const centerY = Math.round(Number(circle.getAttribute("cy")));
      const radius = 4;
      const pixels = context.getImageData(
        Math.max(0, centerX - radius),
        Math.max(0, centerY - radius),
        radius * 2 + 1,
        radius * 2 + 1,
      ).data;
      for (let index = 0; index < pixels.length; index += 4) {
        if ((pixels[index] ?? 255) < 100 && (pixels[index + 1] ?? 255) < 100) {
          return true;
        }
      }
      return false;
    });
    expect(touchesSourceStroke, `${jointName} should touch its source stroke`).toBe(true);
  }
});

test("matches the corrected asymmetric body attachment reference", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  const preview = await openAutomaticReportedAsymmetricHollowJoints(page);
  const expected = new Map<string, readonly [number, number]>([
    ["torso", [120, 135]],
    ["left shoulder", [103, 140]],
    ["right shoulder", [139, 145]],
    ["pelvis", [102, 240]],
    ["left hip", [90, 242]],
    ["right hip", [113, 247]],
  ]);
  const actual = new Map<string, readonly [number, number]>();
  for (const [jointName, target] of expected) {
    const position = await preview
      .getByRole("button", { name: `Move ${jointName} joint` })
      .evaluate((element) => {
        const circle = element as SVGCircleElement;
        return [Number(circle.getAttribute("cx")), Number(circle.getAttribute("cy"))] as const;
      });
    actual.set(jointName, position);
    expect(
      Math.hypot(position[0] - target[0], position[1] - target[1]),
      `${jointName} should stay within 10 px of the corrected reference`,
    ).toBeLessThanOrEqual(10);
  }
  const torso = actual.get("torso") ?? [0, 0];
  const leftShoulder = actual.get("left shoulder") ?? [0, 0];
  const rightShoulder = actual.get("right shoulder") ?? [0, 0];
  const pelvis = actual.get("pelvis") ?? [0, 0];
  const leftHip = actual.get("left hip") ?? [0, 0];
  const rightHip = actual.get("right hip") ?? [0, 0];
  expect(Math.abs(torso[0] - (leftShoulder[0] + rightShoulder[0]) / 2)).toBeLessThanOrEqual(4);
  expect(Math.abs(pelvis[0] - (leftHip[0] + rightHip[0]) / 2)).toBeLessThanOrEqual(4);

  await page.evaluate(() => document.fonts.ready);
  await preview.screenshot({ path: testInfo.outputPath("reported-asymmetric-joints.png") });
  await page.getByRole("button", { name: "Bring my character to life" }).click();
  const stage = page.locator(".puppet-stage-frame");
  await expect(stage).toHaveAttribute("data-rig-provenance", "automatic-analysis");
  await expect(page.getByText("Automatic result accepted with no corrections.")).toBeVisible();
});

test("places the automatic outstretched skeleton at anatomical branch points", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  const preview = await openAutomaticOutstretchedReferenceJoints(page);
  const expected = new Map<string, readonly [number, number]>([
    ["head", [110, 104]],
    ["torso", [110, 145]],
    ["left shoulder", [90, 165]],
    ["left elbow", [50, 175]],
    ["left hand", [12, 172]],
    ["right shoulder", [130, 165]],
    ["right elbow", [170, 158]],
    ["right hand", [208, 158]],
    ["pelvis", [110, 224]],
    ["left hip", [100, 245]],
    ["left knee", [95, 285]],
    ["left foot", [93, 328]],
    ["right hip", [120, 245]],
    ["right knee", [125, 285]],
    ["right foot", [127, 328]],
  ]);
  const actual = new Map<string, readonly [number, number]>();
  for (const [jointName, target] of expected) {
    const joint = preview.getByRole("button", { name: `Move ${jointName} joint` });
    const position = await joint.evaluate((element) => {
      const circle = element as SVGCircleElement;
      return [Number(circle.getAttribute("cx")), Number(circle.getAttribute("cy"))] as const;
    });
    actual.set(jointName, position);
    expect(
      Math.hypot(position[0] - target[0], position[1] - target[1]),
      `${jointName} should stay at its anatomical landmark`,
    ).toBeLessThanOrEqual(jointName === "pelvis" ? 12 : 10);
  }
  const head = actual.get("head") ?? [0, 0];
  const torso = actual.get("torso") ?? [0, 0];
  const leftShoulder = actual.get("left shoulder") ?? [0, 0];
  const rightShoulder = actual.get("right shoulder") ?? [0, 0];
  const pelvis = actual.get("pelvis") ?? [0, 0];
  const leftHip = actual.get("left hip") ?? [0, 0];
  const rightHip = actual.get("right hip") ?? [0, 0];
  expect(torso[1]).toBeGreaterThan(head[1] + 30);
  expect(torso[0]).toBeGreaterThan(leftShoulder[0]);
  expect(torso[0]).toBeLessThan(rightShoulder[0]);
  expect(leftShoulder[1]).toBeGreaterThan(torso[1]);
  expect(rightShoulder[1]).toBeGreaterThan(torso[1]);
  expect(pelvis[1]).toBeGreaterThan(Math.max(leftShoulder[1], rightShoulder[1]) + 45);
  expect(pelvis[0]).toBeGreaterThan(leftHip[0]);
  expect(pelvis[0]).toBeLessThan(rightHip[0]);
  const guideMetrics = await preview.evaluate((element) => ({
    hitRadii: [...element.querySelectorAll<SVGCircleElement>(".dl-joint-hit-target")].map(
      (circle) => Number(circle.getAttribute("r")),
    ),
    markerRadii: [...element.querySelectorAll<SVGCircleElement>(".dl-joint-marker")].map((circle) =>
      Number(circle.getAttribute("r")),
    ),
    boneStrokeWidths: [...element.querySelectorAll<SVGLineElement>("line")].map(
      (line) => getComputedStyle(line).strokeWidth,
    ),
  }));
  expect(guideMetrics.hitRadii).toHaveLength(expected.size);
  expect(guideMetrics.hitRadii.every((radius) => radius >= 8)).toBe(true);
  expect(guideMetrics.markerRadii).toHaveLength(expected.size);
  expect(guideMetrics.markerRadii.every((radius) => radius <= 4)).toBe(true);
  expect(guideMetrics.boneStrokeWidths.every((width) => width === "2px")).toBe(true);
  await preview.screenshot({ path: testInfo.outputPath("outstretched-reference-joints.png") });
});

test(
  "keeps an asymmetrical hand rigid around its attached wrist during Wave @screenshot",
  { tag: "@screenshot" },
  async ({ page }, testInfo) => {
    requireDesktop(testInfo);
    const clockwiseStage = await openAutomaticCrossHandWave(page, 400);
    await page.evaluate(() => document.fonts.ready);
    await expect(clockwiseStage).toHaveScreenshot("asymmetric-hand-wave-clockwise.png");

    const counterclockwiseStage = await openAutomaticCrossHandWave(page, 1200);
    await expect(counterclockwiseStage).toHaveScreenshot(
      "asymmetric-hand-wave-counterclockwise.png",
    );
  },
);

test(
  "automatic stick skeleton desktop @screenshot",
  { tag: "@screenshot" },
  async ({ page }, testInfo) => {
    requireDesktop(testInfo);
    const stage = await openAutomaticStickSkeleton(page);
    await page.evaluate(() => document.fonts.ready);
    await expect(stage).toHaveScreenshot("automatic-stick-skeleton-desktop.png");
    const waveStage = await openAutomaticStickSkeleton(page, 400);
    await expect(waveStage).toHaveScreenshot("automatic-stick-wave-skeleton-desktop.png");
  },
);

test(
  "automatic off-center stick confirmation and Wave desktop @screenshot",
  { tag: "@screenshot" },
  async ({ page }, testInfo) => {
    requireDesktop(testInfo);
    const preview = await openAutomaticOffCenterStickJoints(page);
    await page.evaluate(() => document.fonts.ready);
    await expect(preview).toHaveScreenshot("automatic-off-center-stick-joints-desktop.png");
    const waveStage = await openAutomaticOffCenterStickSkeleton(page, 800);
    await expect(waveStage).toHaveScreenshot("automatic-off-center-stick-wave-desktop.png");
  },
);

test(
  "automatic asymmetric hollow skeleton desktop @screenshot",
  { tag: "@screenshot" },
  async ({ page }, testInfo) => {
    requireDesktop(testInfo);
    const stage = await openAutomaticAsymmetricHollowSkeleton(page);
    await page.evaluate(() => document.fonts.ready);
    await expect(stage).toHaveScreenshot("automatic-asymmetric-hollow-skeleton-desktop.png");
    const waveStage = await openAutomaticAsymmetricHollowSkeleton(page, 400);
    await expect(waveStage).toHaveScreenshot(
      "automatic-asymmetric-hollow-wave-skeleton-desktop.png",
    );
  },
);

test(
  "automatic asymmetric hollow joints confirmation desktop @screenshot",
  { tag: "@screenshot" },
  async ({ page }, testInfo) => {
    requireDesktop(testInfo);
    const preview = await openAutomaticAsymmetricHollowJoints(page);
    await page.evaluate(() => document.fonts.ready);
    await expect(preview).toHaveScreenshot("automatic-asymmetric-hollow-joints-desktop.png");
  },
);

test(
  "corrected shoulder wave desktop @screenshot",
  { tag: "@screenshot" },
  async ({ page }, testInfo) => {
    requireDesktop(testInfo);
    const stage = await openCorrectedWave(page);
    await page.evaluate(() => document.fonts.ready);
    await expect(stage).toHaveScreenshot("corrected-wave-skeleton-desktop.png");
  },
);

test("saves locally and opens the project after a reload", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  await openFixture(page);
  await page.getByRole("button", { name: "Save in this browser" }).click();
  await expect(page.getByText("Saved “Fixture Friend” in this browser.")).toBeVisible();

  await page.goto("/");
  await page.reload();
  const savedProject = page.getByRole("listitem").filter({ hasText: "Fixture Friend" });
  await expect(savedProject).toBeVisible();
  await savedProject.getByRole("button", { name: "Open" }).click();

  await expect(page.getByRole("heading", { name: "Meet Fixture Friend" })).toBeVisible();
  await expect(page.getByText("Opened “Fixture Friend” from this browser.")).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: "Animated character rendered only from the accepted source artwork",
    }),
  ).toBeVisible();
});

test("records the real microphone stream and drives local voice performance", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await openFixture(page);

  await page.getByRole("button", { name: "Open voice step" }).click();
  const voiceWorkspace = page.locator(".voice-workspace");
  await expect(voiceWorkspace).toBeVisible();
  await expect(voiceWorkspace.getByText("Original artwork close-up · no new pixels")).toBeVisible();
  await expect(voiceWorkspace.getByRole("button", { name: "Rest preview motion" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await voiceWorkspace.getByRole("button", { name: "Happy preview motion" }).click();
  await expect(
    voiceWorkspace.getByRole("button", { name: "Happy preview motion" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Microphone is off")).toBeVisible();
  await page.getByRole("button", { name: "Record voice" }).click();
  const stop = page.getByRole("button", { name: "Stop recording" });
  await expect(stop).toBeVisible();
  await page.waitForTimeout(400);
  await stop.click();

  await expect(page.getByText("Voice take ready")).toBeVisible();
  await expect(page.locator(".voice-waveform__bar")).toHaveCount(32);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Play voice", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause voice", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pause voice", exact: true }).click();
  await expect(page.getByRole("button", { name: "Play voice", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Play voice", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause voice", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save in this browser" }).click();
  await expect(page.getByText("Saved “Fixture Friend” in this browser.")).toBeVisible();
  await page.getByRole("button", { name: "Edit voice take" }).click();
  await page.getByRole("button", { name: "Play voice", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause voice", exact: true })).toBeVisible();
  await expect(page.getByText(/Voice is never training data/)).toBeVisible();

  await page.locator(".voice-controls").getByRole("button", { name: "Remove voice" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm action" });
  await expect(dialog).not.toContainText(/grown-up|7 \+ 5/u);
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("The voice recording was deleted from this project.")).toBeVisible();
  await expect(page.getByText("Microphone is off")).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Save in this browser" }).click();

  await page.goto("/");
  const savedProject = page.getByRole("listitem").filter({ hasText: "Fixture Friend" });
  await savedProject.getByRole("button", { name: "Open" }).click();
  await page.getByRole("button", { name: "Open voice step" }).click();
  await expect(page.getByText("Microphone is off")).toBeVisible();
});

test("moves only mouth pixels on a fused face while the main studio plays voice", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await installAudibleTestMicrophone(page);
  await page.goto("/?deterministic=1&time=0");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "talk-fused-face.png",
    mimeType: "image/png",
    buffer: await browserGeneratedFusedFacePng(page),
  });
  await completeCharacterConfirmation(page);
  await page.getByRole("button", { name: "Pause animation" }).click();

  const restingEyes = await readFeaturePixels(page, "eyes");
  const restingMouth = await readFeaturePixels(page, "mouth");
  const restingHair = await readFeaturePixels(page, "hair");
  const restingOutline = await readFeaturePixels(page, "outline");

  await page.getByRole("button", { name: "Open voice step" }).click();
  await page.getByRole("button", { name: "Record voice" }).click();
  const stop = page.getByRole("button", { name: "Stop recording" });
  await expect(stop).toBeVisible();
  await page.waitForTimeout(400);
  await stop.click();
  await expect(page.getByText("Voice take ready")).toBeVisible();
  await expect(page.locator(".voice-waveform")).not.toHaveAttribute(
    "aria-label",
    /peak 0 percent/u,
  );
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  const playVoice = page.getByRole("button", { name: "Play voice", exact: true });
  await expect(playVoice).toBeVisible();
  await playVoice.click();
  await expect(page.getByRole("button", { name: "Pause voice", exact: true })).toBeVisible();

  expect(await readFeaturePixels(page, "mouth")).not.toEqual(restingMouth);
  expect(await readFeaturePixels(page, "eyes")).toEqual(restingEyes);
  expect(await readFeaturePixels(page, "hair")).toEqual(restingHair);
  expect(await readFeaturePixels(page, "outline")).toEqual(restingOutline);
  await page.screenshot({ path: testInfo.outputPath("main-studio-talking.png"), fullPage: true });
});

test("curves only mouth pixels and follows the recorded amplitude over time", async ({
  page,
}, testInfo) => {
  requireDesktop(testInfo);
  await installRhythmicTestMicrophone(page);
  await page.goto("/?deterministic=1&time=0");
  await page.getByLabel(/upload a photo/i).setInputFiles({
    name: "mouth-expression-fused-face.png",
    mimeType: "image/png",
    buffer: await browserGeneratedFusedFacePng(page),
  });
  await completeCharacterConfirmation(page);
  await page.getByRole("button", { name: "Pause animation" }).click();

  const expressionControls = page.getByRole("group", { name: "Mouth expression" });
  const baseline = {
    eyes: await readFeaturePixels(page, "eyes"),
    mouth: await readFeaturePixels(page, "mouth"),
    hair: await readFeaturePixels(page, "hair"),
    outline: await readFeaturePixels(page, "outline"),
  };
  await expect(expressionControls.getByRole("button", { name: "Neutral" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await expressionControls.getByRole("button", { name: "Happy" }).click();
  await expect.poll(() => readFeaturePixels(page, "mouth")).not.toEqual(baseline.mouth);
  const happyMouth = await readFeaturePixels(page, "mouth");
  expect(await readFeaturePixels(page, "eyes")).toEqual(baseline.eyes);
  expect(await readFeaturePixels(page, "hair")).toEqual(baseline.hair);
  expect(await readFeaturePixels(page, "outline")).toEqual(baseline.outline);
  await page.screenshot({
    path: testInfo.outputPath("happy-mouth-expression.png"),
    fullPage: true,
  });

  await expressionControls.getByRole("button", { name: "Frown" }).click();
  await expect.poll(() => readFeaturePixels(page, "mouth")).not.toEqual(happyMouth);
  expect(await readFeaturePixels(page, "eyes")).toEqual(baseline.eyes);
  expect(await readFeaturePixels(page, "hair")).toEqual(baseline.hair);
  expect(await readFeaturePixels(page, "outline")).toEqual(baseline.outline);
  await page.screenshot({
    path: testInfo.outputPath("frown-mouth-expression.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Save in this browser" }).click();
  await expect(page.getByText(/Saved .* in this browser/u)).toBeVisible();

  await page.goto("/");
  await page.getByRole("listitem").getByRole("button", { name: "Open" }).click();
  await expect(
    page.getByRole("group", { name: "Mouth expression" }).getByRole("button", { name: "Frown" }),
  ).toHaveAttribute("aria-pressed", "true");
  const pauseAnimation = page.getByRole("button", { name: "Pause animation" });
  if (await pauseAnimation.isVisible()) {
    await pauseAnimation.click();
  }

  await page
    .getByRole("group", { name: "Mouth expression" })
    .getByRole("button", { name: "Neutral" })
    .click();
  await page.getByRole("button", { name: "Open voice step" }).click();
  await page.getByRole("button", { name: "Record voice" }).click();
  const stop = page.getByRole("button", { name: "Stop recording" });
  await expect(stop).toBeVisible();
  await page.waitForTimeout(1_200);
  await stop.click();
  await expect(page.getByText("Voice take ready")).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  const restingMouth = await readFeaturePixels(page, "mouth");
  const restingEyes = await readFeaturePixels(page, "eyes");
  const restingHair = await readFeaturePixels(page, "hair");
  const restingOutline = await readFeaturePixels(page, "outline");
  await page.getByRole("button", { name: "Play voice", exact: true }).click();
  const talkingMouthFrames: string[] = [];
  for (let frame = 0; frame < 8; frame += 1) {
    await page.waitForTimeout(80);
    talkingMouthFrames.push(JSON.stringify(await readFeaturePixels(page, "mouth")));
    expect(await readFeaturePixels(page, "eyes")).toEqual(restingEyes);
    expect(await readFeaturePixels(page, "hair")).toEqual(restingHair);
    expect(await readFeaturePixels(page, "outline")).toEqual(restingOutline);
  }
  expect(new Set(talkingMouthFrames).size).toBeGreaterThan(2);
  expect(talkingMouthFrames).toContain(JSON.stringify(restingMouth));
  await page.screenshot({
    path: testInfo.outputPath("rhythmic-talking-mouth.png"),
    fullPage: true,
  });
});

test("fits the focused voice step to each device in light and dark mode", async ({ page }) => {
  await openFixture(page);
  await page.getByRole("button", { name: "Open voice step" }).click();
  const workspace = page.locator(".voice-workspace");
  const panelColors: string[] = [];

  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(workspace).toBeVisible();
    await expect(workspace.getByRole("heading", { name: "Make them talk" })).toBeVisible();
    await expect(workspace.getByRole("button", { name: "Continue", exact: true })).toBeVisible();

    const box = await workspace.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(viewport).not.toBeNull();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport?.width ?? 0);
    await expect(workspace).toHaveCSS("color-scheme", colorScheme);
    panelColors.push(
      await workspace
        .locator(".voice-workspace__panel")
        .evaluate((panel) => getComputedStyle(panel).backgroundColor),
    );
  }

  expect(new Set(panelColors).size).toBe(2);
});

test(
  "focused voice workspace desktop @screenshot",
  { tag: "@screenshot" },
  async ({ page }, testInfo) => {
    requireDesktop(testInfo);
    await openFixture(page);
    await page.getByRole("button", { name: "Open voice step" }).click();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".voice-workspace")).toHaveScreenshot(
      "voice-workspace-empty-desktop.png",
    );
  },
);

test("exports stable local project bytes without an adult check", async ({ page }, testInfo) => {
  requireDesktop(testInfo);
  await openFixture(page);

  const firstDownload = await exportProject(page);
  await expect(page.getByText("Exported a deterministic, local-only project file.")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Grown-up check" })).toHaveCount(0);
  const secondDownload = await exportProject(page);

  expect(firstDownload.suggestedFilename()).toBe("fixture-friend.doodle.json");
  expect(secondDownload.suggestedFilename()).toBe(firstDownload.suggestedFilename());
  expect(await downloadedBytes(secondDownload)).toEqual(await downloadedBytes(firstDownload));
});

test(
  "deterministic fixture desktop acceptance @screenshot",
  { tag: "@screenshot" },
  async ({ page }, testInfo) => {
    requireDesktop(testInfo);
    await openFixture(page);
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".reveal-studio")).toHaveScreenshot("mvp-fixture-desktop.png");
  },
);
