import crypto from "crypto";
import { query, tx } from "../db/index.js";
import { HttpError } from "../utils/httpError.js";
import { sha256 } from "../utils/crypto.js";
import { applyFault, audit, canonPhone, ISO_DATE, words } from "../utils/helpers.js";
import { sendSms } from "./sms.service.js";
import { getSettings } from "./settings.service.js";

const OTP_TTL_MIN = Number(process.env.OTP_TTL_MIN || 5);
const VERIFY_TTL_MIN = Number(process.env.VERIFY_TTL_MIN || 15);
const MAX_OTP_ATTEMPTS = 3;
const MAX_FAILURES = 5;
const GENERIC_FAIL = { verified: false, reason: "We couldn't verify those details." };

async function assertNotLocked(q, phone) {
  const [{ n }] = await q(
    "SELECT COUNT(*)::int AS n FROM verify_failures WHERE phone_number=$1 AND created_at > now() - interval '15 minutes'",
    [phone]
  );
  if (n >= MAX_FAILURES) {
    throw new HttpError(429, "Too many failed verification attempts. Please try again later or speak to a human.");
  }
}

const recordFailure = (q, phone) => q("INSERT INTO verify_failures (phone_number) VALUES ($1)", [phone]);

async function issueToken(q, customer) {
  const token = crypto.randomBytes(32).toString("hex");
  await q(
    `INSERT INTO verified_sessions (token_hash, customer_id, expires_at) VALUES ($1,$2, now() + ($3 || ' minutes')::interval)`,
    [sha256(token), customer.id, String(VERIFY_TTL_MIN)]
  );
  return {
    verified: true,
    verification_token: token,
    customer: { full_name: customer.full_name },
    expires_in_seconds: VERIFY_TTL_MIN * 60,
  };
}

export async function identityStart({ full_name, phone_number, date_of_birth, simulate_fault } = {}) {
  await applyFault(simulate_fault);
  const phone = canonPhone(phone_number);
  if (phone.length < 7 || !full_name || !date_of_birth) {
    throw new HttpError(400, "full_name, phone_number and date_of_birth are required.");
  }
  if (!ISO_DATE.test(String(date_of_birth))) {
    throw new HttpError(400, "date_of_birth must be formatted YYYY-MM-DD.");
  }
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
      return GENERIC_FAIL;
    }
    if (!settings.require_otp) {
      await audit(q, "identity_verified", "agent", { customer_id: c.id, method: "dob" });
      return issueToken(q, c);
    }
    const recent = await q(
      "SELECT COUNT(*)::int AS n FROM otp_challenges WHERE phone_number=$1 AND created_at > now() - interval '15 minutes'",
      [phone]
    );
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

export async function verifiedCustomer(q, token) {
  if (!token) return null;
  const [c] = await q(
    `SELECT c.* FROM verified_sessions v JOIN customers c ON c.id = v.customer_id WHERE v.token_hash=$1 AND v.expires_at > now()`,
    [sha256(token)]
  );
  return c || null;
}

export async function requireVerified(q, token) {
  const c = await verifiedCustomer(q, token);
  if (!c) throw new HttpError(401, "identity_not_verified: the caller must complete identity verification first.");
  return c;
}

export async function purgeExpired() {
  await query("DELETE FROM verified_sessions WHERE expires_at < now() - interval '1 hour'");
  await query("DELETE FROM otp_challenges WHERE expires_at < now() - interval '1 hour'");
  await query("DELETE FROM verify_failures WHERE created_at < now() - interval '1 day'");
}
