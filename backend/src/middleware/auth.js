import { safeEqual } from "../utils/crypto.js";

/**
 * level "admin": needs X-Admin-Key (dashboard users).
 * level "internal": needs X-Internal-Key (the AI agent) or the admin key.
 * If the matching env var is unset the check is skipped (dev only; production refuses to boot).
 */
export function auth(level) {
  return (req, res, next) => {
    const admin = process.env.ADMIN_API_KEY;
    const internal = process.env.INTERNAL_API_KEY;
    const gotAdmin = req.header("X-Admin-Key");
    const gotInternal = req.header("X-Internal-Key");
    if (level === "admin") {
      if (!admin || (gotAdmin && safeEqual(gotAdmin, admin))) return next();
    } else {
      const adminOk = !admin || (gotAdmin && safeEqual(gotAdmin, admin));
      const internalOk = !internal || (gotInternal && safeEqual(gotInternal, internal));
      if ((admin && gotAdmin && adminOk) || (internal && gotInternal && internalOk) || (!admin && !internal)) return next();
    }
    res.status(401).json({ detail: "Unauthorized" });
  };
}

export function assertProductionConfig() {
  if (process.env.NODE_ENV !== "production") {
    if (!process.env.ADMIN_API_KEY || !process.env.INTERNAL_API_KEY) {
      console.warn("[security] ADMIN_API_KEY / INTERNAL_API_KEY not set: API is OPEN (development only).");
    }
    return;
  }
  const missing = ["ADMIN_API_KEY", "INTERNAL_API_KEY", "DATABASE_URL"].filter((k) => !process.env[k]);
  if (missing.length) {
    console.error(`[security] Refusing to start in production without: ${missing.join(", ")}`);
    process.exit(1);
  }
}
