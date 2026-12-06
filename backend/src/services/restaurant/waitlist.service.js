import { query } from "../../db/index.js";
import { HttpError } from "../../utils/httpError.js";
import { audit, canonPhone, notifyBookingSms, parseFutureReservationTime } from "../../utils/helpers.js";

const ZONES = ["main_hall", "courtyard", "spice_counter", "maharaja_alcove"];

export async function notifyNextWaitlistedGuest({ party_size, zone, actor = "agent" }) {
  const [nextWait] = await query(
    `SELECT id, customer_name, customer_phone FROM restaurant_waitlist
     WHERE status='waiting' AND party_size <= $1 AND (zone IS NULL OR zone = $2)
     ORDER BY created_at ASC LIMIT 1`,
    [party_size, zone]
  );
  if (!nextWait) return null;
  await query("UPDATE restaurant_waitlist SET status='notified' WHERE id=$1", [nextWait.id]);
  notifyBookingSms(
    nextWait.customer_phone,
    `Zaffran & Clay: Good news ${nextWait.customer_name}! A table in ${zone} just opened up. Open our AI Voice Concierge or call us to claim your spot.`
  );
  await audit(query, "waitlist_notified", actor, { waitlist_id: nextWait.id, customer_name: nextWait.customer_name });
  return nextWait;
}

export async function joinTableWaitlist({ customer_name, customer_phone, party_size, preferred_time, zone } = {}) {
  const phone = canonPhone(customer_phone);
  const size = Number(party_size);
  if (!customer_name || phone.length < 7 || !Number.isInteger(size) || size < 1) {
    throw new HttpError(400, "customer_name, customer_phone (7+ digits), and party_size are required.");
  }
  const isoTime = parseFutureReservationTime(preferred_time);
  const cleanZone = zone && ZONES.includes(String(zone).toLowerCase()) ? String(zone).toLowerCase() : null;
  const [row] = await query(
    `INSERT INTO restaurant_waitlist (customer_name, customer_phone, party_size, preferred_time, zone)
     VALUES ($1,$2,$3,$4::timestamptz,$5) RETURNING id`,
    [String(customer_name).trim(), phone, size, isoTime, cleanZone]
  );
  await audit(query, "waitlist_joined", "agent", { waitlist_id: `WL-${row.id}`, party_size: size });
  return {
    status: "waitlisted",
    waitlist_id: `WL-${row.id}`,
    message: "Added to waitlist; you will be texted automatically if a table opens.",
  };
}

export async function adminListWaitlist() {
  const waitlist = await query(
    "SELECT id, customer_name, customer_phone, party_size, preferred_time, zone, status, created_at FROM restaurant_waitlist ORDER BY created_at DESC LIMIT 100"
  );
  return { count: waitlist.length, waitlist };
}

export async function adminCancelWaitlist(id) {
  await query("UPDATE restaurant_waitlist SET status='cancelled' WHERE id=$1", [Number(id)]);
  await audit(query, "waitlist_cancelled", "admin", { waitlist_id: `WL-${id}` });
  return { status: "cancelled", id: Number(id) };
}
