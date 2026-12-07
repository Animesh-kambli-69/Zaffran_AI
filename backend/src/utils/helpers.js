// Shared helper functions reused across all backend services.

import { HttpError } from "./httpError.js";
import { sendSms } from "../services/sms.service.js";

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Keeps only digits from a phone number and trims to the last 10 digits. */
export function canonPhone(phone) {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/** Formats a Date object as YYYY-MM-DD (defaults to today). */
export function todayStr(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Splits a name or phrase into lowercase alphabetic words for safe comparison. */
export function words(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Fault injection is only allowed in dev/test or when explicitly enabled. */
export function faultsEnabled() {
  return process.env.ENABLE_FAULT_INJECTION === "true" || process.env.NODE_ENV !== "production";
}

/** Simulates timeouts, server errors, or slot conflicts during reliability testing. */
export async function applyFault(faultName, { mutating = false } = {}) {
  if (!faultName || !faultsEnabled()) return;

  const mode = String(faultName).toLowerCase();
  if (mode === "timeout") {
    await new Promise((resolve) => setTimeout(resolve, 6000));
  }
  if (mode === "server_error") {
    throw new HttpError(503, "Upstream booking service temporarily unavailable.");
  }
  if (mode === "slot_conflict" && mutating) {
    throw new HttpError(409, "Selected slot was just booked by another caller.");
  }
}

/** Records an action in the immutable audit_log table. */
export function audit(runQuery, action, actor, detail = {}) {
  return runQuery("INSERT INTO audit_log (action, actor, detail) VALUES ($1, $2, $3)", [
    action,
    actor,
    JSON.stringify(detail),
  ]);
}

/** Translates raw PostgreSQL error codes into clean HTTP errors. */
export function mapDbError(error) {
  if (error?.code === "23505") return new HttpError(409, "That slot or table was just booked by someone else.");
  if (error?.code === "22007" || error?.code === "22P02") return new HttpError(400, "Invalid date/time or parameter format.");
  if (error?.code === "23503") return new HttpError(404, "Referenced table or record was not found.");
  return error;
}

/** Sends a non-blocking SMS notification (a failed SMS never breaks a booking). */
export function notifyBookingSms(phone, message) {
  if (!phone || process.env.NODE_ENV === "test") return;

  sendSms(phone, message).catch((error) => {
    console.warn("[sms] confirmation notification skipped:", error?.detail || error?.message || error);
  });
}

/** Validates that a reservation timestamp is valid ISO 8601 and not in the past. */
export function parseFutureReservationTime(rawTimestamp) {
  if (!rawTimestamp) {
    throw new HttpError(400, "reservation_time is required in ISO 8601 format (e.g. 2026-12-04T19:00:00Z).");
  }

  const parsedDate = new Date(rawTimestamp);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new HttpError(400, "Invalid reservation_time. Please provide a valid ISO 8601 timestamp.");
  }

  const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
  if (parsedDate.getTime() < fiveMinutesAgo) {
    throw new HttpError(400, "reservation_time cannot be in the past.");
  }

  return parsedDate.toISOString();
}
