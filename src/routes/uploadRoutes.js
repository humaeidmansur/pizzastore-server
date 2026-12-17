import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const router = Router();

router.post("/image", requireAuth, requireRole("vendor", "admin"), asyncHandler(async (req, res) => {
  const { imageBase64, name } = req.body || {};
  if (!imageBase64) throw new ApiError(400, "imageBase64 is required");
  const key = process.env.IMGBB_API_KEY;
  if (!key) throw new ApiError(500, "Image upload is not configured");

  // imageBase64 may be a data URL; strip prefix
  const base64 = String(imageBase64).replace(/^data:image\/\w+;base64,/, "");
  const form = new URLSearchParams();
  form.append("key", key);
  form.append("image", base64);
  if (name) form.append("name", String(name).slice(0, 80));

  const response = await fetch("https://api.imgbb.com/1/upload", {
    method: "POST",
    body: form,
  });
  const data = await response.json();
  if (!response.ok || !data?.success) {
    throw new ApiError(502, data?.error?.message || "Image upload failed");
  }

  res.json({
    success: true,
    url: data.data.display_url || data.data.url,
    deleteUrl: data.data.delete_url || null,
  });
}));

export default router;
