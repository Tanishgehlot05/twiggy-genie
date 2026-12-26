import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
const migrationsFolder = path.join(process.cwd(), "drizzle");

/** Hosted Postgres when DATABASE_URL is set. Otherwise an embedded Postgres, so local setup needs no server. */
async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    // prepare:false keeps this compatible with transaction poolers such as Neon's.
    return drizzle(postgres(url, { prepare: false, max: 5 }), { schema }) as unknown as Db;
  }
  if (process.env.VERCEL) throw new Error("DATABASE_URL is required in production");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dir = process.env.PGLITE_DIR ?? ".data/pg";
  if (dir !== "memory") await mkdir(path.dirname(dir), { recursive: true });
  const local = drizzle(dir === "memory" ? new PGlite() : new PGlite(dir), { schema });
  await migrate(local, { migrationsFolder });
  const db = local as unknown as Db;
  await seed(db);
  return db;
}

type RawRestaurant = { id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number };
type RawDish = { id: string; restaurant_id: string; name: string; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean; spice_level: number; allergens?: string[]; price: number; prep_minutes: number; rating: number };

const readData = async <T>(file: string): Promise<T[]> => JSON.parse(await readFile(path.join(process.cwd(), "data", file), "utf8"));

/** Safe to run again: existing rows are left alone. */
export async function seed(db: Db) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.dishes);
  if (n >= 3000) return;
  const rs = await readData<RawRestaurant>("restaurants.json");
  const ds = await readData<RawDish>("dishes.json");
  await db.insert(schema.restaurants).values(rs.map(({ open_hours, is_open, price_band, ...r }) => ({
    ...r, openHours: open_hours, isOpen: is_open, priceBand: price_band,
  }))).onConflictDoNothing();
  for (let i = 0; i < ds.length; i += 500) {
    await db.insert(schema.dishes).values(ds.slice(i, i + 500).map((d) => ({
      id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level, allergens: d.allergens ?? null, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
    }))).onConflictDoNothing();
  }
}

const cache = globalThis as unknown as { twiggyDb?: Promise<Db> };
export function getDb(): Promise<Db> {
  cache.twiggyDb ??= connect().catch((e) => { cache.twiggyDb = undefined; throw e; });
  return cache.twiggyDb;
}
export * from "./schema";
