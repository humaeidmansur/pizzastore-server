import { getUserById } from "../utils/user.js";
import { ApiError } from "../utils/ApiError.js";

function parseCookies(header = "") {
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    out[key] = val;
  }
  return out;
}

function isDisabledAccount(user) {
  if (!user) return false;
  if (user.accountStatus === "disabled") return true;
  return user.isActive === false;
}

function extractToken(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7).trim();

  const cookies = parseCookies(req.headers.cookie || "");
  // Better Auth may use __Secure- prefix in HTTPS and may chunk cookies.
  const names = [
    "__Secure-better-auth.session_token",
    "better-auth.session_token",
    "__Host-better-auth.session_token",
  ];

  for (const name of names) {
    const rawValue = cookies[name];
    if (rawValue) {
      const raw = decodeURIComponent(rawValue);
      // Better Auth cookie value can be "token.signature"; DB stores token.
      return raw.split(".")[0] || null;
    }
  }

  // Fallback: chunked cookies like better-auth.session_token.0 / .1
  for (const base of ["__Secure-better-auth.session_token", "better-auth.session_token"]) {
    const parts = Object.entries(cookies)
      .filter(([k]) => k === base || k.startsWith(`${base}.`))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => v);
    if (parts.length > 0) {
      const raw = decodeURIComponent(parts.join(""));
      return raw.split(".")[0] || null;
    }
  }

  return null;
}

function redactToken(token = "") {
  if (!token) return "none";
  return `redacted(len=${token.length})`;
}

export async function requireAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      const hasCookie = Boolean(req.headers.cookie);
      const hasAuth = Boolean(req.headers.authorization);
      console.warn("[auth] missing session token", {
        path: req.originalUrl,
        method: req.method,
        hasCookie,
        hasAuth,
        origin: req.headers.origin || null,
        host: req.headers.host || null,
      });
      throw new ApiError(401, "Authentication required");
    }

    const { getDB } = await import("../config/db.js");
    const db = getDB();
    const session = await db.collection("session").findOne({ token });
    if (!session) {
      console.warn("[auth] session token not found", {
        path: req.originalUrl,
        method: req.method,
        token: redactToken(token),
        db: db.databaseName,
      });
      throw new ApiError(401, "Invalid or expired session");
    }
    if (session.expiresAt && new Date(session.expiresAt) < new Date()) {
      throw new ApiError(401, "Session expired");
    }

    const user = await getUserById(session.userId);
    if (!user) throw new ApiError(401, "User not found");
    if (isDisabledAccount(user)) throw new ApiError(403, "Your account has been disabled. Please contact support.");

    req.user = user;
    req.session = session;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    const role = req.user?.role || "customer";
    if (!roles.includes(role)) {
      return next(new ApiError(403, "You do not have permission to access this resource"));
    }
    next();
  };
}

