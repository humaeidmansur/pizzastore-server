import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME || "pizzahub";

if (!uri) {
  throw new Error("MONGODB_URI is missing from .env");
}

const client = new MongoClient(uri);

let db;

export async function connectDB() {
  try {
    await client.connect();

    db = client.db(dbName);

    console.log(`MongoDB connected: ${dbName}`);

    // Create business collections if they don't exist
    const collections = [
      "menuItems",
      "orders",
      "transactions",
    ];

    for (const name of collections) {
      const exists = await db
        .listCollections({ name })
        .hasNext();

      if (!exists) {
        await db.createCollection(name);
        console.log(`Created collection: ${name}`);
      }
    }

    return db;
  } catch (error) {
    console.error("MongoDB connection failed:", error);
    throw error;
  }
}

export function getDB() {
  if (!db) {
    throw new Error("Database is not connected");
  }

  return db;
}