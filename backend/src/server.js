import { initDb, closeDb, dbKind } from "./db/index.js";
import { migrate, ensureSlots, seedDemo } from "./db/schema.js";
import { purgeExpired } from "./services/index.js";
import { assertProductionConfig } from "./middleware/auth.js";
import { createApp } from "./app.js";

assertProductionConfig();
await initDb();
await migrate();
await ensureSlots(14);
if (process.env.SEED_DEMO_DATA ? process.env.SEED_DEMO_DATA === "true" : process.env.NODE_ENV !== "production") {
  await seedDemo();
}

const timers = [
  setInterval(() => ensureSlots(14).catch((e) => console.error("ensureSlots", e)), 6 * 3600 * 1000),
  setInterval(() => purgeExpired().catch((e) => console.error("purge", e)), 3600 * 1000),
];

const PORT = process.env.PORT || 8000;
const server = createApp().listen(PORT, () => {
  console.log(`Backend + MCP running on :${PORT} (db: ${dbKind()})`);
});

server.on("error", async (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use. Stop the other process or set a different PORT.`);
  } else {
    console.error("Server failed to start:", err);
  }
  timers.forEach(clearInterval);
  await closeDb().catch(() => {});
  process.exit(1);
});

async function shutdown() {
  timers.forEach(clearInterval);
  server.close(async () => {
    await closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
