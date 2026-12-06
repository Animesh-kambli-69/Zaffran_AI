import { query, tx } from "../db/index.js";
import { HttpError } from "../utils/httpError.js";
import { applyFault, audit, canonPhone, ISO_DATE, mapDbError, notifyBookingSms, todayStr } from "../utils/helpers.js";
import { getSettings } from "./settings.service.js";
import { requireVerified, verifiedCustomer } from "./identity.service.js";

const APPT_SELECT = `
  SELECT a.id AS booking_id, a.status, a.notes, c.full_name AS customer_name, c.phone_number,
         s.id AS slot_id, s.date_str, s.time_str, s.provider_name, s.service_type
  FROM appointments a JOIN customers c ON c.id = a.customer_id JOIN slots s ON s.id = a.slot_id`;

export async function listSlots({ date_str, service_type, limit = 12, simulate_fault } = {}) {
  await applyFault(simulate_fault);
  const params = [todayStr()];
  let sql = "SELECT id, date_str, time_str, provider_name, service_type FROM slots WHERE is_booked=false AND date_str >= $1";
  if (date_str) {
    params.push(date_str);
    sql += ` AND date_str = $${params.length}`;
  }
  if (service_type) {
    params.push(String(service_type).toLowerCase());
    sql += ` AND service_type = $${params.length}`;
  }
  params.push(Math.min(Number(limit) || 12, 40));
  sql += ` ORDER BY date_str, time_str LIMIT $${params.length}`;
  const slots = await query(sql, params);
  return { count: slots.length, slots };
}

export const adminListSlots = async () => ({
  slots: await query("SELECT * FROM slots WHERE date_str >= $1 ORDER BY date_str, time_str LIMIT 200", [todayStr()]),
});

export async function listMyBookings({ verification_token, simulate_fault } = {}) {
  await applyFault(simulate_fault);
  const c = await requireVerified(query, verification_token);
  const bookings = await query(`${APPT_SELECT} WHERE a.customer_id=$1 AND a.status <> 'cancelled' ORDER BY s.date_str, s.time_str`, [c.id]);
  return { count: bookings.length, bookings: bookings.map(({ phone_number, ...rest }) => rest) };
}

export async function adminListBookings() {
  const bookings = await query(`${APPT_SELECT} ORDER BY s.date_str DESC, s.time_str DESC LIMIT 300`);
  return { count: bookings.length, bookings };
}

export async function createBooking(args = {}, actor = { type: "agent" }) {
  const { slot_id, full_name, phone_number, date_of_birth, email, notes, verification_token, simulate_fault } = args;
  await applyFault(simulate_fault, { mutating: true });
  const phone = canonPhone(phone_number);
  if (!slot_id || !full_name || phone.length < 7) throw new HttpError(400, "slot_id, full_name and phone_number are required.");
  if (date_of_birth && !ISO_DATE.test(String(date_of_birth))) throw new HttpError(400, "date_of_birth must be formatted YYYY-MM-DD.");
  try {
    const result = await tx(async (q) => {
      const [slot] = await q("SELECT * FROM slots WHERE id=$1 FOR UPDATE", [slot_id]);
      if (!slot) throw new HttpError(404, `Slot ${slot_id} not found.`);
      if (slot.is_booked) throw new HttpError(409, "That slot is already booked.");
      if (slot.date_str < todayStr()) throw new HttpError(400, "That slot is in the past.");

      let [cust] = await q("SELECT * FROM customers WHERE phone_number=$1 FOR UPDATE", [phone]);
      if (cust) {
        if (actor.type !== "admin") {
          const v = await verifiedCustomer(q, verification_token);
          if (!v || v.id !== cust.id) {
            throw new HttpError(403, "identity_not_verified: that phone number belongs to an existing patient, so identity verification is required first.");
          }
        }
      } else {
        [cust] = await q("INSERT INTO customers (full_name, phone_number, email, dob) VALUES ($1,$2,$3,$4) RETURNING *", [
          String(full_name).trim(), phone, email || null, date_of_birth || null,
        ]);
      }
      const [{ n }] = await q("SELECT nextval('booking_seq')::int AS n");
      const id = `BK-${n}`;
      await q("INSERT INTO appointments (id, customer_id, slot_id, status, notes) VALUES ($1,$2,$3,'confirmed',$4)", [
        id, cust.id, slot.id, notes || (actor.type === "admin" ? "Booked by staff" : "Booked via AI Voice Agent"),
      ]);
      await q("UPDATE slots SET is_booked=true WHERE id=$1", [slot.id]);
      await audit(q, "booking_created", actor.type, { booking_id: id, slot_id: slot.id });
      return {
        status: "confirmed", booking_id: id, customer_name: cust.full_name, slot_id: slot.id,
        date_str: slot.date_str, time_str: slot.time_str, provider_name: slot.provider_name, service_type: slot.service_type,
      };
    });
    const settings = await getSettings();
    notifyBookingSms(
      phone,
      `${settings.clinic_name}: Your ${result.service_type} appointment (${result.booking_id}) is confirmed for ${result.date_str} at ${result.time_str} with ${result.provider_name}.`
    );
    return result;
  } catch (e) {
    throw mapDbError(e);
  }
}

async function loadOwnedAppointment(q, booking_id, token, actor) {
  const [appt] = await q("SELECT * FROM appointments WHERE id=$1 FOR UPDATE", [String(booking_id ?? "").toUpperCase()]);
  if (actor.type === "admin") {
    if (!appt) throw new HttpError(404, "Appointment not found.");
    return appt;
  }
  const c = await requireVerified(q, token);
  if (!appt || appt.customer_id !== c.id) throw new HttpError(404, "Appointment not found for this verified caller.");
  return appt;
}

export async function rescheduleBooking(args = {}, actor = { type: "agent" }) {
  const { booking_id, new_slot_id, verification_token, simulate_fault } = args;
  await applyFault(simulate_fault, { mutating: true });
  try {
    const { result, phone } = await tx(async (q) => {
      const appt = await loadOwnedAppointment(q, booking_id, verification_token, actor);
      if (appt.status === "cancelled") throw new HttpError(400, "Cannot reschedule a cancelled appointment.");
      const [ns] = await q("SELECT * FROM slots WHERE id=$1 FOR UPDATE", [new_slot_id]);
      if (!ns) throw new HttpError(404, `Slot ${new_slot_id} not found.`);
      if (ns.is_booked) throw new HttpError(409, "That slot is already booked.");
      if (ns.date_str < todayStr()) throw new HttpError(400, "That slot is in the past.");
      const [cust] = await q("SELECT phone_number FROM customers WHERE id=$1", [appt.customer_id]);
      await q("UPDATE slots SET is_booked=false WHERE id=$1", [appt.slot_id]);
      await q("UPDATE slots SET is_booked=true WHERE id=$1", [ns.id]);
      await q("UPDATE appointments SET slot_id=$1, status='rescheduled', updated_at=now() WHERE id=$2", [ns.id, appt.id]);
      await audit(q, "booking_rescheduled", actor.type, { booking_id: appt.id, from: appt.slot_id, to: ns.id });
      return {
        phone: cust?.phone_number,
        result: { status: "rescheduled", booking_id: appt.id, new_slot_id: ns.id, date_str: ns.date_str, time_str: ns.time_str, provider_name: ns.provider_name },
      };
    });
    const settings = await getSettings();
    notifyBookingSms(
      phone,
      `${settings.clinic_name}: Appointment ${result.booking_id} has been rescheduled to ${result.date_str} at ${result.time_str} with ${result.provider_name}.`
    );
    return result;
  } catch (e) {
    throw mapDbError(e);
  }
}

export async function cancelBooking(args = {}, actor = { type: "agent" }) {
  const { booking_id, reason, verification_token, simulate_fault } = args;
  await applyFault(simulate_fault, { mutating: true });
  const { result, phone } = await tx(async (q) => {
    const appt = await loadOwnedAppointment(q, booking_id, verification_token, actor);
    if (appt.status === "cancelled") return { phone: null, result: { status: "cancelled", booking_id: appt.id, note: "Already cancelled." } };
    const [cust] = await q("SELECT phone_number FROM customers WHERE id=$1", [appt.customer_id]);
    await q("UPDATE slots SET is_booked=false WHERE id=$1", [appt.slot_id]);
    await q("UPDATE appointments SET status='cancelled', notes = COALESCE(notes,'') || $2, updated_at=now() WHERE id=$1", [
      appt.id, reason ? ` | Cancel reason: ${reason}` : "",
    ]);
    await audit(q, "booking_cancelled", actor.type, { booking_id: appt.id });
    return { phone: cust?.phone_number, result: { status: "cancelled", booking_id: appt.id, released_slot_id: appt.slot_id } };
  });
  if (phone) {
    const settings = await getSettings();
    notifyBookingSms(phone, `${settings.clinic_name}: Your appointment ${result.booking_id} has been cancelled.`);
  }
  return result;
}
