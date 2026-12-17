import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { isValidObjectId } from "../utils/validate.js";
import { CATEGORIES } from "../utils/seed.js";

const router = Router();

function buildMenuQuery(query) {
  const { search, category, minPrice, maxPrice, featured } = query;
  const q = { status: "approved", isActive: true };
  if (search) q.name = { $regex: String(search), $options: "i" };
  if (category && CATEGORIES.includes(category)) q.category = category;
  if (featured === "true") q.isFeatured = true;
  if (minPrice || maxPrice) {
    q.price = {};
    if (minPrice) q.price.$gte = Number(minPrice);
    if (maxPrice) q.price.$lte = Number(maxPrice);
  }
  return q;
}

router.get("/", asyncHandler(async (req, res) => {
  const db = getDB();
  const { sort = "newest", limit = 50, page = 1 } = req.query;
  const q = buildMenuQuery(req.query);

  const sortMap = {
    newest: { createdAt: -1 },
    oldest: { createdAt: 1 },
    "price-asc": { price: 1 },
    "price-desc": { price: -1 },
    rating: { averageRating: -1 },
  };
  const sortBy = sortMap[sort] || sortMap.newest;
  const perPage = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * perPage;

  const [items, total] = await Promise.all([
    db.collection("menuItems").find(q).sort(sortBy).skip(skip).limit(perPage).toArray(),
    db.collection("menuItems").countDocuments(q),
  ]);

  res.json({ success: true, items: items.map(mapMenuItem), total, page: Number(page) || 1, perPage });
}));

router.get("/featured", asyncHandler(async (req, res) => {
  const db = getDB();
  const items = await db.collection("menuItems")
    .find({ status: "approved", isActive: true, isFeatured: true })
    .sort({ createdAt: -1 }).limit(6).toArray();
  res.json({ success: true, items: items.map(mapMenuItem) });
}));

router.get("/categories", asyncHandler(async (req, res) => {
  const db = getDB();
  const counts = await db.collection("menuItems").aggregate([
    { $match: { status: "approved", isActive: true } },
    { $group: { _id: "$category", count: { $sum: 1 }, image: { $first: "$image" } } },
  ]).toArray();
  const byCat = Object.fromEntries(counts.map((c) => [c._id, c]));
  const categories = CATEGORIES.map((name) => ({
    name,
    count: byCat[name]?.count || 0,
    image: byCat[name]?.image || null,
  }));
  res.json({ success: true, categories });
}));

router.get("/:id", asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid menu item ID");
  const db = getDB();
  const item = await db.collection("menuItems").findOne({ _id: new ObjectId(id) });
  if (!item || item.status !== "approved" || !item.isActive) {
    throw new ApiError(404, "Menu item not found");
  }
  res.json({ success: true, item: mapMenuItem(item) });
}));

export function mapMenuItem(item) {
  return {
    id: String(item._id),
    name: item.name,
    description: item.description,
    category: item.category,
    price: item.price,
    image: item.image,
    ingredients: item.ingredients || [],
    vendorId: String(item.vendorId),
    vendorName: item.vendorName || "PizzaHub Vendor",
    status: item.status,
    isActive: item.isActive !== false,
    isFeatured: !!item.isFeatured,
    averageRating: item.averageRating || 0,
    reviewCount: item.reviewCount || 0,
    createdAt: item.createdAt,
  };
}

export default router;
