import { createHash } from "node:crypto";
import { lt, sql } from "drizzle-orm";
import { getDb, rateLimits } from "./db";
import { RuleError } from "./errors";

/** Counts in the database, because serverless instances do not share memory. Addresses are stored only as hashes. */
export async function rateLimit(name: string, who: string, max: number, seconds: number) {
  const now = Date.now();
  const key = createHash("sha256").update(`${name}|${who}|${Math.floor(now / (seconds * 1000))}`).digest("hex");
  const db = await getDb();
  const [{ count }] = await db.insert(rateLimits).values({ key, count: 1, expiresAt: new Date(now + seconds * 1000) })
    .onConflictDoUpdate({ target: rateLimits.key, set: { count: sql`${rateLimits.count} + 1` } }).returning({ count: rateLimits.count });
  if (Math.random() < 0.01) await db.delete(rateLimits).where(lt(rateLimits.expiresAt, new Date(now)));
  if (count > max) throw new RuleError("RATE_LIMITED", "Too many requests. Please wait a little and try again.", { retry_after_seconds: seconds }, 429);
}

/** Vercel overwrites these headers, so a visitor cannot choose the value there. */
export const clientIp = (req: Request) => req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
