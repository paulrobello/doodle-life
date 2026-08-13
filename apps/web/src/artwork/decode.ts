import { type CanonicalArtwork, createCanonicalArtwork, type RgbaPixels } from "./core";

export const SUPPORTED_ARTWORK_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export type SupportedArtworkMimeType = (typeof SUPPORTED_ARTWORK_MIME_TYPES)[number];

export interface DecodedArtwork extends CanonicalArtwork {
  readonly sourceMimeType: SupportedArtworkMimeType;
}

export interface DecodedArtworkBitmap {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  close(): void;
}

export interface ArtworkDecodeAdapter {
  decode(blob: Blob): Promise<DecodedArtworkBitmap>;
  readPixels(bitmap: DecodedArtworkBitmap): RgbaPixels;
}

interface ImageElementDecodePolicyTarget {
  decoding: string;
  readonly style: {
    setProperty(property: string, value: string): void;
  };
}

export function applyImageElementDecodePolicy(image: ImageElementDecodePolicyTarget): void {
  image.decoding = "async";
  image.style.setProperty("image-orientation", "from-image");
}

/**
 * Decodes an accepted upload into pixels, dropping the original encoded bytes
 * and all container metadata from the returned persistence artifact.
 */
export async function decodeArtworkBlob(
  blob: Blob,
  adapter: ArtworkDecodeAdapter = browserArtworkDecodeAdapter,
): Promise<DecodedArtwork> {
  const sourceMimeType = inferArtworkMimeType(blob);
  const bitmap = await adapter.decode(blob);

  try {
    if (
      !Number.isInteger(bitmap.width) ||
      bitmap.width <= 0 ||
      !Number.isInteger(bitmap.height) ||
      bitmap.height <= 0
    ) {
      throw new Error("The uploaded image has invalid dimensions.");
    }

    const artwork = await createCanonicalArtwork(adapter.readPixels(bitmap));
    if (artwork.width !== bitmap.width || artwork.height !== bitmap.height) {
      throw new Error("Decoded pixels do not match the uploaded image dimensions.");
    }

    return { ...artwork, sourceMimeType };
  } finally {
    bitmap.close();
  }
}

export function inferArtworkMimeType(blob: Blob): SupportedArtworkMimeType {
  const declaredType = blob.type.trim().toLowerCase();
  if (declaredType.length > 0) {
    const normalizedType = declaredType === "image/jpg" ? "image/jpeg" : declaredType;
    if (isSupportedMimeType(normalizedType)) {
      return normalizedType;
    }

    throw new TypeError("Choose a PNG, JPEG, or WebP image. This file type is not supported.");
  }

  const name = "name" in blob && typeof blob.name === "string" ? blob.name : "";
  const extension = name.split(".").at(-1)?.toLowerCase();
  if (extension === "png") {
    return "image/png";
  }
  if (extension === "jpg" || extension === "jpeg") {
    return "image/jpeg";
  }
  if (extension === "webp") {
    return "image/webp";
  }

  throw new TypeError("Choose a PNG, JPEG, or WebP image. This file type is not supported.");
}

export const browserArtworkDecodeAdapter: ArtworkDecodeAdapter = {
  async decode(blob: Blob): Promise<DecodedArtworkBitmap> {
    if (typeof globalThis.createImageBitmap === "function") {
      const bitmap = await globalThis.createImageBitmap(blob, {
        imageOrientation: "from-image",
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    }

    return decodeWithImageElement(blob);
  },

  readPixels(bitmap: DecodedArtworkBitmap): RgbaPixels {
    if (globalThis.document === undefined) {
      throw new Error("Artwork decoding requires a browser document.");
    }

    const canvas = globalThis.document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) {
      throw new Error("A 2D canvas context is required to decode artwork.");
    }

    context.clearRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap.source, 0, 0, bitmap.width, bitmap.height);
    const imageData = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return {
      width: imageData.width,
      height: imageData.height,
      data: imageData.data,
    };
  },
};

function isSupportedMimeType(value: string): value is SupportedArtworkMimeType {
  return (SUPPORTED_ARTWORK_MIME_TYPES as readonly string[]).includes(value);
}

function decodeWithImageElement(blob: Blob): Promise<DecodedArtworkBitmap> {
  if (globalThis.Image === undefined || globalThis.URL?.createObjectURL === undefined) {
    return Promise.reject(new Error("This browser cannot decode uploaded artwork."));
  }

  return new Promise<DecodedArtworkBitmap>((resolve, reject) => {
    const objectUrl = globalThis.URL.createObjectURL(blob);
    const image = new globalThis.Image();
    applyImageElementDecodePolicy(image);
    image.onload = () => {
      resolve({
        source: image,
        width: image.naturalWidth,
        height: image.naturalHeight,
        close: () => {
          image.src = "";
          globalThis.URL.revokeObjectURL(objectUrl);
        },
      });
    };
    image.onerror = () => {
      globalThis.URL.revokeObjectURL(objectUrl);
      reject(new Error("The selected image could not be decoded."));
    };
    image.src = objectUrl;
  });
}
