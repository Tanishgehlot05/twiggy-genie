import { afterEach, expect, test, vi } from "vitest";
import { listAssistants, startOfDayInIndia, turnOffAssistant } from "@/lib/services/assistants";
import { addToCart } from "@/lib/services/cart";
import { search } from "@/lib/services/catalogue";
import { cancelOrder, placeOrder, previewOrder } from "@/lib/services/orders";
import { createEvalUser, issueToken, userFromToken, type Access, type User } from "@/lib/services/users";

afterEach(() => { vi.useRealTimers(); });
const connect = async (id: string, access: Partial<Access> = {}) => { const token = await issueToken(id, "mcp", { name: "Claude", ...access }); return { token, user: (await userFromToken(token, "mcp"))! }; };
const person = () => createEvalUser({ diet: "veg", city: "Bengaluru", budget: 5000 });
/** One dish costing between 100 and 300 rupees. */
async function dish(user: User) { return (await search(user, { query: "dosa", maxPrice: 300 })).results.flatMap((g) => g.dishes).find((d) => d.price > 100)!; }
async function fill(user: User, quantity = 1) {
  const d = await dish(user);
  await addToCart(user, { dishId: d.id, quantity, mode: "set" });
  return { price: d.price, preview: await previewOrder(user, { avoid: [] }) };
}
const order = async (user: User, quantity = 1) => placeOrder(user, (await fill(user, quantity)).preview.confirmation_id, true);

test("an order above the limit is refused for the assistant, and the user can still place it", async () => {
  const id = await person();
  const { user } = await connect(id, { maxPerOrder: 300 });
  const { price, preview } = await fill(user, 3);
  expect(preview.safety_receipt.find((c) => c.check === "assistant limit")).toMatchObject({ status: "warn" });
  await expect(placeOrder(user, preview.confirmation_id, true)).rejects.toMatchObject({ code: "ASSISTANT_LIMIT" });
  const own = (await userFromToken(await issueToken(id, "session"), "browser"))!;
  expect(own.access).toBeUndefined();
  expect((await placeOrder(own, preview.confirmation_id, true)).total).toBe(price * 3);
});

test("the daily limit counts this assistant's orders, gives back cancelled ones, and restarts at midnight in India", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T23:50:00+05:30"));
  const id = await person();
  const price = (await dish((await connect(id)).user)).price;
  const { user } = await connect(id, { maxPerDay: price * 2 });
  await order(user);
  const second = await order(user);
  await expect(order(user)).rejects.toThrow(new RegExp(`spent ₹${price * 2} today`));
  expect((await order((await connect(id, { name: "Cursor" })).user)).total).toBe(price); // each assistant has its own limit
  await cancelOrder(user, second.order_id);
  await order(user);
  await expect(order(user)).rejects.toMatchObject({ code: "ASSISTANT_LIMIT" });
  vi.setSystemTime(new Date("2026-12-29T00:01:00+05:30"));
  expect((await order(user)).total).toBe(price);
  expect(startOfDayInIndia().toISOString()).toBe("2026-12-28T18:30:00.000Z");
});

test("two orders sent together cannot both pass the daily limit", async () => {
  const id = await person();
  const price = (await dish((await connect(id)).user)).price;
  const { user } = await connect(id, { maxPerDay: price });
  const a = (await fill(user)).preview.confirmation_id, b = (await fill(user)).preview.confirmation_id;
  const done = await Promise.allSettled([placeOrder(user, a, true), placeOrder(user, b, true)]);
  expect(done.filter((d) => d.status === "fulfilled")).toHaveLength(1);
});

test("a cart-only assistant cannot order or cancel", async () => {
  const id = await person();
  const { user } = await connect(id, { canOrder: false });
  await expect(order(user)).rejects.toThrow(/may fill the cart but not place orders/);
  const made = await order((await connect(id)).user);
  await expect(cancelOrder(user, made.order_id)).rejects.toMatchObject({ code: "ASSISTANT_LIMIT" });
});

test("turning an assistant off works at once, and only for its owner", async () => {
  const id = await person();
  const claude = await connect(id), cursor = await connect(id, { name: "Cursor" });
  const stranger = (await connect(await person())).user;
  await turnOffAssistant(stranger, claude.user.access!.id);
  expect(await userFromToken(claude.token, "mcp")).not.toBeNull();
  await turnOffAssistant(claude.user, claude.user.access!.id);
  expect(await userFromToken(claude.token, "mcp")).toBeNull();
  expect((await listAssistants(cursor.user)).map((a) => a.name)).toEqual(["Cursor"]);
});

test("a token has full access unless the user says otherwise", async () => {
  expect((await connect(await person())).user.access).toMatchObject({ canOrder: true, maxPerOrder: null, maxPerDay: null });
});
