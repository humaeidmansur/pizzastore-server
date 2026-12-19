import { Router } from "express";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const router = Router();

const PLAN = {
  name: "PizzaHub Vendor Premium",
  amount: 1999, // cents
  currency: "usd",
  interval: "month",
};

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing", "past_due", "unpaid"]);
const TERMINAL_SUBSCRIPTION_STATUSES = new Set(["canceled", "incomplete_expired"]);

function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new ApiError(500, "Stripe is not configured");
  return new Stripe(key);
}

function toObjectId(id) {
  if (!id) return null;
  if (id instanceof ObjectId) return id;
  if (ObjectId.isValid(String(id))) return new ObjectId(String(id));
  return id;
}

function periodEndIso(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function stripeId(value) {
  if (!value) return null;
  return typeof value === "string" ? value : value.id || null;
}

function subscriptionPeriodEnd(subscription) {
  // Newer Stripe API versions expose the period end on subscription items.
  const itemEnds = (subscription.items?.data || [])
    .map((item) => Number(item.current_period_end || 0))
    .filter(Boolean);
  const seconds = Number(subscription.current_period_end || Math.max(0, ...itemEnds));
  return seconds ? new Date(seconds * 1000) : null;
}

async function findBlockingSubscription(stripe, user) {
  if (user.stripeSubscriptionId) {
    try {
      const subscription = await stripe.subscriptions.retrieve(String(user.stripeSubscriptionId));
      if (ACTIVE_SUBSCRIPTION_STATUSES.has(subscription.status)) {
        return subscription;
      }
    } catch (error) {
      if (error?.code !== "resource_missing") throw error;
    }
  }

  if (user.stripeCustomerId) {
    const subscriptions = await stripe.subscriptions.list({
      customer: String(user.stripeCustomerId),
      status: "all",
      limit: 20,
    });
    return subscriptions.data.find((s) => ACTIVE_SUBSCRIPTION_STATUSES.has(s.status)) || null;
  }

  return null;
}

async function applyPremium(db, userId, { stripeCustomerId, stripeSubscriptionId, currentPeriodEnd = null } = {}) {
  const _id = toObjectId(userId);
  const existing = await db.collection("user").findOne({ _id });
  await db.collection("user").updateOne(
    { _id },
    {
      $set: {
        role: "vendor",
        vendorStatus: "premium",
        subscriptionStatus: "active",
        cancelAtPeriodEnd: false,
        currentPeriodEnd,
        premiumSince: existing?.premiumSince || new Date(),
        ...(stripeCustomerId ? { stripeCustomerId } : {}),
        ...(stripeSubscriptionId ? { stripeSubscriptionId } : {}),
        updatedAt: new Date(),
      },
    }
  );
}

/**
 * Applies Stripe subscription state to exactly one current user record.
 * Old subscription events cannot downgrade a vendor who has since resubscribed.
 */
async function syncSubscriptionState(db, subscription) {
  const userId = subscription.metadata?.userId;
  const query = userId ? { _id: toObjectId(userId) } : { stripeSubscriptionId: subscription.id };
  const user = await db.collection("user").findOne(query);
  if (!user) return null;
  if (user.stripeSubscriptionId && String(user.stripeSubscriptionId) !== String(subscription.id)) return null;

  const isPremium = ["active", "trialing"].includes(subscription.status);
  const cancelAtPeriodEnd = Boolean(subscription.cancel_at_period_end);
  const currentPeriodEnd = subscriptionPeriodEnd(subscription);
  const isTerminal = TERMINAL_SUBSCRIPTION_STATUSES.has(subscription.status);

  const updates = {
    vendorStatus: isPremium ? "premium" : "free",
    subscriptionStatus: isPremium
      ? (cancelAtPeriodEnd ? "cancel_at_period_end" : subscription.status)
      : subscription.status,
    cancelAtPeriodEnd: isPremium ? cancelAtPeriodEnd : false,
    currentPeriodEnd,
    stripeCustomerId: stripeId(subscription.customer) || user.stripeCustomerId || null,
    updatedAt: new Date(),
  };
  if (isPremium) updates.premiumSince = user.premiumSince || new Date();
  if (isTerminal) updates.stripeSubscriptionId = null;
  else updates.stripeSubscriptionId = subscription.id;

  await db.collection("user").updateOne({ _id: user._id }, { $set: updates });
  await db.collection("transactions").updateMany(
    { stripeSubscriptionId: subscription.id },
    {
      $set: {
        status: isPremium
          ? (cancelAtPeriodEnd ? "cancel_at_period_end" : "paid")
          : subscription.status,
        updatedAt: new Date(),
      },
    }
  );

  return {
    vendorStatus: updates.vendorStatus,
    subscriptionStatus: updates.subscriptionStatus,
    cancelAtPeriodEnd: updates.cancelAtPeriodEnd,
    currentPeriodEnd: periodEndIso(currentPeriodEnd),
  };
}

router.get("/config", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  res.json({
    success: true,
    plan: { ...PLAN, priceLabel: "$19.99/month" },
    vendorStatus: req.user.vendorStatus || "free",
    subscriptionStatus: req.user.subscriptionStatus || "none",
    cancelAtPeriodEnd: Boolean(req.user.cancelAtPeriodEnd),
    currentPeriodEnd: periodEndIso(req.user.currentPeriodEnd),
    hasSubscription: Boolean(req.user.stripeSubscriptionId),
  });
}));

router.post("/create-checkout-session", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  if ((req.user.vendorStatus || "free") === "premium") {
    throw new ApiError(400, "You already have an active Premium subscription");
  }

  const stripe = getStripe();
  const blocking = await findBlockingSubscription(stripe, req.user);
  if (blocking) {
    throw new ApiError(400, "An active subscription already exists for this account");
  }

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
    await db.collection("user").updateOne(
      { _id: req.user._id },
      { $set: { stripeCustomerId: customerId, updatedAt: new Date() } }
    );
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
  if (session.mode !== "subscription" || session.metadata?.purpose !== "vendor_premium") {
    throw new ApiError(400, "Invalid checkout session");
  }
  if (session.payment_status !== "paid") throw new ApiError(400, "Payment not completed");
  if (
    req.user.stripeCustomerId &&
    session.customer &&
    String(session.customer) !== String(req.user.stripeCustomerId)
  ) {
    throw new ApiError(403, "Access denied");
  }

  const db = getDB();
  let currentPeriodEnd = null;
  if (session.subscription) {
    try {
      const subscription = await stripe.subscriptions.retrieve(String(session.subscription));
      currentPeriodEnd = subscriptionPeriodEnd(subscription);
    } catch (error) {
      console.error("Unable to read subscription period:", error?.message || "Unknown error");
    }
  }
  const customerId = stripeId(session.customer);
  const subscriptionId = stripeId(session.subscription);
  await applyPremium(db, req.user._id, {
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscriptionId,
    currentPeriodEnd,
  });
  await db.collection("transactions").updateOne(
    { stripeSessionId: session.id },
    { $set: { status: "paid", stripeSubscriptionId: subscriptionId, updatedAt: new Date() } }
  );
  res.json({ success: true, message: "Premium subscription activated" });
}));

router.post("/cancel-subscription", requireAuth, requireRole("vendor"), asyncHandler(async (req, res) => {
  const rawMode = req.body?.mode;
  const mode = rawMode === undefined || rawMode === "" ? "period_end" : String(rawMode);
  if (!["period_end", "immediate"].includes(mode)) throw new ApiError(400, "Invalid cancellation mode");
  if (!req.user.stripeSubscriptionId) throw new ApiError(400, "No active Premium subscription found");

  const stripe = getStripe();
  const db = getDB();
  let subscription;
  try {
    subscription = await stripe.subscriptions.retrieve(String(req.user.stripeSubscriptionId));
  } catch (error) {
    if (error?.code === "resource_missing") {
      await db.collection("user").updateOne(
        { _id: req.user._id },
        {
          $set: {
            vendorStatus: "free",
            subscriptionStatus: "canceled",
            stripeSubscriptionId: null,
            cancelAtPeriodEnd: false,
            updatedAt: new Date(),
          },
        }
      );
      throw new ApiError(400, "No active Premium subscription found");
    }
    throw error;
  }

  const belongsToVendor =
    subscription.metadata?.userId === String(req.user._id) ||
    (req.user.stripeCustomerId && stripeId(subscription.customer) === String(req.user.stripeCustomerId));
  if (!belongsToVendor) throw new ApiError(403, "Access denied");

  if (TERMINAL_SUBSCRIPTION_STATUSES.has(subscription.status)) {
    const state = await syncSubscriptionState(db, subscription);
    res.json({ success: true, message: "Premium subscription is already cancelled.", ...state });
    return;
  }

  if (mode === "period_end") {
    if (!subscription.cancel_at_period_end) {
      subscription = await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: true });
    }
  } else {
    subscription = await stripe.subscriptions.cancel(subscription.id);
  }

  const state = await syncSubscriptionState(db, subscription);
  res.json({
    success: true,
    message: mode === "period_end"
      ? "Premium will remain active until the end of the current billing period."
      : "Premium subscription cancelled immediately.",
    ...state,
  });
}));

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
        if (
          session.mode === "subscription" &&
          session.metadata?.purpose === "vendor_premium" &&
          session.metadata?.userId
        ) {
          let currentPeriodEnd = null;
          if (session.subscription) {
            try {
              const subscription = await stripe.subscriptions.retrieve(String(session.subscription));
              currentPeriodEnd = subscriptionPeriodEnd(subscription);
            } catch (error) {
              console.error("Unable to read subscription period:", error?.message || "Unknown error");
            }
          }
          const customerId = stripeId(session.customer);
          const subscriptionId = stripeId(session.subscription);
          await applyPremium(db, session.metadata.userId, {
            stripeCustomerId: customerId,
            stripeSubscriptionId: subscriptionId,
            currentPeriodEnd,
          });
          await db.collection("transactions").updateOne(
            { stripeSessionId: session.id },
            { $set: { status: "paid", stripeSubscriptionId: subscriptionId, updatedAt: new Date() } },
            { upsert: false }
          );
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.deleted":
      case "customer.subscription.updated": {
        await syncSubscriptionState(db, event.data.object);
        break;
      }
      default:
        break;
    }
  } catch (err) {
    console.error("Webhook handler error:", err.message || err);
    return res.status(500).send("Webhook handler failed");
  }

  res.json({ received: true });
}

export default router;
