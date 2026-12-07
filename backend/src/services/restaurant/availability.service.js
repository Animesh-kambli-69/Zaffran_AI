// Checks table availability while enforcing holidays and the 120-minute turnover window
// (90 minutes dining + 30 minutes cleaning buffer before the next seating).

import { query } from "../../db/index.js";
import { HttpError } from "../../utils/httpError.js";
import { applyFault, parseFutureReservationTime } from "../../utils/helpers.js";

const VALID_ZONES = ["main_hall", "courtyard", "spice_counter", "maharaja_alcove", "indoor", "patio"];

export const TURNOVER_OVERLAP_SQL = `
  status = 'confirmed'
  AND reservation_time < ($2::timestamptz + interval '120 minutes')
  AND (reservation_time + ((duration_minutes + 30) || ' minutes')::interval) > $2::timestamptz`;

/** Returns the holiday row if the restaurant is closed on that ISO date, else null. */
export async function findHolidayForIso(isoTimestamp) {
  const dateOnly = isoTimestamp.slice(0, 10);
  const [holiday] = await query(
    "SELECT holiday_date, reason FROM restaurant_holidays WHERE holiday_date = $1",
    [dateOnly]
  );
  return holiday || null;
}

/** Finds up to 3 open tables matching party size, time, and optional dining zone. */
export async function checkTableAvailability({ party_size, reservation_time, zone, simulate_fault } = {}) {
  await applyFault(simulate_fault);

  const partySize = Number(party_size);
  if (!Number.isInteger(partySize) || partySize < 1) {
    throw new HttpError(400, "party_size must be a positive integer.");
  }

  const isoTime = parseFutureReservationTime(reservation_time);

  // 1. Block bookings on restaurant holidays / closed dates
  const holiday = await findHolidayForIso(isoTime);
  if (holiday) {
    return {
      available: false,
      tables: [],
      reason: `Zaffran & Clay is closed on ${holiday.holiday_date} (${holiday.reason}). Please choose another date.`,
    };
  }

  // 2. Reject parties larger than our biggest table
  const [{ max_cap }] = await query("SELECT COALESCE(MAX(capacity), 0)::int AS max_cap FROM dining_tables");
  if (partySize > max_cap) {
    return {
      available: false,
      tables: [],
      reason: `Our largest single table seats ${max_cap} guests. For parties larger than ${max_cap}, please ask to speak with a human host.`,
    };
  }

  // 3. Query tables that fit the party and have no overlapping booking/cleaning window
  const params = [partySize, isoTime];
  let sql = `
    SELECT dt.id AS table_id, dt.table_number, dt.capacity, dt.zone
    FROM dining_tables dt
    WHERE dt.capacity >= $1
      AND NOT EXISTS (
        SELECT 1 FROM restaurant_bookings b
        WHERE b.table_id = dt.id AND ${TURNOVER_OVERLAP_SQL}
      )`;

  const cleanZone = zone ? String(zone).toLowerCase() : "";
  if (cleanZone && VALID_ZONES.includes(cleanZone)) {
    params.push(cleanZone);
    sql += ` AND dt.zone = $3`;
  }

  sql += " ORDER BY dt.capacity ASC LIMIT 3";
  const tables = await query(sql, params);
  return { available: tables.length > 0, tables };
}
