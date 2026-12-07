// Database connection layer:
// - Uses real PostgreSQL (e.g., Neon) when DATABASE_URL is set.
// - Falls back to embedded PostgreSQL (PGlite) locally so no Docker/Postgres install is needed.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import { PGlite } from "@electric-sql/pglite";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

// Holds the single active database connection (singleton).
let activeDb = null;

/**
 * Normalizes legacy SSL modes (require/prefer/verify-ca) to verify-full
 * so the `pg` library does not print security deprecation warnings.
 */
function normalizeSslMode(databaseUrl) {
  return databaseUrl.replace(
    /([?&])sslmode=(prefer|require|verify-ca)(?=&|$)/i,
    "$1sslmode=verify-full"
  );
}

/** Connects to a real PostgreSQL server using a connection pool. */
function createPostgresDb(databaseUrl) {
  const pool = new pg.Pool({
    connectionString: normalizeSslMode(databaseUrl),
    max: Number(process.env.PG_POOL_MAX || 10),
    ssl: process.env.PG_SSL === "true" ? { rejectUnauthorized: false } : undefined,
  });

  return {
    kind: "postgres",

    // Runs a parameterized SQL query and returns the matching rows.
    query: async (sql, params) => {
      const result = await pool.query(sql, params);
      return result.rows;
    },

    // Runs raw multi-statement SQL (used to create tables on startup).
    exec: async (sql) => {
      await pool.query(sql);
    },

    // Runs multiple queries inside one safe BEGIN / COMMIT / ROLLBACK transaction.
    tx: async (callback) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const runInTx = async (sql, params) => {
          const result = await client.query(sql, params);
          return result.rows;
        };
        const output = await callback(runInTx);
        await client.query("COMMIT");
        return output;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    close: () => pool.end(),
  };
}

/** Starts an embedded local PostgreSQL instance (in memory for tests, or on disk for local dev). */
async function createLocalPgliteDb() {
  const useMemory = process.env.PGLITE_DIR === "memory";
  const storageDir = useMemory ? undefined : process.env.PGLITE_DIR || path.join(currentDir, "data", "pgdata");

  if (storageDir) {
    fs.mkdirSync(storageDir, { recursive: true });
  }

  const pglite = storageDir ? new PGlite(storageDir) : new PGlite();
  await pglite.waitReady;

  return {
    kind: storageDir ? "pglite-file" : "pglite-memory",

    query: async (sql, params) => {
      const result = await pglite.query(sql, params);
      return result.rows;
    },

    exec: async (sql) => {
      await pglite.exec(sql);
    },

    tx: (callback) =>
      pglite.transaction((transaction) =>
        callback(async (sql, params) => {
          const result = await transaction.query(sql, params);
          return result.rows;
        })
      ),

    close: () => pglite.close(),
  };
}

/** Initializes the database once and reuses it on future calls. */
export async function initDb() {
  if (activeDb) return activeDb;

  if (process.env.DATABASE_URL) {
    activeDb = createPostgresDb(process.env.DATABASE_URL);
  } else {
    activeDb = await createLocalPgliteDb();
  }

  return activeDb;
}

export const query = (sql, params = []) => activeDb.query(sql, params);
export const exec = (sql) => activeDb.exec(sql);
export const tx = (callback) => activeDb.tx(callback);
export const dbKind = () => activeDb?.kind;

export async function closeDb() {
  if (activeDb) {
    await activeDb.close();
  }
  activeDb = null;
}
