import { exec, query } from "./index.js";

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone_number TEXT UNIQUE NOT NULL,
  email TEXT,
  dob TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS slots (
  id TEXT PRIMARY KEY,
  date_str TEXT NOT NULL,
  time_str TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  service_type TEXT NOT NULL,
  is_booked BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_slots_lookup ON slots (date_str, is_booked);
CREATE SEQUENCE IF NOT EXISTS booking_seq START 2000;
CREATE SEQUENCE IF NOT EXISTS ticket_seq START 1000;
CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers(id),
  slot_id TEXT NOT NULL REFERENCES slots(id),
  status TEXT NOT NULL DEFAULT 'confirmed',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Database-level guarantee against double booking.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_slot ON appointments (slot_id) WHERE status <> 'cancelled';
CREATE TABLE IF NOT EXISTS handoff_tickets (
  id TEXT PRIMARY KEY,
  call_id TEXT NOT NULL,
  customer_phone TEXT,
  reason TEXT NOT NULL,
  summary TEXT NOT NULL,
  transfer_status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS call_logs (
  call_id TEXT PRIMARY KEY,
  channel TEXT,
  caller_number TEXT,
  customer_name TEXT,
  workflow TEXT,
  handoff_status TEXT,
  resolved BOOLEAN NOT NULL DEFAULT false,
  turn_count INT NOT NULL DEFAULT 0,
  p95_latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  guard_blocks INT NOT NULL DEFAULT 0,
  turn_latencies_ms JSONB NOT NULL DEFAULT '[]',
  transcript JSONB NOT NULL DEFAULT '[]',
  tool_logs JSONB NOT NULL DEFAULT '[]',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS settings (
  id INT PRIMARY KEY CHECK (id = 1),
  data JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS otp_challenges (
  id SERIAL PRIMARY KEY,
  phone_number TEXT NOT NULL,
  customer_id INT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  consumed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_challenges (phone_number, created_at);
CREATE TABLE IF NOT EXISTS verified_sessions (
  token_hash TEXT PRIMARY KEY,
  customer_id INT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS verify_failures (
  id SERIAL PRIMARY KEY,
  phone_number TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_failures_phone ON verify_failures (phone_number, created_at);
CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dining_tables (
  id SERIAL PRIMARY KEY,
  table_number TEXT NOT NULL UNIQUE,
  capacity INT NOT NULL CHECK (capacity > 0),
  zone TEXT NOT NULL CHECK (zone IN ('main_hall', 'courtyard', 'spice_counter', 'maharaja_alcove', 'indoor', 'patio'))
);
CREATE TABLE IF NOT EXISTS restaurant_bookings (
  id SERIAL PRIMARY KEY,
  table_id INT NOT NULL REFERENCES dining_tables(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  party_size INT NOT NULL CHECK (party_size > 0),
  reservation_time TIMESTAMPTZ NOT NULL,
  duration_minutes INT NOT NULL DEFAULT 90,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  special_requests TEXT,
  entry_code TEXT,
  checked_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_table_time_active
  ON restaurant_bookings (table_id, reservation_time) WHERE status = 'confirmed';
CREATE TABLE IF NOT EXISTS restaurant_waitlist (
  id SERIAL PRIMARY KEY,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  party_size INT NOT NULL CHECK (party_size > 0),
  preferred_time TIMESTAMPTZ NOT NULL,
  zone TEXT,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS restaurant_holidays (
  id SERIAL PRIMARY KEY,
  holiday_date TEXT NOT NULL UNIQUE,
  reason TEXT NOT NULL DEFAULT 'Restaurant Closed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS guest_users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'guest',
  loyalty_tier TEXT NOT NULL DEFAULT 'Chef''s Table Member',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS guest_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INT NOT NULL REFERENCES guest_users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS guest_preferences (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES guest_users(id) ON DELETE CASCADE,
  pref_type TEXT NOT NULL,
  pref_value TEXT NOT NULL,
  source_label TEXT NOT NULL DEFAULT 'Saved Preference',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS guest_service_requests (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES guest_users(id) ON DELETE CASCADE,
  req_type TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

const SERVICES = [
  ["consultation", "Dr. Maya Patel"],
  ["dental_cleaning", "Dr. Alex Rivera"],
  ["follow_up", "Dr. Maya Patel"],
];
const WEEKDAY_TIMES = ["09:00", "10:30", "14:00", "15:30"];
const SATURDAY_TIMES = ["09:00", "10:30"];

function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Idempotently make sure bookable slots exist for the next N days (Sundays closed). */
export async function ensureSlots(days = 14) {
  const today = new Date();
  for (let off = 0; off <= days; off++) {
    const d = new Date(today);
    d.setDate(today.getDate() + off);
    if (d.getDay() === 0) continue;
    const date = isoDate(d);
    const times = d.getDay() === 6 ? SATURDAY_TIMES : WEEKDAY_TIMES;
    for (let i = 0; i < times.length; i++) {
      const [service, provider] = SERVICES[(i + off) % SERVICES.length];
      const id = `S-${date.replaceAll("-", "")}-${times[i].replace(":", "")}`;
      await query(
        `INSERT INTO slots (id, date_str, time_str, provider_name, service_type) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
        [id, date, times[i], provider, service]
      );
    }
  }
}

export async function migrate() {
  await exec(SCHEMA);
  // Ensure existing databases allow the Indian fine-dining zones & entry_code check-in
  await query("ALTER TABLE dining_tables DROP CONSTRAINT IF EXISTS dining_tables_zone_check").catch(() => {});
  await query(
    "ALTER TABLE dining_tables ADD CONSTRAINT dining_tables_zone_check CHECK (zone IN ('main_hall', 'courtyard', 'spice_counter', 'maharaja_alcove', 'indoor', 'patio'))"
  ).catch(() => {});
  await query("ALTER TABLE restaurant_bookings ADD COLUMN IF NOT EXISTS entry_code TEXT").catch(() => {});
  await query("ALTER TABLE restaurant_bookings ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ").catch(() => {});
  const tables = [
    ["M1", 2, "main_hall"],
    ["M2", 4, "main_hall"],
    ["C1", 2, "courtyard"],
    ["C2", 4, "courtyard"],
    ["S1", 4, "spice_counter"],
    ["A1", 12, "maharaja_alcove"],
  ];
  for (const [num, cap, zone] of tables) {
    await query(
      `INSERT INTO dining_tables (table_number, capacity, zone) VALUES ($1,$2,$3) ON CONFLICT (table_number) DO NOTHING`,
      [num, cap, zone]
    );
  }
}

/** Demo data only when SEED_DEMO_DATA=true (default in dev, off in production). */
export async function seedDemo() {
  const [{ n }] = await query("SELECT COUNT(*)::int AS n FROM customers");
  if (n > 0) return;
  await query(
    `INSERT INTO customers (full_name, phone_number, email, dob) VALUES
     ('Jane Doe', '4155550199', 'jane.doe@example.com', '1990-04-12'),
     ('John Smith', '4155550142', 'john.smith@example.com', '1985-09-30')`
  );
  const [slot] = await query("SELECT id FROM slots WHERE is_booked=false AND date_str > $1 ORDER BY date_str, time_str LIMIT 1", [
    isoDate(new Date()),
  ]);
  if (slot) {
    await query("UPDATE slots SET is_booked=true WHERE id=$1", [slot.id]);
    await query(
      `INSERT INTO appointments (id, customer_id, slot_id, status, notes) VALUES ('BK-1001', 1, $1, 'confirmed', 'Initial consultation')`,
      [slot.id]
    );
  }
}
