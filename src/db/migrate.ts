import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import path from "path";

const url = process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/safecorridor";
const client = postgres(url, { max: 1, onnotice: () => {} });
await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), "drizzle") });
console.log("[migrate] done");
await client.end();
