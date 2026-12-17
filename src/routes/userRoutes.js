import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { isValidObjectId, requireFields, toNumber } from "../utils/validate.js";
import { getPublicUser } from "../utils/user.js";

const router = Router();

router.get("/me", requireAuth, asyncHandler(async (req, res) => {
  res.json({ success: true, user: await getPublicUser(req.user) });
}));

router.patch("/me", requireAuth, asyncHandler(async (req, res) => {
  const { name, phone, address, image } = req.body || {};
  const updates = { updatedAt: new Date() };
  if (name !== undefined) {
    if (String(name).trim().length < 2) throw new ApiError(400, "Name must be at least 2 characters");
    updates.name = String(name).trim();
  }
  if (phone !== undefined) updates.phone = String(phone).trim();
  if (address !== undefined) updates.address = String(address).trim();
  if (image !== undefined) updates.image = String(image).trim();

  const db = getDB();
  await db.collection("user").updateOne({ _id: req.user._id }, { $set: updates });
  const user = await db.collection("user").findOne({ _id: req.user._id });
  res.json({ success: true, user: await getPublicUser(user) });
}));

// Public-safe vendor profile for menu item display
router.get("/vendor/:id", asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid vendor ID");
  const db = getDB();
  const user = await db.collection("user").findOne({ _id: new ObjectId(id), role: "vendor" });
  if (!user) throw new ApiError(404, "Vendor not found");
  res.json({
    success: true,
    vendor: {
      id: String(user._id),
      name: user.name,
      image: user.image || null,
      vendorStatus: user.vendorStatus || "free",
    },
  });
}));

export default router;
