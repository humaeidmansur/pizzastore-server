import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { ApiError } from "../utils/ApiError.js";

export const ROLES = ["customer", "vendor", "admin"];

function toObjectId(id) {
  if (!id) return null;
  if (id instanceof ObjectId) return id;
  if (typeof id === "string" && /^[a-fA-F0-9]{24}$/.test(id)) return new ObjectId(id);
  return id; // fallback for string IDs
}

export async function getUserById(id) {
  const db = getDB();
  const _id = toObjectId(id);
  let user = await db.collection("user").findOne({ _id });
  if (!user && typeof id === "string") {
    user = await db.collection("user").findOne({ id });
  }
  return user;
}

export async function getPublicUser(user) {
  if (!user) return null;
  return {
    id: String(user._id || user.id),
    name: user.name,
    email: user.email,
    image: user.image || null,
    role: user.role || "customer",
    vendorStatus: user.vendorStatus || "free",
    stripeCustomerId: user.stripeCustomerId || null,
    stripeSubscriptionId: user.stripeSubscriptionId || null,
    subscriptionStatus: user.subscriptionStatus || "none",
    premiumSince: user.premiumSince || null,
    address: user.address || "",
    phone: user.phone || "",
    createdAt: user.createdAt,
  };
}

export function assertRole(user, roles) {
  const role = user?.role || "customer";
  if (!roles.includes(role)) {
    throw new ApiError(403, "You do not have permission to perform this action");
  }
}
