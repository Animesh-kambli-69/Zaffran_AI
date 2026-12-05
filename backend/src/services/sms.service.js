import { HttpError } from "../utils/httpError.js";

export const lastDevOtp = { value: null }; // exposed for tests only (NODE_ENV=test)

/** Convert a stored 10-digit number to E.164 using DEFAULT_COUNTRY_CODE (default +1). */
export function toE164(canonical) {
  const cc = process.env.DEFAULT_COUNTRY_CODE || "+1";
  return canonical.startsWith("+") ? canonical : `${cc}${canonical}`;
}

export async function sendSms(toCanonical, body) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_SMS_FROM || process.env.TWILIO_PHONE_NUMBER;
  if (sid && token && from) {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: toE164(toCanonical), From: from, Body: body }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new HttpError(502, "SMS provider rejected the message.");
    return { delivery: "sms" };
  }
  if (process.env.NODE_ENV === "production") {
    throw new HttpError(503, "SMS delivery is not configured, so the verification code cannot be sent.");
  }
  // Development only: never enabled in production.
  console.warn(`[DEV OTP] ${body} (to ${toE164(toCanonical)})`);
  if (process.env.NODE_ENV === "test") lastDevOtp.value = body.match(/\d{6}/)?.[0] ?? null;
  return { delivery: "console" };
}
