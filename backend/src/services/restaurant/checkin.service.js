// Host desk door check-in: verifies a guest's 6-digit Entry ID and stamps checked_in_at.

import { query } from "../../db/index.js";
import { HttpError } from "../../utils/httpError.js";
import { audit } from "../../utils/helpers.js";

export async function verifyEntryCode({ entry_code } = {}) {
  const digits = String(entry_code || "").replace(/\D/g, "");
  if (digits.length !== 6) {
    throw new HttpError(400, "Please enter a valid 6-digit Entry ID.");
  }

  const [reservation] = await query(
    `SELECT b.id, b.customer_name, b.party_size, b.status, b.entry_code, b.checked_in_at, dt.table_number, dt.zone
     FROM restaurant_bookings b
     JOIN dining_tables dt ON dt.id = b.table_id
     WHERE b.entry_code = $1
     ORDER BY b.id DESC LIMIT 1`,
    [digits]
  );

  if (!reservation) {
    throw new HttpError(404, `No reservation found for Entry ID #${digits}.`);
  }
  if (reservation.status === "cancelled") {
    throw new HttpError(400, `Reservation TBL-${reservation.id} (#${digits}) was cancelled.`);
  }

  const summary = {
    verified: true,
    booking_id: `TBL-${reservation.id}`,
    entry_id: `#${reservation.entry_code}`,
    customer_name: reservation.customer_name,
    party_size: reservation.party_size,
    table_number: reservation.table_number,
    zone: reservation.zone,
  };

  if (reservation.checked_in_at) {
    return { ...summary, already_checked_in: true, checked_in_at: reservation.checked_in_at };
  }

  const [updated] = await query(
    "UPDATE restaurant_bookings SET checked_in_at = now() WHERE id = $1 RETURNING checked_in_at",
    [reservation.id]
  );
  await audit(query, "guest_checked_in", "admin", { booking_id: `TBL-${reservation.id}`, entry_code: digits });

  return { ...summary, already_checked_in: false, checked_in_at: updated.checked_in_at };
}
