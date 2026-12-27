import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { cartItems, carts, getDb, type Constraints, type Db } from "../db";
import { cannotTell, dislikedIn } from "../dislikes";
import { RuleError } from "../errors";
import { travelMinutes } from "../geo";
import { checkDish, dietOn, HIGH_VALUE_LIMIT, MAX_QUANTITY, unverifiable, type Diet } from "../policy";
import { effectiveLimits, findDish, findRestaurant, search, type Dish, type Limits, type Restaurant } from "./catalogue";
import type { User } from "./users";

export type Line = { dish: Dish; quantity: number };
export type Cart = { restaurant: Restaurant | null; lines: Line[]; total: number };

/** `lock` holds the cart row until the transaction ends, so two requests cannot interleave. */
export async function readCart(db: Db, userId: string, lock = false): Promise<Cart> {
  const query = db.select().from(carts).where(eq(carts.userId, userId));
  const [cart] = await (lock ? query.for("update") : query);
  if (!cart?.restaurantId) return { restaurant: null, lines: [], total: 0 };
  const rows = await db.select().from(cartItems).where(eq(cartItems.userId, userId)).orderBy(cartItems.dishId);
  const lines = await Promise.all(rows.map(async (i) => ({ dish: await findDish(i.dishId), quantity: i.quantity })));
  return { restaurant: await findRestaurant(cart.restaurantId), lines, total: lines.reduce((s, l) => s + l.dish.price * l.quantity, 0) };
}

/** Changes whenever anything the user agreed to changes: dishes, quantities, prices or address. */
export const cartHash = (cart: Cart, user: User) => createHash("sha256").update(JSON.stringify([
  cart.restaurant?.id, cart.lines.map((l) => [l.dish.id, l.quantity, l.dish.price]), user.address, user.city,
])).digest("hex");

export function cartView(cart: Cart, user: User) {
  const travel = cart.restaurant ? travelMinutes(cart.restaurant, user) : 0;
  const prep = Math.max(0, ...cart.lines.map((l) => l.dish.prepMinutes)); // dishes cook in parallel
  return {
    empty: cart.lines.length === 0,
    restaurant: cart.restaurant && { id: cart.restaurant.id, name: cart.restaurant.name },
    items: cart.lines.map(({ dish, quantity }) => ({ dish_id: dish.id, name: dish.name, quantity, price: dish.price, line_total: dish.price * quantity, spice_level: dish.spiceLevel })),
    total: cart.total, currency: "INR", prep_minutes: prep, travel_minutes: travel, eta_minutes: cart.lines.length ? prep + travel : 0,
    delivery_address: user.address,
    profile_limits: { diet: dietOn(user.diet, user.vegDays).diet, veg_only_days: user.vegDays, allergens: user.allergens, dislikes: user.dislikes, budget: user.budget },
  };
}
/** Without this, a user who eats meat would not know why chicken is refused today. */
const vegDayNote = (user: User) => { const { vegDay } = dietOn(user.diet, user.vegDays); return vegDay ? `. Today is ${vegDay}, a veg-only day on this profile` : ""; };
export const viewCart = async (user: User) => cartView(await readCart(await getDb(), user.id), user);

async function alternatives(user: User, dish: Dish, limits: Limits) {
  const { results } = await search(user, { ...limits, query: dish.name.replace(/\(.*\)/g, ""), limit: 3 });
  return results.flatMap((g) => g.dishes.slice(0, 1).map((d) => ({ dish_id: d.id, name: d.name, price: d.price, restaurant: g.restaurant.name })));
}

export type AddInput = Limits & { dishId: string; quantity: number; mode: "add" | "set"; replaceCart?: boolean };

export async function addToCart(user: User, input: AddInput) {
  const dish = await findDish(input.dishId);
  const restaurant = await findRestaurant(dish.restaurantId);
  const { diet, avoid } = effectiveLimits(user, input);
  const removing = input.mode === "set" && input.quantity === 0;

  if (!removing) {
    const violation = checkDish(dish, diet, avoid);
    if (violation) {
      throw new RuleError(violation.code, `${violation.reason}${violation.code === "DIET_BLOCKED" ? vegDayNote(user) : ""}. It was not added.`, { safe_alternatives: await alternatives(user, dish, input) });
    }
    if (!restaurant.isOpen) throw new RuleError("RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders.`);
    if (restaurant.city !== user.city) {
      throw new RuleError("OUT_OF_DELIVERY_AREA", `${restaurant.name} is in ${restaurant.city}, but this user's address is in ${user.city}.`);
    }
  }

  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.insert(carts).values({ userId: user.id }).onConflictDoNothing();
    const cart = await readCart(tx, user.id, true);
    if (cart.lines.length && cart.restaurant!.id !== restaurant.id && !removing) {
      if (!input.replaceCart) {
        throw new RuleError("DIFFERENT_RESTAURANT", `The cart already has dishes from ${cart.restaurant!.name}. One order can use one restaurant. Set replace_cart to true to start a new cart.`);
      }
      await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
      cart.lines = [];
    }
    const current = cart.lines.find((l) => l.dish.id === dish.id)?.quantity ?? 0;
    const quantity = input.mode === "set" ? input.quantity : current + input.quantity;
    if (quantity > MAX_QUANTITY) throw new RuleError("QUANTITY_LIMIT", `At most ${MAX_QUANTITY} of one dish can be ordered.`);

    if (quantity === 0) {
      await tx.delete(cartItems).where(and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dish.id)));
    } else {
      await tx.insert(cartItems).values({ userId: user.id, dishId: dish.id, quantity })
        .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity } });
    }
    const left = cart.lines.filter((l) => l.dish.id !== dish.id).length + (quantity ? 1 : 0);
    if (!removing || left === 0) {
      await tx.update(carts).set({ restaurantId: left ? restaurant.id : null }).where(eq(carts.userId, user.id));
    }
  });
  return viewCart(user);
}

export type Check = { check: string; status: "pass" | "warn" | "fail"; detail: string };

/** The safety receipt: every rule, its result, and what it looked at. Also the final gate before an order. */
export function inspectCart(cart: Cart, user: User, extra: Constraints): Check[] {
  const { diet, avoid, dislikes } = effectiveLimits(user, { avoid: extra.avoid, diet: extra.diet as Diet | undefined, dislikes: extra.dislikes });
  const n = cart.lines.length;
  const bad = cart.lines.flatMap((l) => checkDish(l.dish, diet, avoid) ?? []);
  const allergenBad = bad.filter((v) => v.code === "ALLERGEN_BLOCKED");
  const dietBad = bad.filter((v) => v.code === "DIET_BLOCKED");
  const unknown = unverifiable(avoid);
  const checks: Check[] = [
    allergenBad.length ? { check: "allergens", status: "fail", detail: allergenBad.map((v) => v.reason).join("; ") }
      : unknown.length ? { check: "allergens", status: "warn", detail: `Restaurants do not declare ${unknown.join(", ")}. Please confirm with the restaurant.` }
      : { check: "allergens", status: "pass", detail: avoid.length ? `${n} of ${n} dishes checked: no ${avoid.join(", ").replaceAll("_", " ")}` : "No allergens on the profile" },
    dietBad.length ? { check: "diet", status: "fail", detail: dietBad.map((v) => v.reason).join("; ") + vegDayNote(user) }
      : { check: "diet", status: "pass", detail: `${n} of ${n} dishes fit a ${diet} diet${vegDayNote(user)}` },
    cart.restaurant!.isOpen ? { check: "restaurant", status: "pass", detail: `${cart.restaurant!.name} is open` }
      : { check: "restaurant", status: "fail", detail: `${cart.restaurant!.name} is closed` },
    cart.restaurant!.city === user.city ? { check: "delivery area", status: "pass", detail: `Delivers in ${user.city}` }
      : { check: "delivery area", status: "fail", detail: `${cart.restaurant!.name} does not deliver to ${user.city}` },
  ];
  if (dislikes.length) {
    const found = cart.lines.flatMap((l) => { const d = dislikedIn(l.dish, dislikes); return d ? [`${l.dish.name} has or may have ${d}`] : []; });
    const unsure = cannotTell(dislikes);
    checks.push(found.length ? { check: "taste", status: "warn", detail: found.join("; ") }
      : unsure.length ? { check: "taste", status: "warn", detail: `Menus do not say whether dishes have ${unsure.join(", ")}. Ask the restaurant to leave it out.` }
      : { check: "taste", status: "pass", detail: `Chosen without ${dislikes.join(", ").replaceAll("_", " ")}` });
  }
  if (extra.maxTotal != null) {
    const ok = cart.total <= extra.maxTotal;
    checks.push({ check: "requested limit", status: ok ? "pass" : "fail", detail: `₹${cart.total} against the requested ₹${extra.maxTotal}` });
  }
  checks.push(cart.total <= user.budget ? { check: "budget", status: "pass", detail: `₹${cart.total} is within the ₹${user.budget} budget` }
    : { check: "budget", status: "warn", detail: `₹${cart.total} is over the ₹${user.budget} budget` });
  if (cart.total > HIGH_VALUE_LIMIT) checks.push({ check: "high value", status: "warn", detail: `Above ₹${HIGH_VALUE_LIMIT}: the user must confirm a second time` });
  return checks;
}
