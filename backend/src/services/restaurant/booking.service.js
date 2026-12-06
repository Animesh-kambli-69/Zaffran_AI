import crypto from "crypto";
import { query, tx } from "../../db/index.js";
import { HttpError } from "../../utils/httpError.js";
import { applyFault, audit, canonPhone, mapDbError, notifyBookingSms, parseFutureReservationTime } from "../../utils/helpers.js";
import { notifyNextWaitlistedGuest } from "./waitlist.service.js";

const VALID_ZONES = ["main_hall", "courtyard", "spice_counter", "maharaja_alcove", "indoor", "patio"];

// 90-min dining + 30-min cleaning turnover = 120-min window
const TURNOVER_OVERLAP_SQL = `
  status = 'confirmed'
  AND reservation_time < ($2::timestamptz + interval '120 minutes')
  AND (reservation_time + ((duration_minutes + 30) || ' minutes')::interval) > $2::timestamptz`;

async function findHolidayForIso(isoTime) {
  const [holiday] = await query("SELECT holiday_date, reason FROM restaurant_holidays WHERE holiday_date=$1", [isoTime.slice(0, 10)]);
  return holiday || null;
}

export async function checkTableAvailability({ party_size, reservation_time, zone, simulate_fault } = {}) {
  await applyFault(simulate_fault);
  const size = Number(party_size);
  if (!Number.isInteger(size) || size < 1) throw new HttpError(400, "party_size must be a positive integer.");

  const isoTime = parseFutureReservationTime(reservation_time);
  const holiday = await findHolidayForIso(isoTime);
  if (holiday) {
    return { available: false, tables: [], reason: `Zaffran & Clay is closed on ${holiday.holiday_date} (${holiday.reason}). Please choose another date.` };
  }
  const [{ max_cap }] = await query("SELECT COALESCE(MAX(capacity), 0)::int AS max_cap FROM dining_tables");
  if (size > max_cap) {
    return { available: false, tables: [], reason: `Our largest single table seats ${max_cap} guests. For parties larger than ${max_cap}, please ask to speak with a human host.` };
  }
  const params = [size, isoTime];
  let sql = `
    SELECT dt.id AS table_id, dt.table_number, dt.capacity, dt.zone
    FROM dining_tables dt
    WHERE dt.capacity >= $1
      AND NOT EXISTS (SELECT 1 FROM restaurant_bookings b WHERE b.table_id = dt.id AND ${TURNOVER_OVERLAP_SQL})`;
  if (zone && VALID_ZONES.includes(String(zone).toLowerCase())) {
    params.push(String(zone).toLowerCase());
    sql += ` AND dt.zone = $3`;
  }
  sql += " ORDER BY dt.capacity ASC LIMIT 3";
  const tables = await query(sql, params);
  return { available: tables.length > 0, tables };
}

export async function createTableBooking({ table_id, customer_name, customer_phone, party_size, reservation_time, special_requests, entry_code, simulate_fault } = {}) {
  await applyFault(simulate_fault, { mutating: true });
  const phone = canonPhone(customer_phone);
  const size = Number(party_size);
  const tid = Number(table_id);
  if (!Number.isInteger(tid) || !customer_name || phone.length < 7 || !Number.isInteger(size) || size < 1) {
    throw new HttpError(400, "Valid table_id, customer_name, customer_phone (7+ digits), party_size, and reservation_time are required.");
  }
  const isoTime = parseFutureReservationTime(reservation_time);
  const holiday = await findHolidayForIso(isoTime);
  if (holiday) throw new HttpError(409, `Zaffran & Clay is closed on ${holiday.holiday_date} (${holiday.reason}).`);

  const cleanCode = String(entry_code || "").replace(/\D/g, "").slice(0, 6) || String(crypto.randomInt(100000, 1000000));
  try {
    const out = await tx(async (q) => {
      const [tbl] = await q("SELECT * FROM dining_tables WHERE id=$1 FOR UPDATE", [tid]);
      if (!tbl) throw new HttpError(404, `Dining table ${tid} not found.`);
      if (size > tbl.capacity) {
        throw new HttpError(400, `Table ${tbl.table_number} seats at most ${tbl.capacity} guests (requested ${size}).`);
      }
      const conflicts = await q(`SELECT id FROM restaurant_bookings WHERE table_id=$1 AND ${TURNOVER_OVERLAP_SQL}`, [tid, isoTime]);
      if (conflicts.length > 0) {
        throw new HttpError(409, `Table ${tbl.table_number} is already reserved or in its 30-minute cleaning turnover window.`);
      }
      const [row] = await q(
        `INSERT INTO restaurant_bookings (table_id, customer_name, customer_phone, party_size, reservation_time, special_requests, entry_code)
         VALUES ($1,$2,$3,$4,$5::timestamptz,$6,$7) RETURNING id, table_id, reservation_time, entry_code`,
        [tid, String(customer_name).trim(), phone, size, isoTime, special_requests || null, cleanCode]
      );
      const bookingId = `TBL-${row.id}`;
      await audit(q, "table_booking_created", "agent", { booking_id: bookingId, table_number: tbl.table_number, entry_code: cleanCode });
      return { status: "confirmed", booking_id: bookingId, entry_id: `#${row.entry_code}`, table_number: tbl.table_number, zone: tbl.zone, reservation_time: row.reservation_time };
    });
    notifyBookingSms(phone, `Zaffran & Clay: Table ${out.table_number} (${out.zone}) confirmed (${out.booking_id}). Show Entry ID ${out.entry_id} at the entrance.`);
    return out;
  } catch (e) {
    throw mapDbError(e);
  }
}

export async function verifyEntryCode({ entry_code } = {}) {
  const digits = String(entry_code || "").replace(/\D/g, "");
  if (digits.length !== 6) throw new HttpError(400, "Please enter a valid 6-digit Entry ID.");
  const [row] = await query(
    `SELECT b.id, b.customer_name, b.party_size, b.status, b.entry_code, b.checked_in_at, dt.table_number, dt.zone
     FROM restaurant_bookings b JOIN dining_tables dt ON dt.id = b.table_id
     WHERE b.entry_code = $1 ORDER BY b.id DESC LIMIT 1`,
    [digits]
  );
  if (!row) throw new HttpError(404, `No reservation found for Entry ID #${digits}.`);
  if (row.status === "cancelled") throw new HttpError(400, `Reservation TBL-${row.id} (#${digits}) was cancelled.`);
  const base = { verified: true, booking_id: `TBL-${row.id}`, entry_id: `#${row.entry_code}`, customer_name: row.customer_name, party_size: row.party_size, table_number: row.table_number, zone: row.zone };
  if (row.checked_in_at) return { ...base, already_checked_in: true, checked_in_at: row.checked_in_at };
  const [updated] = await query("UPDATE restaurant_bookings SET checked_in_at = now() WHERE id = $1 RETURNING checked_in_at", [row.id]);
  await audit(query, "guest_checked_in", "admin", { booking_id: `TBL-${row.id}`, entry_code: digits });
  return { ...base, already_checked_in: false, checked_in_at: updated.checked_in_at };
}

export async function cancelTableBooking({ booking_id, customer_phone, simulate_fault } = {}) {
  await applyFault(simulate_fault, { mutating: true });
  const raw = String(booking_id || "").trim().toUpperCase();
  const digits = raw.replace(/\D/g, "");
  const isEntryCode = digits.length === 6 && !raw.startsWith("TBL-");
  const numericId = Number(raw.replace(/^TBL-/, ""));
  const phone = canonPhone(customer_phone);
  if ((!isEntryCode && !Number.isInteger(numericId)) || phone.length < 7) {
    throw new HttpError(400, "Valid booking_id (e.g. TBL-1 or 6-digit Entry ID) and customer_phone are required.");
  }
  const [row] = await query(
    `SELECT b.id, b.customer_phone, b.status, b.party_size, dt.zone
     FROM restaurant_bookings b JOIN dining_tables dt ON dt.id = b.table_id
     WHERE ${isEntryCode ? "b.entry_code=$1" : "b.id=$1"}`,
    [isEntryCode ? digits : numericId]
  );
  if (!row || row.customer_phone !== phone) {
    throw new HttpError(404, "Restaurant reservation not found for that booking ID and phone number.");
  }
  if (row.status === "cancelled") return { status: "cancelled", booking_id: `TBL-${row.id}`, note: "Already cancelled." };

  await query("UPDATE restaurant_bookings SET status='cancelled' WHERE id=$1", [row.id]);
  await audit(query, "table_booking_cancelled", "agent", { booking_id: `TBL-${row.id}` });
  notifyBookingSms(phone, `Zaffran & Clay: Your table reservation TBL-${row.id} has been cancelled.`);
  const nextWait = await notifyNextWaitlistedGuest({ party_size: row.party_size, zone: row.zone, actor: "agent" });
  return { status: "cancelled", booking_id: `TBL-${row.id}`, waitlist_notified: Boolean(nextWait) };
}
