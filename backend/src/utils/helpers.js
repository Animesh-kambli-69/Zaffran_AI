import { HttpError } from "./httpError.js";
import { sendSms } from "../services/sms.service.js";

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function canonPhone(p) {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.length > 10 ? d.slice(-10) : d;
}

export function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const words = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

export const faultsEnabled = () =>
  process.env.ENABLE_FAULT_INJECTION === "true" || process.env.NODE_ENV !== "production";

export async function applyFault(fault, { mutating = false } = {}) {
  if (!fault || !faultsEnabled()) return;
  const f = String(fault).toLowerCase();
  if (f === "timeout") await new Promise((r) => setTimeout(r, 6000));
  if (f === "server_error") throw new HttpError(503, "Upstream booking service temporarily unavailable.");
  if (f === "slot_conflict" && mutating) throw new HttpError(409, "Selected slot was just booked by another caller.");
}

export const audit = (q, action, actor, detail = {}) =>
  q("INSERT INTO audit_log (action, actor, detail) VALUES ($1,$2,$3)", [action, actor, JSON.stringify(detail)]);

export function mapDbError(e) {
  if (e?.code === "23505") return new HttpError(409, "That slot or table was just booked by someone else.");
  if (e?.code === "22007" || e?.code === "22P02") return new HttpError(400, "Invalid date/time or parameter format.");
  if (e?.code === "23503") return new HttpError(404, "Referenced table or record was not found.");
  return e;
}

export function notifyBookingSms(phone, message) {
  if (!phone || process.env.NODE_ENV === "test") return;
  sendSms(phone, message).catch((err) => {
    console.warn("[sms] confirmation notification skipped:", err?.detail || err?.message || err);
  });
}

export function parseFutureReservationTime(raw) {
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
