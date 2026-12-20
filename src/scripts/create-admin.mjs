import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import { randomBytes, scryptSync } from "node:crypto";

function hex(bytes) { return Buffer.from(bytes).toString("hex"); }

function hashPassword(password) {
  const normalized = password.normalize("NFKC");
  const salt = hex(randomBytes(16));
  const key = scryptSync(normalized, salt, 64, { N: 16384, r: 16, p: 1, maxmem: 128 * 16384 * 16 * 2 });
  return `${salt}:${hex(key)}`;
}

const name = String(process.env.ADMIN_NAME || "").trim();
const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const password = String(process.env.ADMIN_PASSWORD || "");

const missing = [];
if (!name) missing.push("ADMIN_NAME");
if (!email) missing.push("ADMIN_EMAIL");
if (!password) missing.push("ADMIN_PASSWORD");
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
if (password.length < 8) {
  console.error("ADMIN_PASSWORD must be at least 8 characters.");
  process.exit(1);
}

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error("MONGODB_URI is not configured.");
  process.exit(1);
}
const dbName = process.env.DB_NAME || "pizzahub";
const client = new MongoClient(uri);
await client.connect();
try {
  const db = client.db(dbName);
  const existingAdmin = await db.collection("user").findOne({ role: "admin" });
  if (existingAdmin) {
    console.error("An admin account already exists. No changes were made.");
    process.exit(2);
  }
  const existingEmail = await db.collection("user").findOne({ email });
  if (existingEmail) {
    console.error("A user with ADMIN_EMAIL already exists. No changes were made.");
    process.exit(2);
  }

  const now = new Date();
  const userId = new ObjectId();
  const userDoc = {
    _id: userId,
    name,
    email,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    role: "admin",
    vendorStatus: "none",
    subscriptionStatus: "none",
    phone: "",
    address: "",
    accountStatus: "active",
  };
  const accountDoc = {
    _id: new ObjectId(),
    accountId: String(userId),
    providerId: "credential",
    userId,
    password: hashPassword(password),
    createdAt: now,
    updatedAt: now,
  };

  await db.collection("user").insertOne(userDoc);
  await db.collection("account").insertOne(accountDoc);
  console.log(JSON.stringify({ success: true, message: "Admin account created.", userId: String(userId), email }, null, 2));
} finally {
  await client.close();
}
