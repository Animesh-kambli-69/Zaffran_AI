import crypto from "crypto";
import { query, tx } from "../db/index.js";
import { HttpError } from "../utils/httpError.js";
import { sha256 } from "../utils/crypto.js";
import { sendSms } from "./sms.service.js";

// ---------- helpers ----------
export function canonPhone(p) {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.length > 10 ? d.slice(-10) : d;
}
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const words = (s) => String(s ?? "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const OTP_TTL_MIN = Number(process.env.OTP_TTL_MIN || 5);
const VERIFY_TTL_MIN = Number(process.env.VERIFY_TTL_MIN || 15);
const MAX_OTP_ATTEMPTS = 3;
const MAX_FAILURES = 5; // per phone per 15 minutes
const faultsEnabled = () => process.env.ENABLE_FAULT_INJECTION === "true" || process.env.NODE_ENV !== "production";

export async function applyFault(fault, { mutating = false } = {}) {
  if (!fault || !faultsEnabled()) return;
  const f = String(fault).toLowerCase();
  if (f === "timeout") await new Promise((r) => setTimeout(r, 6000));
  if (f === "server_error") throw new HttpError(503, "Upstream booking service temporarily unavailable.");
  if (f === "slot_conflict" && mutating) throw new HttpError(409, "Selected slot was just booked by another caller.");
}

const audit = (q, action, actor, detail = {}) =>
  q("INSERT INTO audit_log (action, actor, detail) VALUES ($1,$2,$3)", [action, actor, JSON.stringify(detail)]);

// ---------- settings ----------
export const DEFAULT_SETTINGS = {
  clinic_name: "BrightCare Clinic",
  agent_phone_number: "",
  human_transfer_number: "",
  greeting: "Hello! Welcome to BrightCare Clinic. I'm your AI assistant. How can I help you today?",
  max_silence_retries: 2,
  require_otp: true,
};

export async function getSettings() {
  const [row] = await query("SELECT data FROM settings WHERE id=1");
  return {
    ...DEFAULT_SETTINGS,
    agent_phone_number: process.env.TWILIO_PHONE_NUMBER || "",
    human_transfer_number: process.env.HUMAN_TRANSFER_NUMBER || "",
    ...(row?.data || {}),
  };
}

export async function putSettings(body) {
  const allowed = Object.keys(DEFAULT_SETTINGS);
  const current = await getSettings();
  const next = { ...current };
  for (const k of allowed) if (body[k] !== undefined) next[k] = body[k];
  for (const k of ["agent_phone_number", "human_transfer_number"]) {
    if (next[k] && !/^\+?[0-9\s\-()]{7,20}$/.test(String(next[k]))) {
      throw new HttpError(400, `${k} must be a valid phone number (E.164 like +14155550123).`);
    }
  }
  next.max_silence_retries = Math.max(0, Math.min(5, Number(next.max_silence_retries) || 0));
  next.require_otp = Boolean(next.require_otp);
  await query(
    `INSERT INTO settings (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
    [JSON.stringify(next)]
  );
  await audit(query, "settings_updated", "admin", { keys: Object.keys(body) });
  return next;
}

// ---------- slots ----------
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

// ---------- identity: details + OTP -> short-lived token ----------
async function assertNotLocked(q, phone) {
  const [{ n }] = await q(
    "SELECT COUNT(*)::int AS n FROM verify_failures WHERE phone_number=$1 AND created_at > now() - interval '15 minutes'",
    [phone]
  );
  if (n >= MAX_FAILURES) throw new HttpError(429, "Too many failed verification attempts. Please try again later or speak to a human.");
}
const recordFailure = (q, phone) => q("INSERT INTO verify_failures (phone_number) VALUES ($1)", [phone]);

async function issueToken(q, customer) {
  const token = crypto.randomBytes(32).toString("hex");
  await q(
    `INSERT INTO verified_sessions (token_hash, customer_id, expires_at) VALUES ($1,$2, now() + ($3 || ' minutes')::interval)`,
    [sha256(token), customer.id, String(VERIFY_TTL_MIN)]
  );
  return { verified: true, verification_token: token, customer: { full_name: customer.full_name }, expires_in_seconds: VERIFY_TTL_MIN * 60 };
}

const GENERIC_FAIL = { verified: false, reason: "We couldn't verify those details." };

export async function identityStart({ full_name, phone_number, date_of_birth, simulate_fault } = {}) {
  await applyFault(simulate_fault);
  const phone = canonPhone(phone_number);
  if (phone.length < 7 || !full_name || !date_of_birth) throw new HttpError(400, "full_name, phone_number and date_of_birth are required.");
  if (!ISO_DATE.test(String(date_of_birth))) throw new HttpError(400, "date_of_birth must be formatted YYYY-MM-DD.");
  const settings = await getSettings();

  return tx(async (q) => {
    await assertNotLocked(q, phone);
    const [c] = await q("SELECT * FROM customers WHERE phone_number=$1", [phone]);
    const given = words(full_name);
    const stored = c ? words(c.full_name) : [];
    const nameOk = c && given.length >= 2 && given.every((w) => stored.includes(w));
    const dobOk = c && c.dob && c.dob === date_of_birth;
    if (!c || !nameOk || !dobOk) {
      await recordFailure(q, phone);
      await audit(q, "identity_failed", "agent", { phone_tail: phone.slice(-4) });
      return GENERIC_FAIL; // never reveal which field was wrong
    }
    if (!settings.require_otp) {
      await audit(q, "identity_verified", "agent", { customer_id: c.id, method: "dob" });
      return issueToken(q, c);
    }
    const recent = await q("SELECT COUNT(*)::int AS n FROM otp_challenges WHERE phone_number=$1 AND created_at > now() - interval '15 minutes'", [phone]);
    if (recent[0].n >= 3) throw new HttpError(429, "Too many verification codes requested. Please try again later.");
    const code = String(crypto.randomInt(100000, 1000000));
    await q(
      `INSERT INTO otp_challenges (phone_number, customer_id, code_hash, expires_at) VALUES ($1,$2,$3, now() + ($4 || ' minutes')::interval)`,
      [phone, c.id, sha256(`${phone}:${code}:${process.env.OTP_PEPPER || "dev-pepper"}`), String(OTP_TTL_MIN)]
    );
    const sms = await sendSms(phone, `Your ${settings.clinic_name} verification code is ${code}. It expires in ${OTP_TTL_MIN} minutes.`);
    await audit(q, "otp_sent", "agent", { customer_id: c.id, delivery: sms.delivery });
    return { verified: false, otp_required: true, otp_sent: true, delivery: sms.delivery };
  });
}

export async function identityConfirmOtp({ phone_number, code, simulate_fault } = {}) {
  await applyFault(simulate_fault);
  const phone = canonPhone(phone_number);
  const cleaned = String(code ?? "").replace(/\D/g, "");
  if (cleaned.length !== 6) throw new HttpError(400, "The verification code must be 6 digits.");
  return tx(async (q) => {
    await assertNotLocked(q, phone);
    const [ch] = await q(
      `SELECT * FROM otp_challenges WHERE phone_number=$1 AND consumed=false AND expires_at > now() ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [phone]
    );
    if (!ch) return { verified: false, reason: "No active verification code. A new code must be requested." };
    if (ch.attempts >= MAX_OTP_ATTEMPTS) return { verified: false, reason: "Too many incorrect attempts for that code." };
    const expected = sha256(`${phone}:${cleaned}:${process.env.OTP_PEPPER || "dev-pepper"}`);
    const ok = expected.length === ch.code_hash.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(ch.code_hash));
    if (!ok) {
      await q("UPDATE otp_challenges SET attempts = attempts + 1 WHERE id=$1", [ch.id]);
      await recordFailure(q, phone);
      return { verified: false, reason: "That code is incorrect." };
    }
    await q("UPDATE otp_challenges SET consumed=true WHERE id=$1", [ch.id]);
    const [c] = await q("SELECT * FROM customers WHERE id=$1", [ch.customer_id]);
    await audit(q, "identity_verified", "agent", { customer_id: c.id, method: "dob+otp" });
    return issueToken(q, c);
  });
}

async function verifiedCustomer(q, token) {
  if (!token) return null;
  const [c] = await q(
    `SELECT c.* FROM verified_sessions v JOIN customers c ON c.id = v.customer_id WHERE v.token_hash=$1 AND v.expires_at > now()`,
    [sha256(token)]
  );
  return c || null;
}
async function requireVerified(q, token) {
  const c = await verifiedCustomer(q, token);
  if (!c) throw new HttpError(401, "identity_not_verified: the caller must complete identity verification first.");
  return c;
}

// ---------- appointments ----------
const APPT_SELECT = `
  SELECT a.id AS booking_id, a.status, a.notes, c.full_name AS customer_name, c.phone_number,
         s.id AS slot_id, s.date_str, s.time_str, s.provider_name, s.service_type
  FROM appointments a JOIN customers c ON c.id = a.customer_id JOIN slots s ON s.id = a.slot_id`;

export async function listMyBookings({ verification_token, simulate_fault } = {}) {
  await applyFault(simulate_fault);
  const c = await requireVerified(query, verification_token);
  const bookings = await query(`${APPT_SELECT} WHERE a.customer_id=$1 AND a.status <> 'cancelled' ORDER BY s.date_str, s.time_str`, [c.id]);
  // Never return other patients' data; strip phone from agent-facing rows.
  return { count: bookings.length, bookings: bookings.map(({ phone_number, ...rest }) => rest) };
}

export async function adminListBookings() {
  const bookings = await query(`${APPT_SELECT} ORDER BY s.date_str DESC, s.time_str DESC LIMIT 300`);
  return { count: bookings.length, bookings };
}

function mapDbError(e) {
  if (e?.code === "23505") return new HttpError(409, "That slot or table was just booked by someone else.");
  if (e?.code === "22007" || e?.code === "22P02") return new HttpError(400, "Invalid date/time or parameter format.");
  if (e?.code === "23503") return new HttpError(404, "Referenced table or record was not found.");
  return e;
}

function notifyBookingSms(phone, message) {
  if (!phone || process.env.NODE_ENV === "test") return;
  sendSms(phone, message).catch((err) => {
    console.warn("[sms] confirmation notification skipped:", err?.detail || err?.message || err);
  });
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

// ---------- handoff ----------
export async function createHandoff({ call_id, customer_phone, reason, summary, transfer_status = "requested", simulate_fault } = {}) {
  if (!call_id || !reason || !summary) throw new HttpError(400, "call_id, reason and summary are required.");
  let status = transfer_status;
  if (faultsEnabled() && String(simulate_fault).toLowerCase() === "transfer_failure") status = "failed_callback_scheduled";
  const [{ n }] = await query("SELECT nextval('ticket_seq')::int AS n");
  const id = `TKT-${n}`;
  await query("INSERT INTO handoff_tickets (id, call_id, customer_phone, reason, summary, transfer_status) VALUES ($1,$2,$3,$4,$5,$6)", [
    id, call_id, customer_phone ? canonPhone(customer_phone) : null, reason, summary, status,
  ]);
  return { ticket_id: id, transfer_status: status };
}

export async function updateHandoff(id, { transfer_status }) {
  const allowed = ["requested", "completed", "failed_callback_scheduled", "callback_scheduled"];
  if (!allowed.includes(transfer_status)) throw new HttpError(400, "Invalid transfer_status.");
  const rows = await query("UPDATE handoff_tickets SET transfer_status=$2, updated_at=now() WHERE id=$1 RETURNING id", [id, transfer_status]);
  if (!rows.length) throw new HttpError(404, "Ticket not found.");
  return { ticket_id: id, transfer_status };
}

export const listHandoffs = async () => ({ tickets: await query("SELECT * FROM handoff_tickets ORDER BY created_at DESC LIMIT 200") });

// ---------- call logs & stats ----------
export async function upsertCall(c = {}) {
  if (!c.call_id) throw new HttpError(400, "call_id required");
  await query(
    `INSERT INTO call_logs (call_id, channel, caller_number, customer_name, workflow, handoff_status, resolved, turn_count,
        p95_latency_ms, total_cost_usd, guard_blocks, turn_latencies_ms, transcript, tool_logs)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (call_id) DO UPDATE SET channel=EXCLUDED.channel, caller_number=EXCLUDED.caller_number,
        customer_name=COALESCE(EXCLUDED.customer_name, call_logs.customer_name), workflow=EXCLUDED.workflow,
        handoff_status=COALESCE(EXCLUDED.handoff_status, call_logs.handoff_status), resolved=EXCLUDED.resolved,
        turn_count=EXCLUDED.turn_count, p95_latency_ms=EXCLUDED.p95_latency_ms, total_cost_usd=EXCLUDED.total_cost_usd,
        guard_blocks=EXCLUDED.guard_blocks, turn_latencies_ms=EXCLUDED.turn_latencies_ms, transcript=EXCLUDED.transcript,
        tool_logs=EXCLUDED.tool_logs, updated_at=now()`,
    [
      c.call_id, c.channel || "web", c.caller_number || null, c.customer_name || null, c.workflow || null, c.handoff_status || null,
      Boolean(c.resolved), c.turn_count || 0, c.p95_latency_ms || 0, c.total_cost_usd || 0, c.guard_blocks || 0,
      JSON.stringify(c.turn_latencies_ms || []), JSON.stringify(c.transcript || []), JSON.stringify(c.tool_logs || []),
    ]
  );
  return { status: "recorded", call_id: c.call_id };
}

export async function listCalls() {
  const calls = await query("SELECT * FROM call_logs ORDER BY updated_at DESC LIMIT 200");
  return { count: calls.length, calls };
}

export async function stats() {
  const [c] = await query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE channel='phone')::int AS phone,
      COUNT(*) FILTER (WHERE resolved)::int AS resolved, COALESCE(SUM(total_cost_usd),0)::float AS cost,
      COALESCE(SUM(guard_blocks),0)::int AS guard_blocks FROM call_logs`);
  const [lat] = await query(`SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY v::float)::float AS p95
      FROM call_logs, jsonb_array_elements_text(turn_latencies_ms) v`);
  const [h] = await query(`SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE transfer_status='completed')::int AS ok,
      COUNT(*) FILTER (WHERE transfer_status IN ('completed','failed_callback_scheduled'))::int AS attempted FROM handoff_tickets`);
  const [a] = await query(`SELECT COUNT(*) FILTER (WHERE status <> 'cancelled')::int AS active, COUNT(*)::int AS total FROM appointments`);
  const [s] = await query(`SELECT COUNT(*)::int AS open FROM slots WHERE is_booked=false AND date_str >= $1`, [todayStr()]);
  return {
    total_calls: c.total, phone_calls: c.phone, resolved_calls: c.resolved,
    task_completion_rate: c.total ? Number((c.resolved / c.total).toFixed(4)) : 0,
    p95_latency_ms: Number((lat?.p95 || 0).toFixed(1)),
    total_cost_usd: Number(c.cost.toFixed(6)),
    cost_per_resolved_call_usd: c.resolved ? Number((c.cost / c.resolved).toFixed(6)) : 0,
    guard_blocks: c.guard_blocks,
    handoffs: h.total, transfer_success_rate: h.attempted ? Number((h.ok / h.attempted).toFixed(4)) : 0,
    appointments_active: a.active, appointments_total: a.total, open_slots: s.open,
  };
}

export async function purgeExpired() {
  await query("DELETE FROM verified_sessions WHERE expires_at < now() - interval '1 hour'");
  await query("DELETE FROM otp_challenges WHERE expires_at < now() - interval '1 hour'");
  await query("DELETE FROM verify_failures WHERE created_at < now() - interval '1 day'");
}

export const listAudit = async () => ({ events: await query("SELECT * FROM audit_log ORDER BY id DESC LIMIT 200") });

// ---------- restaurant dining tables & bookings ----------
function parseFutureReservationTime(raw) {
  if (!raw) throw new HttpError(400, "reservation_time is required in ISO 8601 format (e.g. 2026-12-04T19:00:00Z).");
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    throw new HttpError(400, "Invalid reservation_time. Please provide a valid ISO 8601 timestamp.");
  }
  if (d.getTime() < Date.now() - 5 * 60 * 1000) {
    throw new HttpError(400, "reservation_time cannot be in the past.");
  }
  return d.toISOString();
}

export async function checkTableAvailability({ party_size, reservation_time, zone, simulate_fault } = {}) {
  await applyFault(simulate_fault);
  const size = Number(party_size);
  if (!Number.isInteger(size) || size < 1) {
    throw new HttpError(400, "party_size must be a positive integer.");
  }
  const isoTime = parseFutureReservationTime(reservation_time);
  const dateOnly = isoTime.slice(0, 10);
  const [holiday] = await query("SELECT holiday_date, reason FROM restaurant_holidays WHERE holiday_date=$1", [dateOnly]);
  if (holiday) {
    return {
      available: false,
      tables: [],
      reason: `Zaffran & Clay is closed on ${holiday.holiday_date} (${holiday.reason}). Please choose another date.`,
    };
  }
  const [{ max_cap }] = await query("SELECT COALESCE(MAX(capacity), 0)::int AS max_cap FROM dining_tables");
  if (size > max_cap) {
    return {
      available: false,
      tables: [],
      reason: `Our largest single table seats ${max_cap} guests. For parties larger than ${max_cap}, please ask to speak with a human host.`,
    };
  }
  const params = [size, isoTime];
  let sql = `
    SELECT dt.id AS table_id, dt.table_number, dt.capacity, dt.zone
    FROM dining_tables dt
    WHERE dt.capacity >= $1
      AND NOT EXISTS (
        SELECT 1 FROM restaurant_bookings b
        WHERE b.table_id = dt.id
          AND b.status = 'confirmed'
          AND b.reservation_time < ($2::timestamptz + interval '120 minutes')
          AND (b.reservation_time + ((b.duration_minutes + 30) || ' minutes')::interval) > $2::timestamptz
      )`;
  const validZones = ["main_hall", "courtyard", "spice_counter", "maharaja_alcove", "indoor", "patio"];
  if (zone && validZones.includes(String(zone).toLowerCase())) {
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
  const dateOnly = isoTime.slice(0, 10);
  const [holiday] = await query("SELECT holiday_date, reason FROM restaurant_holidays WHERE holiday_date=$1", [dateOnly]);
  if (holiday) {
    throw new HttpError(409, `Zaffran & Clay is closed on ${holiday.holiday_date} (${holiday.reason}).`);
  }
  const cleanCode = String(entry_code || "").replace(/\D/g, "").slice(0, 6) || String(crypto.randomInt(100000, 1000000));
  try {
    const out = await tx(async (q) => {
      const [tbl] = await q("SELECT * FROM dining_tables WHERE id=$1 FOR UPDATE", [tid]);
      if (!tbl) throw new HttpError(404, `Dining table ${tid} not found.`);
      if (size > tbl.capacity) {
        throw new HttpError(400, `Table ${tbl.table_number} seats at most ${tbl.capacity} guests (requested ${size}).`);
      }
      const conflicts = await q(
        `SELECT id FROM restaurant_bookings
         WHERE table_id=$1 AND status='confirmed'
           AND reservation_time < ($2::timestamptz + interval '120 minutes')
           AND (reservation_time + ((duration_minutes + 30) || ' minutes')::interval) > $2::timestamptz`,
        [tid, isoTime]
      );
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
      return {
        status: "confirmed",
        booking_id: bookingId,
        entry_id: `#${row.entry_code}`,
        table_number: tbl.table_number,
        zone: tbl.zone,
        reservation_time: row.reservation_time,
      };
    });
    notifyBookingSms(phone, `Zaffran & Clay: Table ${out.table_number} (${out.zone}) confirmed (${out.booking_id}). Show Entry ID ${out.entry_id} at the entrance.`);
    return out;
  } catch (e) {
    throw mapDbError(e);
  }
}

export async function verifyEntryCode({ entry_code } = {}) {
  const digits = String(entry_code || "").replace(/\D/g, "");
  if (digits.length !== 6) {
    throw new HttpError(400, "Please enter a valid 6-digit Entry ID.");
  }
  const [row] = await query(
    `SELECT b.id, b.customer_name, b.customer_phone, b.party_size, b.reservation_time, b.status, b.entry_code, b.checked_in_at,
            dt.table_number, dt.zone
     FROM restaurant_bookings b
     JOIN dining_tables dt ON dt.id = b.table_id
     WHERE b.entry_code = $1
     ORDER BY b.id DESC LIMIT 1`,
    [digits]
  );
  if (!row) throw new HttpError(404, `No reservation found for Entry ID #${digits}.`);
  if (row.status === "cancelled") throw new HttpError(400, `Reservation TBL-${row.id} (#${digits}) was cancelled.`);
  if (row.checked_in_at) {
    return {
      verified: true,
      already_checked_in: true,
      booking_id: `TBL-${row.id}`,
      entry_id: `#${row.entry_code}`,
      customer_name: row.customer_name,
      party_size: row.party_size,
      table_number: row.table_number,
      zone: row.zone,
      checked_in_at: row.checked_in_at,
    };
  }
  const [updated] = await query(
    "UPDATE restaurant_bookings SET checked_in_at = now() WHERE id = $1 RETURNING checked_in_at",
    [row.id]
  );
  await audit(query, "guest_checked_in", "admin", { booking_id: `TBL-${row.id}`, entry_code: digits });
  return {
    verified: true,
    already_checked_in: false,
    booking_id: `TBL-${row.id}`,
    entry_id: `#${row.entry_code}`,
    customer_name: row.customer_name,
    party_size: row.party_size,
    table_number: row.table_number,
    zone: row.zone,
    checked_in_at: updated.checked_in_at,
  };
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
    isEntryCode
      ? `SELECT b.id, b.customer_phone, b.status, b.party_size, b.reservation_time, dt.zone
         FROM restaurant_bookings b JOIN dining_tables dt ON dt.id = b.table_id WHERE b.entry_code=$1`
      : `SELECT b.id, b.customer_phone, b.status, b.party_size, b.reservation_time, dt.zone
         FROM restaurant_bookings b JOIN dining_tables dt ON dt.id = b.table_id WHERE b.id=$1`,
    [isEntryCode ? digits : numericId]
  );
  if (!row || row.customer_phone !== phone) {
    throw new HttpError(404, "Restaurant reservation not found for that booking ID and phone number.");
  }
  if (row.status === "cancelled") {
    return { status: "cancelled", booking_id: `TBL-${row.id}`, note: "Already cancelled." };
  }
  await query("UPDATE restaurant_bookings SET status='cancelled' WHERE id=$1", [row.id]);
  await audit(query, "table_booking_cancelled", "agent", { booking_id: `TBL-${row.id}` });
  notifyBookingSms(phone, `Zaffran & Clay: Your table reservation TBL-${row.id} has been cancelled.`);

  // Auto-notify the next waitlisted guest whose party fits the freed table/zone
  const [nextWait] = await query(
    `SELECT id, customer_name, customer_phone FROM restaurant_waitlist
     WHERE status='waiting' AND party_size <= $1 AND (zone IS NULL OR zone = $2)
     ORDER BY created_at ASC LIMIT 1`,
    [row.party_size, row.zone]
  );
  if (nextWait) {
    await query("UPDATE restaurant_waitlist SET status='notified' WHERE id=$1", [nextWait.id]);
    notifyBookingSms(
      nextWait.customer_phone,
      `Zaffran & Clay: Good news ${nextWait.customer_name}! A table just opened up for your party. Open our AI Voice Concierge to confirm.`
    );
  }
  return { status: "cancelled", booking_id: `TBL-${row.id}`, waitlist_notified: Boolean(nextWait) };
}

export async function joinTableWaitlist({ customer_name, customer_phone, party_size, preferred_time, zone } = {}) {
  const phone = canonPhone(customer_phone);
  const size = Number(party_size);
  if (!customer_name || phone.length < 7 || !Number.isInteger(size) || size < 1) {
    throw new HttpError(400, "customer_name, customer_phone (7+ digits), and party_size are required.");
  }
  const isoTime = parseFutureReservationTime(preferred_time);
  const cleanZone = zone && ["main_hall", "courtyard", "spice_counter", "maharaja_alcove"].includes(String(zone).toLowerCase())
    ? String(zone).toLowerCase()
    : null;
  const [row] = await query(
    `INSERT INTO restaurant_waitlist (customer_name, customer_phone, party_size, preferred_time, zone)
     VALUES ($1,$2,$3,$4::timestamptz,$5) RETURNING id`,
    [String(customer_name).trim(), phone, size, isoTime, cleanZone]
  );
  await audit(query, "waitlist_joined", "agent", { waitlist_id: `WL-${row.id}`, party_size: size });
  return { status: "waitlisted", waitlist_id: `WL-${row.id}`, message: "Added to waitlist; you will be texted automatically if a table opens." };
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
    bookings: bookings.map((b) => ({
      ...b,
      booking_id: `TBL-${b.id}`,
      entry_id: b.entry_code ? `#${b.entry_code}` : null,
    })),
  };
}

export async function adminCancelTableBooking(id) {
  const numericId = Number(String(id || "").toUpperCase().replace(/^TBL-/, ""));
  if (!Number.isInteger(numericId)) throw new HttpError(400, "Valid booking ID is required.");
  const [row] = await query(
    `SELECT b.id, b.customer_phone, b.status, b.party_size, dt.zone
     FROM restaurant_bookings b JOIN dining_tables dt ON dt.id = b.table_id WHERE b.id=$1`,
    [numericId]
  );
  if (!row) throw new HttpError(404, "Reservation not found.");
  await query("UPDATE restaurant_bookings SET status='cancelled' WHERE id=$1", [row.id]);
  await audit(query, "table_booking_cancelled", "admin", { booking_id: `TBL-${row.id}` });
  const [nextWait] = await query(
    `SELECT id, customer_name, customer_phone FROM restaurant_waitlist
     WHERE status='waiting' AND party_size <= $1 AND (zone IS NULL OR zone = $2)
     ORDER BY created_at ASC LIMIT 1`,
    [row.party_size, row.zone]
  );
  if (nextWait) {
    await query("UPDATE restaurant_waitlist SET status='notified' WHERE id=$1", [nextWait.id]);
    notifyBookingSms(nextWait.customer_phone, `Zaffran & Clay: A table in ${row.zone} just opened up! Reply or call us to claim your spot.`);
    await audit(query, "waitlist_notified", "admin", { waitlist_id: nextWait.id, customer_name: nextWait.customer_name });
  }
  return { status: "cancelled", booking_id: `TBL-${row.id}` };
}

export async function adminDeleteTableBooking(id) {
  const numericId = Number(String(id || "").toUpperCase().replace(/^TBL-/, ""));
  if (!Number.isInteger(numericId)) throw new HttpError(400, "Valid booking ID is required.");
  await query("DELETE FROM restaurant_bookings WHERE id=$1", [numericId]);
  await audit(query, "table_booking_deleted", "admin", { booking_id: `TBL-${numericId}` });
  return { status: "deleted", booking_id: `TBL-${numericId}` };
}

export async function adminListTables() {
  const tables = await query("SELECT id, table_number, zone, capacity FROM dining_tables ORDER BY zone, table_number");
  return { tables };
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
  const holidays = await query("SELECT id, holiday_date, reason FROM restaurant_holidays ORDER BY holiday_date ASC");
  return { holidays };
}

export async function adminAddHoliday({ holiday_date, reason } = {}) {
  const d = String(holiday_date || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    throw new HttpError(400, "Valid holiday_date (YYYY-MM-DD) is required.");
  }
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
