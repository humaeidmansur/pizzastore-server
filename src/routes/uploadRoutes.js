import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { Router } from "express";
import { getDB } from "../config/db.js";
import { getCloudinary, getCloudinaryConfigStatus } from "../config/cloudinary.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import {
  parseImageBase64,
  resolveUploadFolder,
  sanitizeUploadName,
} from "../utils/imageUpload.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();
const UPLOAD_PURPOSES = new Set(["menu", "profile"]);
const MENU_UPLOAD_ROLES = new Set(["vendor", "admin"]);
const PROFILE_UPLOAD_ROLES = new Set(["customer", "vendor", "admin"]);

router.post("/image", requireAuth, asyncHandler(async (req, res) => {
  const { imageBase64, name, purpose } = req.body || {};
  const uploadPurpose = purpose === undefined || purpose === "" ? "menu" : String(purpose);
  if (!UPLOAD_PURPOSES.has(uploadPurpose)) {
    throw new ApiError(400, "Invalid upload purpose");
  }

  // Ownership is always derived from the authenticated user, never from the request body.
  const role = req.user?.role;
  const allowedRoles = uploadPurpose === "menu" ? MENU_UPLOAD_ROLES : PROFILE_UPLOAD_ROLES;
  if (!allowedRoles.has(role)) {
    throw new ApiError(403, "You do not have permission to upload this image");
  }

  const ownerId = String(req.user?._id || req.user?.id || "");
  const ownerObjectId = ObjectId.isValid(ownerId) ? new ObjectId(ownerId) : null;
  if (!ownerObjectId) throw new ApiError(401, "Authentication required");

  const image = parseImageBase64(imageBase64);

  const configStatus = getCloudinaryConfigStatus();
  if (!configStatus.configured) {
    throw new ApiError(
      500,
      `Cloudinary image upload is not configured. Missing server variables: ${configStatus.missing.join(", ")}.`
    );
  }
  const cloudinary = getCloudinary();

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

  // Save profile images immediately using the authenticated user ID. Menu images
  // are stored by the existing owner-checked menu create/update endpoints.
  if (uploadPurpose === "profile") {
    try {
      await getDB().collection("user").updateOne(
        { _id: ownerObjectId },
        { $set: { image: url, updatedAt: new Date() } }
      );
    } catch (error) {
      console.error("Profile image persistence failed:", error?.message || "Unknown error");
      throw new ApiError(500, "Image uploaded but the profile could not be updated.");
    }
  }

  res.json({
    success: true,
    url,
    publicId: result.public_id,
    provider: "cloudinary",
    storedInProfile: uploadPurpose === "profile",
  });
}));

export default router;
