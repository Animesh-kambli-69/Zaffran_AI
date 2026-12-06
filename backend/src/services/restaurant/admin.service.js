import { query } from "../../db/index.js";
import { HttpError } from "../../utils/httpError.js";
import { audit } from "../../utils/helpers.js";
import { notifyNextWaitlistedGuest } from "./waitlist.service.js";

function parseTableBookingId(id) {
  const numericId = Number(String(id || "").toUpperCase().replace(/^TBL-/, ""));
  if (!Number.isInteger(numericId)) throw new HttpError(400, "Valid booking ID is required.");
  return numericId;
}

export async function adminListTableBookings() {
  const bookings = await query(
    `SELECT b.id, b.customer_name, b.customer_phone, b.party_size, b.reservation_time, b.status, b.special_requests, b.entry_code,
            dt.table_number, dt.zone, dt.capacity
     FROM restaurant_bookings b JOIN dining_tables dt ON dt.id = b.table_id
     ORDER BY b.reservation_time DESC LIMIT 100`
  );
  return {
    count: bookings.length,
    bookings: bookings.map((b) => ({ ...b, booking_id: `TBL-${b.id}`, entry_id: b.entry_code ? `#${b.entry_code}` : null })),
  };
}

export async function adminCancelTableBooking(id) {
  const numericId = parseTableBookingId(id);
  const [row] = await query(
    `SELECT b.id, b.party_size, dt.zone FROM restaurant_bookings b JOIN dining_tables dt ON dt.id = b.table_id WHERE b.id=$1`,
    [numericId]
  );
  if (!row) throw new HttpError(404, "Reservation not found.");
  await query("UPDATE restaurant_bookings SET status='cancelled' WHERE id=$1", [row.id]);
  await audit(query, "table_booking_cancelled", "admin", { booking_id: `TBL-${row.id}` });
  await notifyNextWaitlistedGuest({ party_size: row.party_size, zone: row.zone, actor: "admin" });
  return { status: "cancelled", booking_id: `TBL-${row.id}` };
}

export async function adminDeleteTableBooking(id) {
  const numericId = parseTableBookingId(id);
  await query("DELETE FROM restaurant_bookings WHERE id=$1", [numericId]);
  await audit(query, "table_booking_deleted", "admin", { booking_id: `TBL-${numericId}` });
  return { status: "deleted", booking_id: `TBL-${numericId}` };
}

export async function adminListTables() {
  return { tables: await query("SELECT id, table_number, zone, capacity FROM dining_tables ORDER BY zone, table_number") };
}

export async function adminCreateTable({ table_number, zone, capacity } = {}) {
  const num = String(table_number || "").trim().toUpperCase();
  const z = String(zone || "main_hall").trim().toLowerCase();
  const cap = Number(capacity);
  if (!num || !Number.isInteger(cap) || cap < 1 || cap > 20) {
    throw new HttpError(400, "table_number and capacity (1-20) are required.");
  }
  const [row] = await query(
    "INSERT INTO dining_tables (table_number, zone, capacity) VALUES ($1, $2, $3) RETURNING id, table_number, zone, capacity",
    [num, z, cap]
  );
  await audit(query, "dining_table_created", "admin", row);
  return { table: row };
}

export async function adminDeleteTable(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId)) throw new HttpError(400, "Valid table id is required.");
  await query("DELETE FROM restaurant_bookings WHERE table_id=$1", [numericId]);
  await query("DELETE FROM dining_tables WHERE id=$1", [numericId]);
  await audit(query, "dining_table_deleted", "admin", { table_id: numericId });
  return { status: "deleted", id: numericId };
}

export async function adminListHolidays() {
  return { holidays: await query("SELECT id, holiday_date, reason FROM restaurant_holidays ORDER BY holiday_date ASC") };
}

export async function adminAddHoliday({ holiday_date, reason } = {}) {
  const d = String(holiday_date || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new HttpError(400, "Valid holiday_date (YYYY-MM-DD) is required.");
  const r = String(reason || "Restaurant Closed").trim();
  const [row] = await query(
    `INSERT INTO restaurant_holidays (holiday_date, reason) VALUES ($1, $2)
     ON CONFLICT (holiday_date) DO UPDATE SET reason = EXCLUDED.reason
     RETURNING id, holiday_date, reason`,
    [d, r]
  );
  await audit(query, "holiday_added", "admin", row);
  return { holiday: row };
}

export async function adminDeleteHoliday(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId)) throw new HttpError(400, "Valid holiday id is required.");
  await query("DELETE FROM restaurant_holidays WHERE id=$1", [numericId]);
  await audit(query, "holiday_deleted", "admin", { holiday_id: numericId });
  return { status: "deleted", id: numericId };
}
