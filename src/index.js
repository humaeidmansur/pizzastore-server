import express from "express";
import cors from "cors";
import "dotenv/config";
import { connectDB } from "./config/db.js";
import { ApiError } from "./utils/ApiError.js";
import menuRoutes from "./routes/menuRoutes.js";
import orderRoutes from "./routes/orderRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import vendorRoutes from "./routes/vendorRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import paymentRoutes, { stripeWebhookHandler } from "./routes/paymentRoutes.js";
import uploadRoutes from "./routes/uploadRoutes.js";
import { seedIfNeeded } from "./utils/seed.js";

const app = express();
const PORT = process.env.PORT || 8000;
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:3000";
const allowedOrigins = Array.from(
  new Set(
    [CLIENT_URL, process.env.NEXT_PUBLIC_APP_URL, process.env.BETTER_AUTH_URL, "http://localhost:3000"].filter(Boolean)
  )
);

app.set("trust proxy", 1);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true); // server-to-server / curl
      if (allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error(`CORS not allowed for origin: ${origin}`));
    },
    credentials: true,
  })
);

// Stripe webhook needs raw body - mount before json parser
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), stripeWebhookHandler);

// Base64 image uploads need a larger body limit; keep other routes on the smaller global limit.
app.use("/api/upload", express.json({ limit: "7mb" }), uploadRoutes);
app.use(express.json({ limit: "2mb" }));

app.get("/", (req, res) => {
  res.status(200).json({ success: true, message: "Welcome to PizzaHub API!" });
});

app.use("/api/menu", menuRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/users", userRoutes);
app.use("/api/vendor", vendorRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/payments", paymentRoutes);

app.use((req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
});

app.use((err, req, res, next) => {
  const status = err instanceof ApiError ? err.statusCode : 500;
  const message = err.message || "Internal server error";
  if (status >= 500) console.error(err);
  res.status(status).json({
    success: false,
    message,
    ...(err.details ? { details: err.details } : {}),
  });
});

async function startServer() {
  await connectDB();
  await seedIfNeeded();
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`PizzaHub Server running on port ${PORT}`);
  });
}

startServer().catch((error) => {
  console.error("Failed to start PizzaHub server:", error);
  process.exit(1);
});
