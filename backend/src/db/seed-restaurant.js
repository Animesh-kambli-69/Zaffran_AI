/**
 * Seeds PostgreSQL with realistic Mumbai / Indian fine-dining data for Zaffran & Clay
 * (Bandra West, Mumbai), leaving M2 (4-top Main Hall), C1 (2-top Courtyard), and S1 (4-top Spice Counter)
 * unreserved for live voice booking tests.
 */
import { initDb, query, closeDb, dbKind } from "./index.js";
import { migrate, ensureSlots } from "./schema.js";
import { ensureDemoGuest, hashPassword } from "../services/guest.service.js";

function isoAt(daysFromNow, hour) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

async function run() {
  await initDb();
  await migrate();
  await ensureSlots(14);
  await ensureDemoGuest();

  // Remove old Western demo tables if present
  await query("DELETE FROM dining_tables WHERE table_number IN ('T1','T2','T3','T4','P1','P2')").catch(() => {});

  const extraGuests = [
    ["Priya Deshmukh", "priya@zaffranandclay.in", "9820445566", "Royal Table Member"],
    ["Rohan Kulkarni", "rohan@zaffranandclay.in", "9819223344", "Gold Diner"],
    ["Ananya Nair", "ananya@zaffranandclay.in", "9833778899", "Royal Table Member"],
  ];
  for (const [name, email, phone, tier] of extraGuests) {
    await query(
      `INSERT INTO guest_users (name, email, phone, password_hash, role, loyalty_tier)
       VALUES ($1,$2,$3,$4,'guest',$5) ON CONFLICT (email) DO NOTHING`,
      [name, email, phone, hashPassword("password123"), tier]
    );
  }

  const tables = await query("SELECT id, table_number, capacity, zone FROM dining_tables ORDER BY id");
  const byNum = Object.fromEntries(tables.map((t) => [t.table_number, t]));

  // Seed bookings on M1, C2, and A1 — leaving M2, C1, and S1 COMPLETELY UNRESERVED!
  const sampleBookings = [
    [byNum.C2.id, "Aarav Sharma", "9820111223", 4, isoAt(1, 20), "Jain dinner for family; no onion or garlic"],
    [byNum.M1.id, "Priya Deshmukh", "9820445566", 2, isoAt(1, 20), "Anniversary dinner; extra spicy biryani"],
    [byNum.A1.id, "Rohan Kulkarni", "9819223344", 7, isoAt(1, 21), "Family celebration in Maharaja Alcove"],
    [byNum.M1.id, "Ananya Nair", "9833778899", 2, isoAt(2, 19), "Coastal seafood tasting"],
  ];

  for (const [tableId, name, phone, partySize, resTime, notes] of sampleBookings) {
    await query(
      `INSERT INTO restaurant_bookings (table_id, customer_name, customer_phone, party_size, reservation_time, status, special_requests)
       VALUES ($1,$2,$3,$4,$5::timestamptz,'confirmed',$6)
       ON CONFLICT DO NOTHING`,
      [tableId, name, phone, partySize, resTime, notes]
    );
  }

  console.log(`Seeded Zaffran & Clay (Mumbai) in PostgreSQL (${dbKind()})!`);
  console.log("Reserved: M1 (2-top Main Hall), C2 (4-top Courtyard), A1 (8-top Maharaja Alcove)");
  console.log("UNRESERVED for your testing: M2 (4-top Main Hall), C1 (2-top Courtyard), S1 (4-top Spice Counter)");
  await closeDb();
}

run().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
