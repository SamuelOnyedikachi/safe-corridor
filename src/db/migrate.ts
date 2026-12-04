import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { readFileSync } from "fs";
import path from "path";

const url = process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/safecorridor";
const folder = path.join(process.cwd(), "drizzle");
const client = postgres(url, { max: 1, onnotice: () => {} });
await migrate(drizzle(client), { migrationsFolder: folder });

// Optional extensions (PostGIS, TimescaleDB, pgvector): guarded and idempotent, re-checked on every start so a database
// restored into the PostGIS/TimescaleDB image gets them even though its journal says 0007/0008 already ran.
try {
  await client.unsafe(readFileSync(path.join(folder, "extensions.sql"), "utf8"));
  const [ext] = await client`
    SELECT
      EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') AS postgis,
      EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') AS timescaledb,
      EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS vector`;
  console.log(`[migrate] extensions: postgis ${ext.postgis ? "on" : "off"}, timescaledb ${ext.timescaledb ? "on" : "off"}, pgvector ${ext.vector ? "on" : "off"}`);
} catch (e) {
  console.warn("[migrate] optional extensions skipped:", (e as Error).message);
}
console.log("[migrate] done");
await client.end();
