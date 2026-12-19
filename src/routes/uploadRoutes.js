import { randomUUID } from "node:crypto";
import { Router } from "express";
import { getCloudinary } from "../config/cloudinary.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import {
  parseImageBase64,
  resolveUploadFolder,
  sanitizeUploadName,
} from "../utils/imageUpload.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const router = Router();
const UPLOAD_PURPOSES = new Set(["menu", "profile"]);

router.post("/image", requireAuth, requireRole("vendor", "admin"), asyncHandler(async (req, res) => {
  const { imageBase64, name, purpose } = req.body || {};
  const uploadPurpose = purpose === undefined || purpose === "" ? "menu" : String(purpose);
  if (!UPLOAD_PURPOSES.has(uploadPurpose)) {
    throw new ApiError(400, "Invalid upload purpose");
  }

  const image = parseImageBase64(imageBase64);
  const ownerId = String(req.user?._id || req.user?.id || "");
  if (!ownerId) throw new ApiError(401, "Authentication required");

  const cloudinary = getCloudinary();
  if (!cloudinary) throw new ApiError(500, "Cloudinary image upload is not configured");

  let result;
  try {
    result = await cloudinary.uploader.upload(image.dataUrl, {
      folder: resolveUploadFolder(uploadPurpose, ownerId),
      public_id: `${sanitizeUploadName(name)}-${randomUUID()}`,
      resource_type: "image",
      allowed_formats: ["jpg", "jpeg", "png", "webp", "gif"],
      overwrite: false,
      unique_filename: false,
      use_filename: false,
      timeout: 30000,
    });
  } catch (error) {
    console.error("Cloudinary upload failed:", error?.message || "Unknown error");
    throw new ApiError(502, "Cloudinary upload failed. Please try again.");
  }

  const url = result?.secure_url;
  if (typeof url !== "string" || !url.startsWith("https://res.cloudinary.com/")) {
    throw new ApiError(502, "Cloudinary did not return a secure image URL");
  }

  res.json({
    success: true,
    url,
    publicId: result.public_id,
    provider: "cloudinary",
  });
}));

export default router;
