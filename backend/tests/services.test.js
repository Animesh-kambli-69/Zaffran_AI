import { test, before, after } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.PGLITE_DIR = "memory";

const { initDb, closeDb } = await import("../src/db/index.js");
const { migrate, ensureSlots, seedDemo } = await import("../src/db/schema.js");
const svc = await import("../src/services/index.js");
const { lastDevOtp } = await import("../src/services/sms.service.js");
const { handleMcp } = await import("../src/services/mcp.service.js");

before(async () => {
  await initDb();
  await migrate();
  await ensureSlots(10);
  await seedDemo();
});
after(closeDb);

const JANE = { full_name: "Jane Doe", phone_number: "(415) 555-0199", date_of_birth: "1990-04-12" };

async function verifyJane() {
  const start = await svc.identityStart(JANE);
  assert.equal(start.otp_sent, true);
  const res = await svc.identityConfirmOtp({ phone_number: JANE.phone_number, code: lastDevOtp.value });
  assert.equal(res.verified, true);
  return res.verification_token;
}

test("identity: wrong DOB fails generically and never reveals which field was wrong", async () => {
  const r = await svc.identityStart({ ...JANE, date_of_birth: "1991-01-01" });
  assert.equal(r.verified, false);
  assert.equal(r.reason, "We couldn't verify those details.");
});

test("identity: unknown phone looks identical to wrong DOB", async () => {
  const r = await svc.identityStart({ full_name: "Nobody Here", phone_number: "4155559999", date_of_birth: "1980-01-01" });
  assert.deepEqual(r, { verified: false, reason: "We couldn't verify those details." });
});

test("identity: correct details + correct OTP issues a token; wrong OTP does not", async () => {
  await svc.identityStart({ full_name: "John Smith", phone_number: "4155550142", date_of_birth: "1985-09-30" });
  const bad = await svc.identityConfirmOtp({ phone_number: "4155550142", code: "000000" });
  assert.equal(bad.verified, false);
  const good = await svc.identityConfirmOtp({ phone_number: "4155550142", code: lastDevOtp.value });
  assert.equal(good.verified, true);
  assert.ok(good.verification_token.length >= 32);
  assert.equal(JSON.stringify(good).includes("4155550142"), false, "token response must not echo the phone number");
});

test("identity: lockout after repeated failures", async () => {
  const bad = { full_name: "Jane Doe", phone_number: "4155550177", date_of_birth: "2000-01-01" };
  for (let i = 0; i < 5; i++) await svc.identityStart(bad);
  await assert.rejects(() => svc.identityStart(bad), (e) => e.status === 429);
});

test("modifying records without a token is rejected", async () => {
  await assert.rejects(() => svc.cancelBooking({ booking_id: "BK-1001" }), (e) => e.status === 401);
  await assert.rejects(() => svc.listMyBookings({}), (e) => e.status === 401);
  await assert.rejects(() => svc.rescheduleBooking({ booking_id: "BK-1001", new_slot_id: "x" }), (e) => e.status === 401);
});

test("a verified patient cannot touch someone else's appointment", async () => {
  // book one for John (new token for John), then try to cancel it as Jane
  const john = await svc.createBooking({ slot_id: (await svc.listSlots({})).slots[1].id, full_name: "Temp Person", phone_number: "4155550555", date_of_birth: "1999-01-01" });
  const token = await verifyJane();
  await assert.rejects(() => svc.cancelBooking({ booking_id: john.booking_id, verification_token: token }), (e) => e.status === 404);
});

test("book + double-book conflict is prevented under concurrency", async () => {
  const slot = (await svc.listSlots({})).slots[2];
  const attempt = (n) => svc.createBooking({ slot_id: slot.id, full_name: `Racer ${n}`, phone_number: `41555510${n}0`, date_of_birth: "1990-01-01" });
  const results = await Promise.allSettled([attempt(1), attempt(2), attempt(3)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(results.filter((r) => r.status === "rejected").every((r) => r.reason.status === 409));
});

test("existing patient's phone cannot be booked without verification", async () => {
  const slot = (await svc.listSlots({})).slots[3];
  await assert.rejects(
    () => svc.createBooking({ slot_id: slot.id, full_name: "Jane Doe", phone_number: JANE.phone_number }),
    (e) => e.status === 403
  );
});

test("verified reschedule then cancel releases slots", async () => {
  const token = await verifyJane();
  const mine = await svc.listMyBookings({ verification_token: token });
  assert.equal(mine.bookings[0].booking_id, "BK-1001");
  const target = (await svc.listSlots({})).slots[5];
  const moved = await svc.rescheduleBooking({ booking_id: "BK-1001", new_slot_id: target.id, verification_token: token });
  assert.equal(moved.status, "rescheduled");
  await assert.rejects(
    () => svc.rescheduleBooking({ booking_id: "BK-1001", new_slot_id: target.id, verification_token: token }),
    (e) => e.status === 409
  );
  const cancelled = await svc.cancelBooking({ booking_id: "BK-1001", verification_token: token });
  assert.equal(cancelled.status, "cancelled");
  const freed = (await svc.listSlots({ date_str: target.date_str })).slots.some((s) => s.id === target.id);
  assert.equal(freed, true);
});

test("handoff ticket lifecycle feeds transfer success rate", async () => {
  const t = await svc.createHandoff({ call_id: "C1", reason: "asked for human", summary: "wants a person" });
  await svc.updateHandoff(t.ticket_id, { transfer_status: "completed" });
  const t2 = await svc.createHandoff({ call_id: "C2", reason: "x", summary: "y" });
  await svc.updateHandoff(t2.ticket_id, { transfer_status: "failed_callback_scheduled" });
  const s = await svc.stats();
  assert.equal(s.transfer_success_rate, 0.5);
});

test("call log upsert + real p95 across turns", async () => {
  await svc.upsertCall({ call_id: "L1", channel: "phone", resolved: true, turn_latencies_ms: [100, 200, 300, 400, 5000], total_cost_usd: 0.01 });
  const s = await svc.stats();
  assert.ok(s.p95_latency_ms >= 400);
  assert.equal(s.phone_calls >= 1, true);
});

test("MCP: unknown tool and error mapping", async () => {
  const unknown = await handleMcp({ method: "tools/call", params: { name: "nope", arguments: {} } });
  assert.equal(unknown.error.code, -32601);
  const denied = await handleMcp({ method: "tools/call", params: { name: "booking_cancel", arguments: { booking_id: "BK-1" } } });
  assert.equal(denied.result.isError, true);
  assert.equal(denied.result.statusCode, 401);
  const list = await handleMcp({ method: "tools/list" });
  assert.ok(list.result.tools.length >= 8);
});

test("MCP restaurant tools: edge cases, 90m overlap, capacity, book & cancel", async () => {
  const future = new Date(Date.now() + 48 * 3600 * 1000);
  future.setMinutes(0, 0, 0);
  const t0 = future.toISOString();
  const tOverlap = new Date(future.getTime() + 45 * 60 * 1000).toISOString();

  // 1. Invalid & past timestamps return clean 400 (never 500)
  const badDate = await handleMcp({ method: "tools/call", params: { name: "restaurant_check_availability", arguments: { party_size: 2, reservation_time: "not-a-date" } } });
  assert.equal(badDate.result.isError, true);
  assert.equal(badDate.result.statusCode, 400);

  const pastDate = await handleMcp({ method: "tools/call", params: { name: "restaurant_check_availability", arguments: { party_size: 2, reservation_time: "2020-01-01T19:00:00Z" } } });
  assert.equal(pastDate.result.isError, true);
  assert.equal(pastDate.result.statusCode, 400);

  // 2. Oversized party (45) returns clean reason instead of empty confusion
  const huge = await handleMcp({ method: "tools/call", params: { name: "restaurant_check_availability", arguments: { party_size: 45, reservation_time: t0 } } });
  assert.equal(huge.result.isError, false);
  assert.equal(huge.result.content.available, false);
  assert.match(huge.result.content.reason, /seats 12/i);

  // 3. Valid availability -> book -> 90m overlap rejected with 409 -> cancel -> available again
  const avail = await handleMcp({ method: "tools/call", params: { name: "restaurant_check_availability", arguments: { party_size: 2, reservation_time: t0, zone: "courtyard" } } });
  assert.equal(avail.result.content.available, true);
  const tableId = avail.result.content.tables[0].table_id;

  // Capacity exceeded on 2-top patio table
  const overCap = await handleMcp({ method: "tools/call", params: { name: "restaurant_create_booking", arguments: { table_id: tableId, customer_name: "Test", customer_phone: "5125550199", party_size: 6, reservation_time: t0 } } });
  assert.equal(overCap.result.statusCode, 400);

  // Book cleanly
  const booked = await handleMcp({ method: "tools/call", params: { name: "restaurant_create_booking", arguments: { table_id: tableId, customer_name: "Test Guest", customer_phone: "5125550199", party_size: 2, reservation_time: t0 } } });
  assert.equal(booked.result.isError, false);
  assert.match(booked.result.content.booking_id, /^TBL-\d+$/);

  // 45 minutes later overlaps the 90m window -> 409 Conflict
  const overlap = await handleMcp({ method: "tools/call", params: { name: "restaurant_create_booking", arguments: { table_id: tableId, customer_name: "Other Guest", customer_phone: "5125550100", party_size: 2, reservation_time: tOverlap } } });
  assert.equal(overlap.result.statusCode, 409);

  // Cancel cleanly
  const cancelled = await handleMcp({ method: "tools/call", params: { name: "restaurant_cancel_booking", arguments: { booking_id: booked.result.content.booking_id, customer_phone: "5125550199" } } });
  assert.equal(cancelled.result.isError, false);
  assert.equal(cancelled.result.content.status, "cancelled");
});
