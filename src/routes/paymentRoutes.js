import { Router } from "express";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const router = Router();

function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new ApiError(500, "Stripe is not configured");
  return new Stripe(key);
}

const PLAN = {
  name: "PizzaHub Vendor Premium",
  amount: 1999, // cents
  currency: "usd",
  interval: "month",
};

router.get("/config", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  res.json({
    success: true,
    plan: { ...PLAN, priceLabel: "$19.99/month" },
    vendorStatus: req.user.vendorStatus || "free",
    subscriptionStatus: req.user.subscriptionStatus || "none",
  });
}));

router.post("/create-checkout-session", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  if ((req.user.vendorStatus || "free") === "premium") {
    throw new ApiError(400, "You already have an active Premium subscription");
  }
  const stripe = getStripe();
  const clientUrl = process.env.CLIENT_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const db = getDB();

  let customerId = req.user.stripeCustomerId;
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: req.user.email,
      name: req.user.name,
      metadata: { userId: String(req.user._id), role: "vendor" },
    });
    customerId = customer.id;
    await db.collection("user").updateOne({ _id: req.user._id }, { $set: { stripeCustomerId: customerId, updatedAt: new Date() } });
  }

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: PLAN.currency,
          unit_amount: PLAN.amount,
          recurring: { interval: PLAN.interval },
          product_data: {
            name: PLAN.name,
            description: "Unlimited active menu items and premium vendor badge on PizzaHub.",
          },
        },
      },
    ],
    success_url: `${clientUrl}/dashboard/vendor/subscription?success=1&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${clientUrl}/dashboard/vendor/subscription?canceled=1`,
    metadata: { userId: String(req.user._id), purpose: "vendor_premium" },
    subscription_data: { metadata: { userId: String(req.user._id), purpose: "vendor_premium" } },
  });

  // record pending transaction
  await db.collection("transactions").insertOne({
    userId: req.user._id,
    type: "vendor_premium_subscription",
    stripeSessionId: session.id,
    stripeCustomerId: customerId,
    amount: PLAN.amount,
    currency: PLAN.currency,
    status: "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  res.json({ success: true, url: session.url });
}));

router.post("/confirm-session", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  const { sessionId } = req.body || {};
  if (!sessionId) throw new ApiError(400, "sessionId is required");
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(String(sessionId));
  if (session.metadata?.userId !== String(req.user._id)) throw new ApiError(403, "Access denied");
  if (session.payment_status !== "paid") throw new ApiError(400, "Payment not completed");

  const db = getDB();
  await applyPremium(db, req.user._id, {
    stripeCustomerId: session.customer,
    stripeSubscriptionId: session.subscription,
  });
  await db.collection("transactions").updateOne(
    { stripeSessionId: session.id },
    { $set: { status: "paid", stripeSubscriptionId: session.subscription || null, updatedAt: new Date() } }
  );
  res.json({ success: true, message: "Premium subscription activated" });
}));

async function applyPremium(db, userId, { stripeCustomerId, stripeSubscriptionId } = {}) {
  const _id = typeof userId === "string" ? new ObjectId(userId) : userId;
  await db.collection("user").updateOne(
    { _id },
    {
      $set: {
        role: "vendor",
        vendorStatus: "premium",
        subscriptionStatus: "active",
        premiumSince: new Date(),
        ...(stripeCustomerId ? { stripeCustomerId } : {}),
        ...(stripeSubscriptionId ? { stripeSubscriptionId } : {}),
        updatedAt: new Date(),
      },
    }
  );
}

async function removePremiumBySubscription(db, stripeSubscriptionId) {
  await db.collection("user").updateMany(
    { stripeSubscriptionId },
    { $set: { vendorStatus: "free", subscriptionStatus: "canceled", updatedAt: new Date() } }
  );
}

export async function stripeWebhookHandler(req, res) {
  const stripe = getStripe();
  const sig = req.headers["stripe-signature"];
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return res.status(500).send("Webhook secret not configured");

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, secret);
  } catch (err) {
    console.error("Webhook signature verification failed:", err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  const db = getDB();
  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        if (session.mode === "subscription" && session.metadata?.userId) {
          await applyPremium(db, session.metadata.userId, {
            stripeCustomerId: session.customer,
            stripeSubscriptionId: session.subscription,
          });
          await db.collection("transactions").updateOne(
            { stripeSessionId: session.id },
            { $set: { status: "paid", stripeSubscriptionId: session.subscription || null, updatedAt: new Date() } },
            { upsert: false }
          );
        }
        break;
      }
      case "customer.subscription.deleted":
      case "customer.subscription.updated": {
        const sub = event.data.object;
        if (["canceled", "unpaid", "past_due", "incomplete_expired"].includes(sub.status)) {
          await removePremiumBySubscription(db, sub.id);
          await db.collection("transactions").updateMany(
            { stripeSubscriptionId: sub.id },
            { $set: { status: sub.status, updatedAt: new Date() } }
          );
        } else if (sub.status === "active" && sub.metadata?.userId) {
          await applyPremium(db, sub.metadata.userId, { stripeSubscriptionId: sub.id, stripeCustomerId: sub.customer });
        }
        break;
      }
      default:
        break;
    }
  } catch (err) {
    console.error("Webhook handler error:", err);
    return res.status(500).send("Webhook handler failed");
  }

  res.json({ received: true });
}

export default router;

