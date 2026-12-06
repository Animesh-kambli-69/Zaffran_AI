import { query } from "../db/index.js";
import { HttpError } from "../utils/httpError.js";
import { audit } from "../utils/helpers.js";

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
