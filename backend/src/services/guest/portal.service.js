import { query } from "../../db/index.js";
import { HttpError } from "../../utils/httpError.js";
import { canonPhone } from "../../utils/helpers.js";

export async function getGuestPreferences(user) {
  const rows = await query(
    `SELECT id, pref_type AS type, pref_value AS value, source_label AS "sourceLabel"
     FROM guest_preferences WHERE user_id=$1 ORDER BY id DESC`,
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

const formatServiceRequest = (r) => ({
  id: `REQ-${r.id}`,
  type: r.type,
  description: r.description,
  status: r.status,
  requestedAt: new Date(r.created_at).toLocaleString(),
});

export async function getGuestServiceRequests(user) {
  const rows = await query(
    "SELECT id, req_type AS type, description, status, created_at FROM guest_service_requests WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50",
    [user.id]
  );
  return rows.map(formatServiceRequest);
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
  return formatServiceRequest(r);
}
