import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { isValidObjectId, requireFields, toNumber } from "../utils/validate.js";

const router = Router();

function mapOrder(o) {
  return {
    id: String(o._id),
    customerId: String(o.customerId),
    customerName: o.customerName,
    customerEmail: o.customerEmail,
    vendorId: String(o.vendorId),
    vendorName: o.vendorName,
    items: (o.items || []).map((i) => ({
      menuItemId: String(i.menuItemId),
      name: i.name,
      price: i.price,
      quantity: i.quantity,
      image: i.image || null,
    })),
    totalAmount: o.totalAmount,
    status: o.status,
    deliveryAddress: o.deliveryAddress,
    phone: o.phone,
    note: o.note || "",
    customerHiddenAt: o.customerHiddenAt || null,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}

function requireCustomerBuyer(req, res, next) {
  const role = req.user?.role || "customer";
  if (role === "vendor") {
    return next(new ApiError(403, "Vendors cannot purchase pizzas. Use the vendor dashboard to manage menu items and customer orders."));
  }
  if (role === "admin") {
    return next(new ApiError(403, "Admins cannot place customer orders."));
  }
  next();
}

// Customer: place order
router.post("/", requireAuth, requireCustomerBuyer, requireRole("customer"), asyncHandler(async (req, res) => {
  const { items, deliveryAddress, phone, note } = req.body || {};
  requireFields({ deliveryAddress, phone }, ["deliveryAddress", "phone"]);
  if (!Array.isArray(items) || items.length === 0) throw new ApiError(400, "Order items are required");

  const db = getDB();
  // Normalize and validate items
  const normalized = [];
  for (const it of items) {
    if (!isValidObjectId(it.menuItemId)) throw new ApiError(400, "Invalid menu item ID");
    const qty = Math.floor(toNumber(it.quantity, "quantity"));
    if (qty < 1 || qty > 20) throw new ApiError(400, "Quantity must be between 1 and 20");
    normalized.push({ menuItemId: new ObjectId(it.menuItemId), quantity: qty });
  }

  const ids = normalized.map((n) => n.menuItemId);
  const menuDocs = await db.collection("menuItems").find({ _id: { $in: ids }, status: "approved", isActive: true }).toArray();
  if (menuDocs.length !== ids.length) throw new ApiError(400, "One or more menu items are unavailable");

  // Single-vendor order. Ownership always comes from the menu items, never from the request body.
  const vendorIds = [...new Set(menuDocs.map((m) => String(m.vendorId)))];
  if (vendorIds.length !== 1) throw new ApiError(400, "All items in an order must be from the same vendor");

  // Resolve the menu owner to a real vendor account so an order can never be saved
  // for an orphaned/stale ID that no vendor dashboard can query.
  const vendor = await db.collection("user").findOne({
    _id: { $in: idVariants(menuDocs[0].vendorId) },
    role: "vendor",
  });
  if (!vendor) throw new ApiError(400, "One or more menu items are unavailable");
  const vendorId = vendor._id;

  // Vendors cannot order their own products
  if (String(vendorId) === String(req.user._id)) {
    throw new ApiError(403, "Vendors cannot order their own products");
  }

  const menuMap = Object.fromEntries(menuDocs.map((m) => [String(m._id), m]));
  const orderItems = normalized.map((n) => {
    const m = menuMap[String(n.menuItemId)];
    return {
      menuItemId: m._id,
      name: m.name,
      price: m.price,
      quantity: n.quantity,
      image: m.image || null,
    };
  });
  const totalAmount = Number(orderItems.reduce((sum, i) => sum + i.price * i.quantity, 0).toFixed(2));

  const now = new Date();
  const doc = {
    customerId: req.user._id,
    customerName: req.user.name,
    customerEmail: req.user.email,
    vendorId,
    vendorName: vendor?.name || menuDocs[0].vendorName || "Vendor",
    items: orderItems,
    totalAmount,
    status: "pending", // pending | accepted | rejected | cancelled | delivered
    deliveryAddress: String(deliveryAddress).trim(),
    phone: String(phone).trim(),
    note: note ? String(note).trim().slice(0, 300) : "",
    customerHiddenAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const result = await db.collection("orders").insertOne(doc);
  res.status(201).json({ success: true, order: mapOrder({ ...doc, _id: result.insertedId }) });
}));

// Customer: my orders. Hidden orders are customer-specific view state only;
// vendor and admin queries intentionally ignore this field.
router.get("/my", requireAuth, requireRole("customer"), asyncHandler(async (req, res) => {
  const db = getDB();
  const includeHidden = ["1", "true", "yes"].includes(String(req.query.includeHidden || "").toLowerCase());
  const query = { customerId: req.user._id };
  if (!includeHidden) query.customerHiddenAt = null;
  const orders = await db.collection("orders").find(query).sort({ createdAt: -1 }).toArray();
  res.json({ success: true, orders: orders.map(mapOrder) });
}));

function idVariants(id) {
  const values = [id, String(id)];
  if (id && typeof id === 'string' && /^[a-fA-F0-9]{24}$/.test(id)) values.push(new ObjectId(id));
  return values;
}

// Vendor: orders for my items
router.get("/vendor", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  const db = getDB();
  const orders = await db.collection("orders").find({ vendorId: { $in: idVariants(req.user._id) } }).sort({ createdAt: -1 }).toArray();
  res.json({ success: true, orders: orders.map(mapOrder) });
}));

// Admin: all orders
router.get("/admin/all", requireAuth, requireRole("admin"), asyncHandler(async (req, res) => {
  const db = getDB();
  const orders = await db.collection("orders").find({}).sort({ createdAt: -1 }).limit(200).toArray();
  res.json({ success: true, orders: orders.map(mapOrder) });
}));

// Get single order (owner/vendor/admin)
router.get("/:id", requireAuth, asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid order ID");
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });
  if (!order) throw new ApiError(404, "Order not found");
  const uid = String(req.user._id);
  const role = req.user.role || "customer";
  const ownsVendorOrder = idVariants(req.user._id).some((v) => String(v) === String(order.vendorId));
  const allowed = role === "admin" || String(order.customerId) === uid || ownsVendorOrder;
  if (!allowed) throw new ApiError(403, "Access denied");
  res.json({ success: true, order: mapOrder(order) });
}));

// Customer: cancel pending order
router.patch("/:id/cancel", requireAuth, requireRole("customer"), asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid order ID");
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });
  if (!order) throw new ApiError(404, "Order not found");
  if (String(order.customerId) !== String(req.user._id)) throw new ApiError(403, "Access denied");
  if (order.status !== "pending") throw new ApiError(400, "Only pending orders can be cancelled");
  await db.collection("orders").updateOne({ _id: order._id }, { $set: { status: "cancelled", updatedAt: new Date() } });
  const updated = await db.collection("orders").findOne({ _id: order._id });
  res.json({ success: true, order: mapOrder(updated) });
}));

// Customer: hide/restore an order from their own history without deleting the
// financial record. Only terminal orders may be hidden.
router.patch("/:id/visibility", requireAuth, requireRole("customer"), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { hidden } = req.body || {};
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid order ID");
  if (typeof hidden !== "boolean") throw new ApiError(400, "hidden must be a boolean");

  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });
  if (!order) throw new ApiError(404, "Order not found");
  if (String(order.customerId) !== String(req.user._id)) throw new ApiError(403, "Access denied");
  if (hidden && !["cancelled", "delivered"].includes(order.status)) {
    throw new ApiError(400, "Only cancelled or delivered orders can be hidden");
  }

  await db.collection("orders").updateOne(
    { _id: order._id },
    hidden
      ? { $set: { customerHiddenAt: new Date() } }
      : { $unset: { customerHiddenAt: "" } }
  );
  const updated = await db.collection("orders").findOne({ _id: order._id });
  res.json({ success: true, order: mapOrder(updated) });
}));

// Vendor: accept/reject pending order
router.patch("/:id/status", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status } = req.body || {};
  if (!isValidObjectId(id)) throw new ApiError(400, "Invalid order ID");
  const allowed = ["accepted", "rejected", "delivered"];
  if (!allowed.includes(status)) throw new ApiError(400, "Invalid status");
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });
  if (!order) throw new ApiError(404, "Order not found");
  const ownsVendorOrder = idVariants(req.user._id).some((v) => String(v) === String(order.vendorId));
  if (!ownsVendorOrder) throw new ApiError(403, "Access denied");
  if (status === "delivered") {
    if (order.status !== "accepted") throw new ApiError(400, "Only accepted orders can be marked delivered");
  } else {
    if (order.status !== "pending") throw new ApiError(400, "Only pending orders can be accepted or rejected");
  }
  await db.collection("orders").updateOne({ _id: order._id }, { $set: { status, updatedAt: new Date() } });
  const updated = await db.collection("orders").findOne({ _id: order._id });
  res.json({ success: true, order: mapOrder(updated) });
}));

export default router;
