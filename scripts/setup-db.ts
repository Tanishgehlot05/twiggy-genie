/** Applies migrations and seeds the hosted database. Run once per database: npm run db:setup */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../lib/db/schema";
import { seed, type Db } from "../lib/db";

try { process.loadEnvFile(".env.local"); } catch { /* the variable may already be set */ }
const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL first. Local development without it needs no setup.");
const client = postgres(url, { prepare: false, max: 1 });
const db = drizzle(client, { schema });
await migrate(db, { migrationsFolder: "drizzle" });
await seed(db as unknown as Db);
console.log("Database is migrated and seeded.");
await client.end();
