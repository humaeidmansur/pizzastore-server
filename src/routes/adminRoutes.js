import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { isValidObjectId } from "../utils/validate.js";
import { mapMenuItem } from "./menuRoutes.js";

const router = Router();

function normalizeAccountStatus(user) {
  if (user.accountStatus === "active" || user.accountStatus === "disabled") return user.accountStatus;
  return user.isActive === false ? "disabled" : "active";
}

function mapAdminUser(u) {
  return {
    id: String(u._id),
    name: u.name,
    email: u.email,
    image: u.image || null,
    role: u.role || "customer",
    vendorStatus: u.vendorStatus || "free",
    subscriptionStatus: u.subscriptionStatus || "none",
    accountStatus: normalizeAccountStatus(u),
    createdAt: u.createdAt,
  };
}

router.get("/stats", requireAuth, requireRole("admin"), asyncHandler(async (req, res) => {
  const db = getDB();
  const [users, menuItems, orders, transactionCount] = await Promise.all([
    db.collection("user").find({}).toArray(),
    db.collection("menuItems").find({}).toArray(),
    db.collection("orders").find({}).toArray(),
    db.collection("transactions").countDocuments(),
  ]);
  const revenue = orders.filter((o) => !["cancelled", "rejected"].includes(o.status)).reduce((s, o) => s + (o.totalAmount || 0), 0);
  res.json({
    success: true,
    stats: {
      totalUsers: users.length,
      customers: users.filter((u) => (u.role || "customer") === "customer").length,
      vendors: users.filter((u) => u.role === "vendor").length,
      premiumVendors: users.filter((u) => u.role === "vendor" && u.vendorStatus === "premium").length,
      totalMenuItems: menuItems.length,
      pendingMenuItems: menuItems.filter((i) => i.status === "pending").length,
      approvedMenuItems: menuItems.filter((i) => i.status === "approved").length,
      totalOrders: orders.length,
      pendingOrders: orders.filter((o) => o.status === "pending").length,
      revenue: Number(revenue.toFixed(2)),
      totalTransactions: transactionCount,
    },
  });
}));

router.get("/menu", requireAuth, requireRole("admin"), asyncHandler(async (req, res) => {
  const db = getDB();
  const { status } = req.query;
  const q = {};
  if (status && ["pending", "approved", "rejected"].includes(status)) q.status = status;
  const items = await db.collection("menuItems").find(q).sort({ createdAt: -1 }).toArray();
  res.json({ success: true, items: items.map(mapMenuItem) });
}));

router.patch("/menu/:id/status", requireAuth, requireRole("admin"), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status } = req.body || {};
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid menu item ID");
  if (!["approved", "rejected", "pending"].includes(status)) throw new ApiError(400, "Invalid status");
  const db = getDB();
  const item = await db.collection("menuItems").findOne({ _id: new ObjectId(id) });
  if (!item) throw new ApiError(404, "Menu item not found");
  await db.collection("menuItems").updateOne({ _id: item._id }, { $set: { status, updatedAt: new Date() } });
  const updated = await db.collection("menuItems").findOne({ _id: item._id });
  res.json({ success: true, item: mapMenuItem(updated) });
}));

router.patch("/menu/:id/active", requireAuth, requireRole("admin"), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { isActive } = req.body || {};
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid menu item ID");
  if (typeof isActive !== "boolean") throw new ApiError(400, "isActive must be a boolean");
  const db = getDB();
  const item = await db.collection("menuItems").findOne({ _id: new ObjectId(id) });
  if (!item) throw new ApiError(404, "Menu item not found");
  await db.collection("menuItems").updateOne({ _id: item._id }, { $set: { isActive, updatedAt: new Date() } });
  const updated = await db.collection("menuItems").findOne({ _id: item._id });
  res.json({ success: true, item: mapMenuItem(updated) });
}));

router.get("/users", requireAuth, requireRole("admin"), asyncHandler(async (req, res) => {
  const db = getDB();
  const users = await db.collection("user").find({}).sort({ createdAt: -1 }).limit(200).toArray();
  res.json({ success: true, users: users.map(mapAdminUser) });
}));

router.patch("/users/:id/role", requireAuth, requireRole("admin"), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { role } = req.body || {};
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid user ID");
  if (!["customer", "vendor", "admin"].includes(role)) throw new ApiError(400, "Invalid role");
  if (String(req.user._id) === id) throw new ApiError(400, "You cannot change your own admin role");

  const db = getDB();
  const target = await db.collection("user").findOne({ _id: new ObjectId(id) });
  if (!target) throw new ApiError(404, "User not found");
  if ((target.role || "customer") === "admin" || role === "admin") {
    throw new ApiError(403, "Admin roles cannot be assigned or changed through this endpoint");
  }

  const updates = { role, updatedAt: new Date() };
  if (role === "vendor") {
    updates.vendorStatus = target.vendorStatus || "free";
    updates.subscriptionStatus = target.subscriptionStatus || "none";
  }
  await db.collection("user").updateOne({ _id: target._id }, { $set: updates });
  const updated = await db.collection("user").findOne({ _id: target._id });
  res.json({ success: true, user: mapAdminUser(updated) });
}));

router.patch("/users/:id/status", requireAuth, requireRole("admin"), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { accountStatus } = req.body || {};
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid user ID");
  if (!["active", "disabled"].includes(accountStatus)) throw new ApiError(400, "Invalid account status");

  const db = getDB();
  const target = await db.collection("user").findOne({ _id: new ObjectId(id) });
  if (!target) throw new ApiError(404, "User not found");
  if (String(target._id) === String(req.user._id)) throw new ApiError(400, "You cannot disable your own admin account");
  if ((target.role || "customer") === "admin") throw new ApiError(403, "Admin account status cannot be changed here");

  await db.collection("user").updateOne(
    { _id: target._id },
    { $set: { accountStatus, isActive: accountStatus === "active", updatedAt: new Date() } }
  );
  const updated = await db.collection("user").findOne({ _id: target._id });
  res.json({ success: true, user: mapAdminUser(updated) });
}));

router.get("/transactions", requireAuth, requireRole("admin"), asyncHandler(async (req, res) => {
  const db = getDB();
  const transactions = await db.collection("transactions").find({}).sort({ createdAt: -1 }).limit(200).toArray();
  const userIds = [...new Set(transactions.map((t) => String(t.userId || "")).filter((id) => isValidObjectId(id)))];
  const users = userIds.length
    ? await db.collection("user").find({ _id: { $in: userIds.map((id) => new ObjectId(id)) } }).toArray()
    : [];
  const userMap = Object.fromEntries(users.map((u) => [String(u._id), u]));

  res.json({
    success: true,
    transactions: transactions.map((t) => {
      const user = userMap[String(t.userId)] || null;
      return {
        id: String(t._id),
        userId: t.userId ? String(t.userId) : null,
        userName: user?.name || "Unknown user",
        userEmail: user?.email || "",
        type: t.type || "transaction",
        amount: t.amount ?? 0,
        currency: t.currency || "usd",
        status: t.status || "unknown",
        stripeSessionId: t.stripeSessionId || null,
        stripeSubscriptionId: t.stripeSubscriptionId || null,
        createdAt: t.createdAt || null,
        updatedAt: t.updatedAt || null,
      };
    }),
  });
}));

export default router;
