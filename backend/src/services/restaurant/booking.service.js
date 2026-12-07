// Creates and cancels restaurant table bookings with PostgreSQL row locking (FOR UPDATE).

import crypto from "crypto";
import { query, tx } from "../../db/index.js";
import { HttpError } from "../../utils/httpError.js";
import {
  applyFault,
  audit,
  canonPhone,
  mapDbError,
  notifyBookingSms,
  parseFutureReservationTime,
} from "../../utils/helpers.js";
import { checkTableAvailability, findHolidayForIso, TURNOVER_OVERLAP_SQL } from "./availability.service.js";
import { verifyEntryCode } from "./checkin.service.js";
import { notifyNextWaitlistedGuest } from "./waitlist.service.js";

// Re-export so existing callers importing from booking.service.js continue to work
export { checkTableAvailability, verifyEntryCode };

/** Books a table inside a locked transaction and issues a 6-digit Entry ID. */
export async function createTableBooking({
  table_id,
  customer_name,
  customer_phone,
  party_size,
  reservation_time,
  special_requests,
  entry_code,
  simulate_fault,
} = {}) {
  await applyFault(simulate_fault, { mutating: true });

  const phone = canonPhone(customer_phone);
  const partySize = Number(party_size);
  const tableId = Number(table_id);

  if (!Number.isInteger(tableId) || !customer_name || phone.length < 7 || !Number.isInteger(partySize) || partySize < 1) {
    throw new HttpError(400, "Valid table_id, customer_name, customer_phone (7+ digits), party_size, and reservation_time are required.");
  }

  const isoTime = parseFutureReservationTime(reservation_time);
  const holiday = await findHolidayForIso(isoTime);
  if (holiday) {
    throw new HttpError(409, `Zaffran & Clay is closed on ${holiday.holiday_date} (${holiday.reason}).`);
  }

  const providedDigits = String(entry_code || "").replace(/\D/g, "").slice(0, 6);
  const finalEntryCode = providedDigits || String(crypto.randomInt(100000, 1000000));

  try {
    const booking = await tx(async (runInTx) => {
      // Lock the table row so two callers cannot book the same table simultaneously
      const [table] = await runInTx("SELECT * FROM dining_tables WHERE id = $1 FOR UPDATE", [tableId]);
      if (!table) throw new HttpError(404, `Dining table ${tableId} not found.`);

      if (partySize > table.capacity) {
        throw new HttpError(400, `Table ${table.table_number} seats at most ${table.capacity} guests (requested ${partySize}).`);
      }

      const conflicts = await runInTx(
        `SELECT id FROM restaurant_bookings WHERE table_id = $1 AND ${TURNOVER_OVERLAP_SQL}`,
        [tableId, isoTime]
      );
      if (conflicts.length > 0) {
        throw new HttpError(409, `Table ${table.table_number} is already reserved or in its 30-minute cleaning turnover window.`);
      }

      const [created] = await runInTx(
        `INSERT INTO restaurant_bookings
           (table_id, customer_name, customer_phone, party_size, reservation_time, special_requests, entry_code)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7)
         RETURNING id, table_id, reservation_time, entry_code`,
        [tableId, String(customer_name).trim(), phone, partySize, isoTime, special_requests || null, finalEntryCode]
      );

      const bookingId = `TBL-${created.id}`;
      await audit(runInTx, "table_booking_created", "agent", {
        booking_id: bookingId,
        table_number: table.table_number,
        entry_code: finalEntryCode,
      });

      return {
        status: "confirmed",
        booking_id: bookingId,
        entry_id: `#${created.entry_code}`,
        table_number: table.table_number,
        zone: table.zone,
        reservation_time: created.reservation_time,
      };
    });

    notifyBookingSms(
      phone,
      `Zaffran & Clay: Table ${booking.table_number} (${booking.zone}) confirmed (${booking.booking_id}). Show Entry ID ${booking.entry_id} at the entrance.`
    );
    return booking;
  } catch (error) {
    throw mapDbError(error);
  }
}

/** Cancels a table booking using either a Booking ID (TBL-1) or a 6-digit Entry ID (797938). */
export async function cancelTableBooking({ booking_id, customer_phone, simulate_fault } = {}) {
  await applyFault(simulate_fault, { mutating: true });

  const rawInput = String(booking_id || "").trim().toUpperCase();
  const digitsOnly = rawInput.replace(/\D/g, "");
  const isSixDigitEntryCode = digitsOnly.length === 6 && !rawInput.startsWith("TBL-");
  const numericBookingId = Number(rawInput.replace(/^TBL-/, ""));
  const phone = canonPhone(customer_phone);

  if ((!isSixDigitEntryCode && !Number.isInteger(numericBookingId)) || phone.length < 7) {
    throw new HttpError(400, "Valid booking_id (e.g. TBL-1 or 6-digit Entry ID) and customer_phone are required.");
  }

  const lookupColumn = isSixDigitEntryCode ? "b.entry_code = $1" : "b.id = $1";
  const lookupValue = isSixDigitEntryCode ? digitsOnly : numericBookingId;

  const [reservation] = await query(
    `SELECT b.id, b.customer_phone, b.status, b.party_size, dt.zone
     FROM restaurant_bookings b
     JOIN dining_tables dt ON dt.id = b.table_id
     WHERE ${lookupColumn}`,
    [lookupValue]
  );

  if (!reservation || reservation.customer_phone !== phone) {
    throw new HttpError(404, "Restaurant reservation not found for that booking ID and phone number.");
  }
  if (reservation.status === "cancelled") {
    return { status: "cancelled", booking_id: `TBL-${reservation.id}`, note: "Already cancelled." };
  }

  await query("UPDATE restaurant_bookings SET status = 'cancelled' WHERE id = $1", [reservation.id]);
  await audit(query, "table_booking_cancelled", "agent", { booking_id: `TBL-${reservation.id}` });
  notifyBookingSms(phone, `Zaffran & Clay: Your table reservation TBL-${reservation.id} has been cancelled.`);

  const nextWaitlisted = await notifyNextWaitlistedGuest({
    party_size: reservation.party_size,
    zone: reservation.zone,
    actor: "agent",
  });

  return {
    status: "cancelled",
    booking_id: `TBL-${reservation.id}`,
    waitlist_notified: Boolean(nextWaitlisted),
  };
}
