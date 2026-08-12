export interface RgbaPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface CanonicalArtwork extends RgbaPixels {
  readonly sourceHash: string;
}

export type CanvasFactory = () => HTMLCanvasElement;

const DIMENSION_BYTES = 8;

export function assertValidPixels(pixels: RgbaPixels): void {
  if (!Number.isInteger(pixels.width) || pixels.width <= 0) {
    throw new RangeError("Artwork width must be a positive integer.");
  }

  if (!Number.isInteger(pixels.height) || pixels.height <= 0) {
    throw new RangeError("Artwork height must be a positive integer.");
  }

  const expectedLength = pixels.width * pixels.height * 4;
  if (!Number.isSafeInteger(expectedLength)) {
    throw new RangeError("Artwork dimensions are too large.");
  }

  if (pixels.data.length !== expectedLength) {
    throw new RangeError(`Expected ${expectedLength} RGBA bytes, received ${pixels.data.length}.`);
  }
}

/**
 * Returns an owned RGBA buffer. Fully transparent pixels have zeroed RGB
 * channels so invisible decoder residue cannot change the artwork identity.
 */
export function canonicalizePixels(pixels: RgbaPixels): RgbaPixels {
  assertValidPixels(pixels);

  const data = new Uint8ClampedArray(pixels.data);
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] === 0) {
      data[index] = 0;
      data[index + 1] = 0;
      data[index + 2] = 0;
    }
  }

  return { width: pixels.width, height: pixels.height, data };
}

/**
 * Hashes big-endian width and height followed by canonical RGBA bytes. The
 * image encoding and its metadata are deliberately excluded from identity.
 */
export async function hashArtworkPixels(pixels: RgbaPixels): Promise<string> {
  const canonical = canonicalizePixels(pixels);
  const payload = new Uint8Array(DIMENSION_BYTES + canonical.data.length);
  const dimensions = new DataView(payload.buffer, 0, DIMENSION_BYTES);
  dimensions.setUint32(0, canonical.width, false);
  dimensions.setUint32(4, canonical.height, false);
  payload.set(canonical.data, DIMENSION_BYTES);

  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) {
    throw new Error("SHA-256 is unavailable in this browser.");
  }

  const digest = await subtle.digest("SHA-256", payload);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createCanonicalArtwork(pixels: RgbaPixels): Promise<CanonicalArtwork> {
  const canonical = canonicalizePixels(pixels);
  const sourceHash = await hashArtworkPixels(canonical);
  return { ...canonical, sourceHash };
}

export function readCanvasPixels(canvas: HTMLCanvasElement): RgbaPixels {
  if (canvas.width <= 0 || canvas.height <= 0) {
    throw new RangeError("Artwork canvas must have positive dimensions.");
  }

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    throw new Error("A 2D canvas context is required to read artwork.");
  }

  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  return canonicalizePixels({
    width: imageData.width,
    height: imageData.height,
    data: imageData.data,
  });
}

export function writePixelsToCanvas(canvas: HTMLCanvasElement, pixels: RgbaPixels): void {
  const canonical = canonicalizePixels(pixels);
  canvas.width = canonical.width;
  canvas.height = canonical.height;

  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("A 2D canvas context is required to write artwork.");
  }

  const imageData = context.createImageData(canonical.width, canonical.height);
  imageData.data.set(canonical.data);
  context.putImageData(imageData, 0, 0);
}

export async function canonicalizeCanvas(canvas: HTMLCanvasElement): Promise<CanonicalArtwork> {
  return createCanonicalArtwork(readCanvasPixels(canvas));
}

export async function pixelsToPngBlob(
  pixels: RgbaPixels,
  canvasFactory: CanvasFactory = createBrowserCanvas,
): Promise<Blob> {
  const canvas = canvasFactory();
  writePixelsToCanvas(canvas, pixels);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error("The browser could not encode the artwork as PNG."));
        return;
      }

      resolve(blob);
    }, "image/png");
  });
}

function createBrowserCanvas(): HTMLCanvasElement {
  if (globalThis.document === undefined) {
    throw new Error("Canvas export requires a browser document.");
  }

  return globalThis.document.createElement("canvas");
}
