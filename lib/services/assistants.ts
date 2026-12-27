import { and, desc, eq, gt, gte, isNull, sql } from "drizzle-orm";
import { getDb, orders, tokens, type Db } from "../db";
import { RuleError } from "../errors";
import type { Access, User } from "./users";

const INDIA_MS = 5.5 * 3600_000;
/** Midnight in India, so a daily limit starts again when the user's day does. */
export function startOfDayInIndia(now = new Date()): Date {
  const local = new Date(now.getTime() + INDIA_MS);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - INDIA_MS);
}

/** What this assistant has spent today. A cancelled order gives its amount back. */
async function spentToday(db: Db, userId: string, assistant: string): Promise<number> {
  const [row] = await db.select({ total: sql<number>`coalesce(sum(${orders.total}), 0)::int` }).from(orders)
    .where(and(eq(orders.userId, userId), eq(orders.assistant, assistant), isNull(orders.cancelledAt), gte(orders.placedAt, startOfDayInIndia())));
  return row.total;
}

const OWN_HANDS = "The cart is saved, so the user can place this order on the Twiggy website.";
/** Why this assistant may not order this total, or null. The user's own browser and Genie have no such limit. */
export async function overLimit(db: Db, user: User, total: number): Promise<string | null> {
  const a = user.access;
  if (!a) return null;
  if (!a.canOrder) return `${a.name} may fill the cart but not place orders. ${OWN_HANDS}`;
  if (a.maxPerOrder != null && total > a.maxPerOrder) return `${a.name} may spend up to ₹${a.maxPerOrder} per order, and this one is ₹${total}. ${OWN_HANDS}`;
  if (a.maxPerDay != null) {
    const spent = await spentToday(db, user.id, a.id);
    if (spent + total > a.maxPerDay) return `${a.name} may spend up to ₹${a.maxPerDay} per day. It has spent ₹${spent} today, and this order is ₹${total}. ${OWN_HANDS}`;
  }
  return null;
}
export function assertMayCancel(user: User) {
  if (user.access && !user.access.canOrder) throw new RuleError("ASSISTANT_LIMIT", `${user.access.name} may not cancel orders. The user can do that on the Twiggy website.`);
}

export type Assistant = Access & { spentToday: number };
export async function listAssistants(user: User): Promise<Assistant[]> {
  const db = await getDb();
  const rows = await db.select().from(tokens).where(and(eq(tokens.userId, user.id), eq(tokens.kind, "mcp"), gt(tokens.expiresAt, new Date()))).orderBy(desc(tokens.expiresAt)).limit(20);
  return Promise.all(rows.map(async (t) => ({ id: t.hash, name: t.name, canOrder: t.canOrder, maxPerOrder: t.maxPerOrder, maxPerDay: t.maxPerDay, spentToday: await spentToday(db, user.id, t.hash) })));
}
/** Works at once, because every request looks its token up. */
export async function turnOffAssistant(user: User, id: string) {
  await (await getDb()).delete(tokens).where(and(eq(tokens.hash, id), eq(tokens.userId, user.id), eq(tokens.kind, "mcp")));
}
