import { getUserById } from "../utils/user.js";
import { ApiError } from "../utils/ApiError.js";

function extractToken(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7).trim();

  const cookie = req.headers.cookie || "";
  // Better Auth may use __Secure- prefix in HTTPS
  const names = ["__Secure-better-auth.session_token", "better-auth.session_token"];
  for (const name of names) {
    const match = cookie.match(new RegExp(`(?:^|;\\s*)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}=([^;]+)`));
    if (match) {
      const raw = decodeURIComponent(match[1]);
      // Better Auth cookie value can be "token.signature"; DB stores token.
      return raw.split(".")[0];
    }
  }
  return null;
}

export async function requireAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) throw new ApiError(401, "Authentication required");

    const { getDB } = await import("../config/db.js");
    const db = getDB();
    const session = await db.collection("session").findOne({ token });
    if (!session) throw new ApiError(401, "Invalid or expired session");
    if (session.expiresAt && new Date(session.expiresAt) < new Date()) {
      throw new ApiError(401, "Session expired");
    }

    const user = await getUserById(session.userId);
    if (!user) throw new ApiError(401, "User not found");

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
