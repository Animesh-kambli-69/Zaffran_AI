import crypto from "crypto";
import { query } from "../../db/index.js";
import { HttpError } from "../../utils/httpError.js";
import { sha256 } from "../../utils/crypto.js";
import { canonPhone } from "../../utils/helpers.js";

const SESSION_DAYS = 14;

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password, stored) {
  const [salt, key] = String(stored || "").split(":");
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  return derived.length === keyBuf.length && crypto.timingSafeEqual(derived, keyBuf);
}

async function issueGuestSession(user) {
  const token = crypto.randomBytes(32).toString("hex");
  await query(
    `INSERT INTO guest_sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + ($3 || ' days')::interval)`,
    [sha256(token), user.id, String(SESSION_DAYS)]
  );
  return {
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      loyaltyTier: user.loyalty_tier,
    },
  };
}

export async function ensureDemoGuest() {
  const [existing] = await query("SELECT id FROM guest_users WHERE email=$1", ["aarav@zaffranandclay.in"]);
  if (existing) return;
  const [u] = await query(
    `INSERT INTO guest_users (name, email, phone, password_hash, role, loyalty_tier)
     VALUES ($1, $2, $3, $4, 'guest', 'Royal Table Member') RETURNING id`,
    ["Aarav Sharma", "aarav@zaffranandclay.in", "9820111223", hashPassword("password123")]
  );
  await query(
    `INSERT INTO guest_preferences (user_id, pref_type, pref_value, source_label) VALUES
     ($1, 'Dietary', 'Jain / Pure Veg', 'Guest Profile'),
     ($1, 'Seating', 'Courtyard Verandah', 'AI Voice Concierge')`,
    [u.id]
  );
}

export async function registerGuest({ name, email, phone, password } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanName = String(name || "").trim();
  const cleanPhone = canonPhone(phone || "");
  if (!cleanName || !cleanEmail.includes("@") || cleanPhone.length < 7 || String(password || "").length < 6) {
    throw new HttpError(400, "Name, valid email, 7+ digit phone, and 6+ character password are required.");
  }
  const [dup] = await query("SELECT id FROM guest_users WHERE email=$1", [cleanEmail]);
  if (dup) throw new HttpError(409, "An account with that email already exists.");

  const [user] = await query(
    `INSERT INTO guest_users (name, email, phone, password_hash)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [cleanName, cleanEmail, cleanPhone, hashPassword(password)]
  );
  return issueGuestSession(user);
}

export async function loginGuest({ email, password } = {}) {
  await ensureDemoGuest();
  const cleanEmail = String(email || "").trim().toLowerCase();
  const [user] = await query("SELECT * FROM guest_users WHERE email=$1", [cleanEmail]);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, "Invalid email or password.");
  }
  return issueGuestSession(user);
}

export async function getGuestByToken(token) {
  if (!token) return null;
  const [user] = await query(
    `SELECT u.* FROM guest_sessions s
     JOIN guest_users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)]
  );
  return user || null;
}

export async function logoutGuest(token) {
  if (token) await query("DELETE FROM guest_sessions WHERE token_hash=$1", [sha256(token)]);
  return { status: "ok" };
}

export async function changeGuestPassword(user, { currentPassword, newPassword } = {}) {
  if (!verifyPassword(currentPassword, user.password_hash)) {
    throw new HttpError(400, "Current password is incorrect.");
  }
  if (String(newPassword || "").length < 6) {
    throw new HttpError(400, "New password must be at least 6 characters.");
  }
  await query("UPDATE guest_users SET password_hash=$2 WHERE id=$1", [user.id, hashPassword(newPassword)]);
  return { status: "updated" };
}
