import { ApiError } from "./ApiError.js";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const MIME_ALIASES = {
  "image/jpg": "image/jpeg",
};

function hasAllowedSignature(buffer, mimeType) {
  const startsWith = (...bytes) => bytes.every((byte, index) => buffer[index] === byte);

  if (mimeType === "image/jpeg") return startsWith(0xff, 0xd8, 0xff);
  if (mimeType === "image/png") {
    return startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  }
  if (mimeType === "image/gif") {
    const header = buffer.subarray(0, 6).toString("ascii");
    return header === "GIF87a" || header === "GIF89a";
  }
  if (mimeType === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

/**
 * Validates a base64 image data URL and returns a normalized data URL that is
 * safe to pass to the Cloudinary SDK.
 */
export function parseImageBase64(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ApiError(400, "imageBase64 is required");
  }

  const cleaned = value.trim().replace(/\s+/g, "");
  const match = cleaned.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) {
    throw new ApiError(400, "Upload must be a base64 image data URL");
  }

  const rawMimeType = match[1].toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(rawMimeType)) {
    throw new ApiError(400, "Only JPEG, PNG, WebP, and GIF images are allowed");
  }

  const base64 = match[2];
  if (base64.length % 4 !== 0) {
    throw new ApiError(400, "Invalid base64 image data");
  }

  const buffer = Buffer.from(base64, "base64");
  if (!buffer.length) {
    throw new ApiError(400, "Image data is empty");
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new ApiError(400, "Image must be 5MB or smaller");
  }

  const mimeType = MIME_ALIASES[rawMimeType] || rawMimeType;
  if (!hasAllowedSignature(buffer, mimeType)) {
    throw new ApiError(400, "Image content does not match its declared type");
  }

  return {
    mimeType,
    buffer,
    base64,
    dataUrl: `data:${mimeType};base64,${base64}`,
  };
}

export function sanitizeUploadName(value) {
  const base = String(value || "image")
    .replace(/\.[^.]+$/, "")
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  return base || "image";
}

export function resolveUploadFolder(purpose, ownerId) {
  const folders = {
    menu: "pizzahub/menu",
    profile: "pizzahub/profiles",
  };
  const root = folders[purpose];
  if (!root) throw new ApiError(400, "Invalid upload purpose");

  return `${root}/${String(ownerId)}`;
}
