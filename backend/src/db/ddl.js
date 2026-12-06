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
