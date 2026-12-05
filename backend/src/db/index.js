// Database layer: PostgreSQL (DATABASE_URL) in production, embedded Postgres (PGlite) for local dev/tests.
// Both speak the same SQL, so services.js is written once.
import fs from "fs";
import pg from "pg";
import { PGlite } from "@electric-sql/pglite";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let impl = null;

export async function initDb() {
  if (impl) return impl;
  if (process.env.DATABASE_URL) {
    const connectionString = process.env.DATABASE_URL.replace(
      /([?&])sslmode=(prefer|require|verify-ca)(?=&|$)/i,
      "$1sslmode=verify-full"
    );
    const pool = new pg.Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX || 10),
      ssl: process.env.PG_SSL === "true" ? { rejectUnauthorized: false } : undefined,
    });
    impl = {
      kind: "postgres",
      query: async (sql, params) => (await pool.query(sql, params)).rows,
      exec: async (sql) => {
        await pool.query(sql);
      },
      tx: async (fn) => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const out = await fn(async (sql, params) => (await client.query(sql, params)).rows);
          await client.query("COMMIT");
          return out;
        } catch (e) {
          await client.query("ROLLBACK").catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const dir = process.env.PGLITE_DIR === "memory" ? undefined : process.env.PGLITE_DIR || path.join(__dirname, "data", "pgdata");
    if (dir) fs.mkdirSync(dir, { recursive: true });
    const db = dir ? new PGlite(dir) : new PGlite();
    await db.waitReady;
    impl = {
      kind: dir ? "pglite-file" : "pglite-memory",
      query: async (sql, params) => (await db.query(sql, params)).rows,
      exec: async (sql) => {
        await db.exec(sql);
      },
      tx: (fn) => db.transaction((t) => fn(async (sql, params) => (await t.query(sql, params)).rows)),
      close: () => db.close(),
    };
  }
  return impl;
}

export const query = (sql, params = []) => impl.query(sql, params);
export const exec = (sql) => impl.exec(sql);
export const tx = (fn) => impl.tx(fn);
export const dbKind = () => impl?.kind;
export const closeDb = async () => {
  if (impl) await impl.close();
  impl = null;
};
