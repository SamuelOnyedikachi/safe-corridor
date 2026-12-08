import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const url = process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/safecorridor";

const g = globalThis as unknown as { __pg?: ReturnType<typeof postgres> };
const client = g.__pg ?? postgres(url, { max: Number(process.env.DB_POOL_MAX ?? 10), prepare: false, onnotice: () => {} });
// Cached on globalThis in production too, so the custom server and Next route bundles in one process share a single pool.
g.__pg = client;

export const db = drizzle(client, { schema });
export const sql = client;
export { schema };
