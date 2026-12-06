import { exec, query } from "./index.js";
import { SCHEMA } from "./ddl.js";
import { ensureSlots, seedDefaultTables, seedDemo } from "./seed.js";

export { SCHEMA, ensureSlots, seedDemo };

export async function migrate() {
  await exec(SCHEMA);
  await query("ALTER TABLE dining_tables DROP CONSTRAINT IF EXISTS dining_tables_zone_check").catch(() => {});
  await query(
    "ALTER TABLE dining_tables ADD CONSTRAINT dining_tables_zone_check CHECK (zone IN ('main_hall', 'courtyard', 'spice_counter', 'maharaja_alcove', 'indoor', 'patio'))"
  ).catch(() => {});
  await query("ALTER TABLE restaurant_bookings ADD COLUMN IF NOT EXISTS entry_code TEXT").catch(() => {});
  await query("ALTER TABLE restaurant_bookings ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ").catch(() => {});
  await seedDefaultTables();
}
