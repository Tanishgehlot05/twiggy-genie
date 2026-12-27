/** Applies migrations and seeds the hosted database. Run once per database: npm run db:setup */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../lib/db/schema";
import { eq } from "drizzle-orm";
import { profiles, seed, users, type Db } from "../lib/db";

try { process.loadEnvFile(".env.local"); } catch { /* the variable may already be set */ }
const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL first. Local development without it needs no setup.");
const client = postgres(url, { prepare: false, max: 1 });
const db = drizzle(client, { schema });
await migrate(db, { migrationsFolder: "drizzle" });
await seed(db as unknown as Db);

// Public test logins, listed in the README. Running this again puts their profiles back.
process.env.DATABASE_URL = url;
const { signUp } = await import("../lib/services/users");
const TEST_LOGINS = [
  { email: "veg@twiggy.test", profile: { name: "Veg Tester", city: "Bengaluru", address: "14 Indiranagar", diet: "veg", allergens: ["peanut"], budget: 500 } },
  { email: "nonveg@twiggy.test", profile: { name: "Nonveg Tester", city: "Mumbai", address: "8 Bandra West", diet: "nonveg", allergens: ["shellfish"], budget: 800 } },
];
for (const { email, profile } of TEST_LOGINS) {
  const [found] = await db.select().from(users).where(eq(users.email, email));
  if (found) await db.update(profiles).set({ ...profile, dislikes: [], vegDays: [] }).where(eq(profiles.userId, found.id));
  else await signUp(email, "twiggy-test-2026", profile);
}
console.log("Database is migrated and seeded, and the test logins are ready.");
await client.end();
process.exit(0);
