import { randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { cartItems, carts, confirmations, getDb, orders, type Constraints } from "../db";
import { RuleError } from "../errors";
import { CONFIRMATION_TTL_MS, HIGH_VALUE_LIMIT } from "../policy";
import { assertMayCancel, overLimit } from "./assistants";
import { cartHash, cartView, inspectCart, readCart, type Cart, type Check } from "./cart";
import type { User } from "./users";

export type Order = typeof orders.$inferSelect;

function assertOrderable(cart: Cart, checks: Check[]) {
  if (!cart.lines.length) throw new RuleError("CART_EMPTY", "The cart is empty. Add a dish first.");
  const failed = checks.filter((c) => c.status === "fail");
  if (failed.length) throw new RuleError("CHECKS_FAILED", failed.map((c) => c.detail).join(". "), { checks });
}

export async function previewOrder(user: User, constraints: Constraints) {
  const db = await getDb();
  const cart = await readCart(db, user.id);
  const checks = cart.lines.length ? inspectCart(cart, user, constraints) : [];
  assertOrderable(cart, checks);
  // Only a warning here: the preview is still useful, and placeOrder is what refuses.
  const limit = await overLimit(db, user, cart.total);
  if (limit) checks.push({ check: "assistant limit", status: "warn", detail: limit });
  const id = `conf_${randomBytes(12).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);
  await db.insert(confirmations).values({ id, userId: user.id, cartHash: cartHash(cart, user), total: cart.total, constraints, expiresAt });
  return {
    confirmation_id: id, expires_at: expiresAt.toISOString(), ...cartView(cart, user), safety_receipt: checks,
    requires_second_confirmation: cart.total > HIGH_VALUE_LIMIT,
    next_step: limit ? "Show this preview to the user. This assistant cannot place it: tell them why, and offer something within the limit or the Twiggy website." : "Show this preview to the user and wait for a clear yes before calling place_order.",
  };
}

export async function placeOrder(user: User, confirmationId: string, confirmHighValue: boolean) {
  const db = await getDb();
  const order = await db.transaction(async (tx) => {
    // Lock order is always confirmation, then cart. A double click waits here and then finds the id used.
    const [conf] = await tx.select().from(confirmations)
      .where(and(eq(confirmations.id, confirmationId), eq(confirmations.userId, user.id))).for("update");
    if (!conf) throw new RuleError("CONFIRMATION_INVALID", "This confirmation id is not valid for this user. Call preview_order first.");
    if (conf.orderId) throw new RuleError("CONFIRMATION_USED", `This confirmation id already placed order ${conf.orderId}.`, { order_id: conf.orderId });
    if (conf.expiresAt.getTime() <= Date.now()) throw new RuleError("CONFIRMATION_EXPIRED", "This confirmation id has expired. Call preview_order again.");

    const cart = await readCart(tx, user.id, true);
    if (cartHash(cart, user) !== conf.cartHash) {
      throw new RuleError("CART_CHANGED", "The cart or address changed after the preview. Call preview_order again.");
    }
    assertOrderable(cart, inspectCart(cart, user, conf.constraints)); // the profile may have changed since the preview
    if (cart.total > HIGH_VALUE_LIMIT && !confirmHighValue) {
      throw new RuleError("HIGH_VALUE_CONFIRMATION_REQUIRED", `The total is ₹${cart.total}, above ₹${HIGH_VALUE_LIMIT}. Ask the user again, then call place_order with confirm_high_value set to true.`, { total: cart.total });
    }

    // The cart row is locked, so two orders sent together cannot both fit under the daily limit.
    const limit = await overLimit(tx, user, cart.total);
    if (limit) throw new RuleError("ASSISTANT_LIMIT", limit, { total: cart.total });

    const view = cartView(cart, user);
    const [made] = await tx.insert(orders).values({
      id: `ORD-${randomBytes(5).toString("hex").toUpperCase()}`, userId: user.id, restaurantId: cart.restaurant!.id, restaurantName: cart.restaurant!.name,
      items: cart.lines.map((l) => ({ dish_id: l.dish.id, name: l.dish.name, quantity: l.quantity, price: l.dish.price })),
      total: cart.total, address: `${user.address}, ${user.city}`, prepMinutes: view.prep_minutes, travelMinutes: view.travel_minutes, placedAt: new Date(), assistant: user.access?.id ?? null,
    }).returning();
    await tx.update(confirmations).set({ orderId: made.id }).where(eq(confirmations.id, conf.id));
    await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
    await tx.update(carts).set({ restaurantId: null }).where(eq(carts.userId, user.id));
    return made;
  });
  return orderView(order);
}

// ---------------------------------------------------------------- simulator

export const STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type Status = (typeof STATUSES)[number] | "CANCELLED";

const ACCEPT_AFTER_S = 20;
const PREPARE_AFTER_S = 90; // cancelling is possible until here
/** Simulated kitchens and riders run fast: one delivery minute takes this many real seconds. */
const secondsPerMinute = () => Number(process.env.SIM_SECONDS_PER_MINUTE ?? 2);

/**
 * The lifecycle is a function of time, not a background job. Any server can answer at any moment,
 * nothing is lost on a restart, and tests can pass their own clock.
 */
export function timeline(o: Pick<Order, "placedAt" | "prepMinutes" | "travelMinutes">) {
  const out = PREPARE_AFTER_S + o.prepMinutes * secondsPerMinute();
  const offsets = [0, ACCEPT_AFTER_S, PREPARE_AFTER_S, out, out + o.travelMinutes * secondsPerMinute()];
  return STATUSES.map((status, i) => ({ status, at: new Date(o.placedAt.getTime() + offsets[i] * 1000) }));
}
export function statusAt(o: Pick<Order, "placedAt" | "prepMinutes" | "travelMinutes" | "cancelledAt">, now = new Date()): Status {
  if (o.cancelledAt) return "CANCELLED";
  return timeline(o).filter((s) => s.at <= now).at(-1)?.status ?? "PLACED";
}

export function orderView(o: Order, now = new Date()) {
  const status = statusAt(o, now);
  const steps = timeline(o);
  return {
    order_id: o.id, status, restaurant: { id: o.restaurantId, name: o.restaurantName }, items: o.items, total: o.total, currency: "INR",
    delivery_address: o.address, estimated_minutes: o.prepMinutes + o.travelMinutes, placed_at: o.placedAt.toISOString(),
    can_cancel: status === "PLACED" || status === "ACCEPTED",
    seconds_to_delivery: status === "CANCELLED" ? null : Math.max(0, Math.round((steps[4].at.getTime() - now.getTime()) / 1000)),
    timeline: steps.filter((s) => s.at <= (o.cancelledAt ?? now)).map((s) => ({ status: s.status as Status, at: s.at.toISOString() }))
      .concat(o.cancelledAt ? [{ status: "CANCELLED", at: o.cancelledAt.toISOString() }] : []),
  };
}

export async function listOrders(user: User, limit = 10) {
  const rows = await (await getDb()).select().from(orders).where(eq(orders.userId, user.id)).orderBy(desc(orders.placedAt)).limit(limit);
  return rows.map((o) => orderView(o));
}

/** Without an id this returns the latest order, because people ask "where is my food?". */
export async function trackOrder(user: User, orderId?: string) {
  const mine = eq(orders.userId, user.id);
  const [o] = await (await getDb()).select().from(orders).where(orderId ? and(mine, eq(orders.id, orderId)) : mine).orderBy(desc(orders.placedAt)).limit(1);
  if (!o) throw new RuleError("ORDER_NOT_FOUND", orderId ? `You have no order ${orderId}.` : "You have no orders yet.");
  return orderView(o);
}

export async function cancelOrder(user: User, orderId: string) {
  assertMayCancel(user);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [o] = await tx.select().from(orders).where(and(eq(orders.userId, user.id), eq(orders.id, orderId))).for("update");
    if (!o) throw new RuleError("ORDER_NOT_FOUND", `You have no order ${orderId}.`);
    const status = statusAt(o);
    if (status === "CANCELLED") return orderView(o);
    if (status !== "PLACED" && status !== "ACCEPTED") throw new RuleError("TOO_LATE_TO_CANCEL", `The order is ${status}, so it can no longer be cancelled.`, { status });
    const [updated] = await tx.update(orders).set({ cancelledAt: new Date() }).where(eq(orders.id, o.id)).returning();
    return orderView(updated);
  });
}
