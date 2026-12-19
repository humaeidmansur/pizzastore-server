import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { isValidObjectId, requireFields, toNumber } from "../utils/validate.js";
import { CATEGORIES } from "../utils/seed.js";
import { mapMenuItem } from "./menuRoutes.js";

const router = Router();

function idVariants(id) {
  const values = [id, String(id)];
  if (id && typeof id === 'string' && /^[a-fA-F0-9]{24}$/.test(id)) values.push(new ObjectId(id));
  return values;
}
const MAX_FREE_ACTIVE_ITEMS = 3;

async function getActiveCount(db, vendorId) {
  const vendorMatch = Array.isArray(vendorId?.$in) ? vendorId : { $in: idVariants(vendorId) };
  return db.collection("menuItems").countDocuments({
    vendorId: vendorMatch,
    isActive: true,
    status: { $ne: "rejected" },
  });
}

router.get("/menu", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  const db = getDB();
  const items = await db.collection("menuItems").find({ vendorId: { $in: idVariants(req.user._id) } }).sort({ createdAt: -1 }).toArray();
  res.json({ success: true, items: items.map(mapMenuItem) });
}));

router.post("/menu", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  const { name, description, category, price, image, ingredients } = req.body || {};
  requireFields({ name, description, category, price, image }, ["name", "description", "category", "price", "image"]);
  if (!CATEGORIES.includes(category)) throw new ApiError(400, "Invalid category");
  const priceNum = toNumber(price, "price");
  if (priceNum <= 0 || priceNum > 999) throw new ApiError(400, "Price must be between 0 and 999");

  const db = getDB();
  const vendorStatus = req.user.vendorStatus || "free";
  if (vendorStatus !== "premium") {
    const activeCount = await getActiveCount(db, req.user._id);
    if (activeCount >= MAX_FREE_ACTIVE_ITEMS) {
      throw new ApiError(403, "Free vendors can have at most 3 active menu items. Upgrade to Premium for unlimited items.");
    }
  }

  const now = new Date();
  const doc = {
    name: String(name).trim(),
    description: String(description).trim(),
    category,
    price: Number(priceNum.toFixed(2)),
    image: String(image).trim(),
    ingredients: Array.isArray(ingredients) ? ingredients.map((i) => String(i).trim()).filter(Boolean).slice(0, 20) : [],
    vendorId: req.user._id,
    vendorName: req.user.name,
    status: "pending",
    isActive: true,
    isFeatured: false,
    averageRating: 0,
    reviewCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  const result = await db.collection("menuItems").insertOne(doc);
  res.status(201).json({ success: true, item: mapMenuItem({ ...doc, _id: result.insertedId }) });
}));

router.patch("/menu/:id", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid menu item ID");
  const db = getDB();
  const item = await db.collection("menuItems").findOne({ _id: new ObjectId(id) });
  if (!item) throw new ApiError(404, "Menu item not found");
  if (String(item.vendorId) !== String(req.user._id)) throw new ApiError(403, "Access denied");

  const { name, description, category, price, image, ingredients, isActive } = req.body || {};
  const updates = { updatedAt: new Date() };
  if (name !== undefined) updates.name = String(name).trim();
  if (description !== undefined) updates.description = String(description).trim();
  if (category !== undefined) {
    if (!CATEGORIES.includes(category)) throw new ApiError(400, "Invalid category");
    updates.category = category;
  }
  if (price !== undefined) {
    const p = toNumber(price, "price");
    if (p <= 0 || p > 999) throw new ApiError(400, "Price must be between 0 and 999");
    updates.price = Number(p.toFixed(2));
  }
  if (image !== undefined) updates.image = String(image).trim();
  if (ingredients !== undefined) updates.ingredients = Array.isArray(ingredients) ? ingredients.map((i) => String(i).trim()).filter(Boolean).slice(0, 20) : [];
  if (isActive !== undefined) {
    const nextActive = Boolean(isActive);
    // Enforce free limit when re-activating
    if (nextActive && !item.isActive && (req.user.vendorStatus || "free") !== "premium") {
      const activeCount = await getActiveCount(db, req.user._id);
      if (activeCount >= MAX_FREE_ACTIVE_ITEMS) {
        throw new ApiError(403, "Free vendors can have at most 3 active menu items. Upgrade to Premium for unlimited items.");
      }
    }
    updates.isActive = nextActive;
  }

  // Any content edit requires re-approval (except toggling active off/on? keep simple: content changes => pending)
  const contentChanged = ["name","description","category","price","image","ingredients"].some((k) => req.body?.[k] !== undefined);
  if (contentChanged) updates.status = "pending";

  await db.collection("menuItems").updateOne({ _id: item._id }, { $set: updates });
  const updated = await db.collection("menuItems").findOne({ _id: item._id });
  res.json({ success: true, item: mapMenuItem(updated) });
}));

router.delete("/menu/:id", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid menu item ID");
  const db = getDB();
  const item = await db.collection("menuItems").findOne({ _id: new ObjectId(id) });
  if (!item) throw new ApiError(404, "Menu item not found");
  const ownsItem = idVariants(req.user._id).some((v) => String(v) === String(item.vendorId));
  if (!ownsItem) throw new ApiError(403, "Access denied");
  await db.collection("menuItems").deleteOne({ _id: item._id });
  res.json({ success: true, message: "Menu item deleted" });
}));

router.get("/stats", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  const db = getDB();
  const vendorMatch = { $in: idVariants(req.user._id) };
  const [items, orders] = await Promise.all([
    db.collection("menuItems").find({ vendorId: vendorMatch }).toArray(),
    db.collection("orders").find({ vendorId: vendorMatch }).toArray(),
  ]);
  const revenue = orders.filter((o) => o.status !== "cancelled" && o.status !== "rejected").reduce((s, o) => s + (o.totalAmount || 0), 0);
  const pendingOrders = orders.filter((o) => o.status === "pending").length;
  res.json({
    success: true,
    stats: {
      totalItems: items.length,
      activeItems: items.filter((i) => i.isActive && i.status === "approved").length,
      pendingItems: items.filter((i) => i.status === "pending").length,
      totalOrders: orders.length,
      pendingOrders,
      revenue: Number(revenue.toFixed(2)),
      vendorStatus: req.user.vendorStatus || "free",
    },
  });
}));

export default router;
