import { query } from "./index.js";
import { todayStr } from "../utils/helpers.js";

const SERVICES = [
  ["consultation", "Dr. Maya Patel"],
  ["dental_cleaning", "Dr. Alex Rivera"],
  ["follow_up", "Dr. Maya Patel"],
];
const WEEKDAY_TIMES = ["09:00", "10:30", "14:00", "15:30"];
const SATURDAY_TIMES = ["09:00", "10:30"];

const DEFAULT_TABLES = [
  ["M1", 2, "main_hall"],
  ["M2", 4, "main_hall"],
  ["C1", 2, "courtyard"],
  ["C2", 4, "courtyard"],
  ["S1", 4, "spice_counter"],
  ["A1", 12, "maharaja_alcove"],
];

/** Idempotently ensure bookable slots exist for the next N days (Sundays closed). */
export async function ensureSlots(days = 14) {
  const today = new Date();
  for (let off = 0; off <= days; off++) {
    const d = new Date(today);
    d.setDate(today.getDate() + off);
    if (d.getDay() === 0) continue;
    const date = todayStr(d);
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

/** Idempotently ensure default Zaffran & Clay dining tables exist. */
export async function seedDefaultTables() {
  for (const [num, cap, zone] of DEFAULT_TABLES) {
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
    todayStr(),
  ]);
  if (slot) {
    await query("UPDATE slots SET is_booked=true WHERE id=$1", [slot.id]);
    await query(
      `INSERT INTO appointments (id, customer_id, slot_id, status, notes) VALUES ('BK-1001', 1, $1, 'confirmed', 'Initial consultation')`,
      [slot.id]
    );
  }
}
