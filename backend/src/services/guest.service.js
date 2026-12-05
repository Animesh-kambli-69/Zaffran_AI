import crypto from "crypto";
import { query } from "../db/index.js";
import { HttpError } from "../utils/httpError.js";
import { sha256 } from "../utils/crypto.js";
import { canonPhone } from "./index.js";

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

export async function getGuestPreferences(user) {
  const rows = await query(
    "SELECT id, pref_type AS type, pref_value AS value, source_label AS \"sourceLabel\" FROM guest_preferences WHERE user_id=$1 ORDER BY id DESC",
    [user.id]
  );
  return rows.map((r) => ({ ...r, preferenceValue: r.value }));
}

export async function addGuestPreference(user, { type, value } = {}) {
  if (!type || !value) throw new HttpError(400, "Preference type and value are required.");
  const [row] = await query(
    `INSERT INTO guest_preferences (user_id, pref_type, pref_value, source_label)
     VALUES ($1, $2, $3, 'Guest Portal')
     RETURNING id, pref_type AS type, pref_value AS value, source_label AS "sourceLabel"`,
    [user.id, String(type).trim(), String(value).trim()]
  );
  return row;
}

export async function deleteGuestPreference(user, prefId) {
  await query("DELETE FROM guest_preferences WHERE id=$1 AND user_id=$2", [Number(prefId), user.id]);
  return { status: "deleted" };
}

export async function getGuestBookings(user) {
  const phone = canonPhone(user.phone);
  const rows = await query(
    `SELECT b.id, b.customer_name, b.customer_phone, b.party_size, b.reservation_time, b.status, b.special_requests, b.entry_code,
            dt.table_number, dt.zone, dt.capacity
     FROM restaurant_bookings b
     JOIN dining_tables dt ON dt.id = b.table_id
     WHERE b.customer_phone = $1 OR LOWER(b.customer_name) = LOWER($2)
     ORDER BY b.reservation_time DESC LIMIT 50`,
    [phone, user.name]
  );
  return rows.map((r) => ({
    id: `TBL-${r.id}`,
    rawId: r.id,
    entryId: r.entry_code ? `#${r.entry_code}` : null,
    entryCode: r.entry_code || null,
    tableNumber: r.table_number,
    zone: r.zone === "patio" ? "Garden Patio (Outdoor)" : "Main Dining (Indoor)",
    roomType: `Table ${r.table_number} · ${r.zone === "patio" ? "Garden Patio" : "Main Dining"}`,
    resortName: "Zaffran & Clay — Bandra West, Mumbai",
    dates: new Date(r.reservation_time).toLocaleString(),
    reservationTime: r.reservation_time,
    guests: `${r.party_size} ${r.party_size === 1 ? "Guest" : "Guests"}`,
    partySize: r.party_size,
    specialRequests: r.special_requests,
    status: r.status === "confirmed" && new Date(r.reservation_time) >= new Date(Date.now() - 2 * 3600 * 1000) ? "UPCOMING" : r.status.toUpperCase(),
  }));
}

export async function getGuestProfile(user) {
  const [preferences, bookings] = await Promise.all([getGuestPreferences(user), getGuestBookings(user)]);
  const upcoming = bookings.find((b) => b.status === "UPCOMING") || null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    loyaltyTier: user.loyalty_tier,
    preferences,
    upcomingReservation: upcoming,
  };
}

export async function getGuestServiceRequests(user) {
  const rows = await query(
    "SELECT id, req_type AS type, description, status, created_at FROM guest_service_requests WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50",
    [user.id]
  );
  return rows.map((r) => ({
    id: `REQ-${r.id}`,
    type: r.type,
    description: r.description,
    status: r.status,
    requestedAt: new Date(r.created_at).toLocaleString(),
  }));
}

export async function createGuestServiceRequest(user, { type, description } = {}) {
  if (!type || !String(description || "").trim()) {
    throw new HttpError(400, "Request category and description are required.");
  }
  const [r] = await query(
    `INSERT INTO guest_service_requests (user_id, req_type, description, status)
     VALUES ($1, $2, $3, 'CONFIRMED') RETURNING id, req_type AS type, description, status, created_at`,
    [user.id, String(type).trim(), String(description).trim()]
  );
  return {
    id: `REQ-${r.id}`,
    type: r.type,
    description: r.description,
    status: r.status,
    requestedAt: new Date(r.created_at).toLocaleString(),
  };
}

export function getRestaurantCatalog() {
  return [
    {
      id: "m-1",
      category: "Starters",
      title: "Galouti Kebab",
      price: "₹680",
      badge: "Halal · Gluten-Free · Medium Spice",
      vegType: "non-veg",
      description: "Melt-in-mouth Lucknowi smoked lamb medallions served on saffron ulte-tawe ka paratha.",
    },
    {
      id: "m-2",
      category: "Starters",
      title: "Truffle Paneer Tikka",
      price: "₹560",
      badge: "Pure Veg · Jain Available · Gluten-Free · Mild",
      vegType: "veg",
      description: "Chargrilled malai paneer marinated with Kashmiri saffron and black truffle oil.",
    },
    {
      id: "m-3",
      category: "Mains",
      title: "Dal Bukhara",
      price: "₹620",
      badge: "Pure Veg · Jain Available · Gluten-Free · Mild",
      vegType: "veg",
      description: "24-hour slow-simmered black urad lentils finished with white butter and cream.",
    },
    {
      id: "m-4",
      category: "Mains",
      title: "Alleppey Fish Curry",
      price: "₹790",
      badge: "Gluten-Free · Medium Spice",
      vegType: "non-veg",
      description: "Fresh coastal kingfish simmered in raw mango, roasted curry leaves, and coconut milk.",
    },
    {
      id: "m-5",
      category: "Mains",
      title: "Hyderabadi Subz Dum Biryani",
      price: "₹640",
      badge: "Pure Veg · Jain Available · Spicy",
      vegType: "veg",
      description: "Fragrant aged basmati rice dum-cooked with seasonal vegetables, mint, and saffron.",
    },
    {
      id: "m-6",
      category: "Tandoor & Breads",
      title: "Garlic Naan",
      price: "₹160",
      badge: "Pure Veg",
      vegType: "veg",
      description: "Crisp clay-oven leavened bread brushed with roasted garlic and cultured ghee.",
    },
    {
      id: "m-7",
      category: "Desserts & Beverages",
      title: "Malai Ghewar",
      price: "₹420",
      badge: "Pure Veg · Jain",
      vegType: "veg",
      description: "Rajasthani honeycomb pastry topped with saffron rabri, pistachios, and silver warq.",
    },
    {
      id: "m-8",
      category: "Desserts & Beverages",
      title: "Kokum Solkadhi",
      price: "₹240",
      badge: "Pure Veg · Jain · Gluten-Free",
      vegType: "veg",
      description: "Chilled Konkani digestive made with kokum petals, fresh coconut milk, and green chilli.",
    },
    {
      id: "p-1",
      category: "Dining Zones",
      title: "Courtyard Verandah & Main Dining Hall",
      price: "Tables C1–C2, M1–M2",
      badge: "2–4 Guests · Valet Parking",
      description: "Warm jaali-lantern Courtyard Verandah and serene Main Dining Hall at 14 Pali Hill Road, Bandra West.",
    },
    {
      id: "p-2",
      category: "Dining Zones",
      title: "Spice Kitchen Counter & Private Maharaja Alcove",
      price: "Tables S1, A1",
      badge: "4–8 Guests · Family Dining",
      description: "Interactive tandoor chef's counter (S1) and Private Maharaja Alcove (A1) for family celebrations.",
    },
  ];
}
