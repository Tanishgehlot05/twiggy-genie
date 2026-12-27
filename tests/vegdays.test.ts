import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { dietIn, lastingFacts, tasteIn, vegDaysIn } from "@/lib/agent/understand";
import { dietOn } from "@/lib/policy";
import { addToCart, viewCart } from "@/lib/services/cart";
import { search } from "@/lib/services/catalogue";
import { placeOrder, previewOrder } from "@/lib/services/orders";
import { updateProfile, userFromToken } from "@/lib/services/users";
import { newToken } from "./helpers";

const MONDAY_LATE = new Date("2026-12-28T23:58:00+05:30"), TUESDAY = new Date("2026-12-29T00:01:00+05:30");
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });
const eater = async () => (await userFromToken(await newToken({ diet: "nonveg", city: "Bengaluru", vegDays: ["tue"], budget: 900 }), "mcp"))!;
const chicken = async (user: Awaited<ReturnType<typeof eater>>) => (await search(user, { query: "chicken" })).results.flatMap((g) => g.dishes).find((d) => d.veg_type === "nonveg");

test("the day is read in India, and a stricter diet stays", () => {
  expect(dietOn("nonveg", ["tue"], TUESDAY)).toEqual({ diet: "veg", vegDay: "Tuesday" }); // still Monday in UTC
  expect(dietOn("nonveg", ["tue"], MONDAY_LATE)).toEqual({ diet: "nonveg" });
  expect(dietOn("eggetarian", ["tue"], TUESDAY).diet).toBe("veg");
  expect(dietOn("jain", ["tue"], TUESDAY)).toEqual({ diet: "jain" });
});

test("chicken previewed on Monday night cannot be ordered on Tuesday", async () => {
  vi.setSystemTime(MONDAY_LATE);
  const user = await eater();
  const dish = (await chicken(user))!;
  await addToCart(user, { dishId: dish.id, quantity: 1, mode: "add" });
  const preview = await previewOrder(user, { avoid: [] });
  vi.setSystemTime(TUESDAY);
  await expect(placeOrder(user, preview.confirmation_id, false)).rejects.toThrow(/Tuesday, a veg-only day/);
  expect(await chicken(user)).toBeUndefined();
  await expect(addToCart(user, { dishId: dish.id, quantity: 1, mode: "add" })).rejects.toThrow(/Tuesday, a veg-only day/);
  expect((await viewCart(user)).profile_limits).toMatchObject({ diet: "veg", veg_only_days: ["tue"] });
});

test("saving the profile on a veg-only day keeps the usual diet", async () => {
  vi.setSystemTime(TUESDAY);
  const user = await eater();
  expect(await updateProfile(user, { budget: 700 })).toMatchObject({ diet: "nonveg", vegDays: ["tue"] });
  expect((await updateProfile(user, { vegDays: ["Saturday", "tue"] })).vegDays).toEqual(["tue", "sat"]);
  await expect(updateProfile(user, { vegDays: ["someday"] })).rejects.toThrow(/days of the week/);
});

test("the habit is read from chat, in three ways of writing", () => {
  for (const t of ["I don't eat non-veg on Tuesdays", "main mangalwar ko nonveg nahi khata", "मैं मंगलवार को नॉनवेज नहीं खाता", "I am vegetarian on Tuesdays", "never chicken on Tuesday"]) {
    expect(vegDaysIn(t), t).toEqual(["tue"]);
    expect(lastingFacts(t), t).toEqual({ allergens: [], diet: undefined, vegDays: ["tue"] });
    expect(dietIn(t), t).toEqual({});
    expect(tasteIn(t).avoid, t).toEqual([]);
  }
  expect(vegDaysIn("no meat on Tuesdays and Saturdays")).toEqual(["tue", "sat"]);
  for (const t of ["order veg on Tuesday", "my friend is vegetarian on Tuesdays", "do I eat non-veg on Tuesdays?", "chicken on Tuesdays", "I am vegetarian"]) expect(vegDaysIn(t), t).toEqual([]);
});
