import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { confirmations, getDb } from "@/lib/db";
import { makeKit, SCENARIOS, type Kit } from "@/lib/lab/scenarios";
import intents from "@/data/intents.json";
import { newToken, startMcp } from "./helpers";

let mcp: Awaited<ReturnType<typeof startMcp>>, kit: Kit;
beforeAll(async () => { mcp = await startMcp(); kit = makeKit(mcp.url, newToken); });
afterAll(() => mcp.stop());

test("a real MCP client sees exactly the 8 required tools, with input and output schemas", async () => {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url), { requestInit: { headers: { Authorization: `Bearer ${await newToken({})}` } } }));
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"]);
  expect(tools.every((t) => t.inputSchema && t.outputSchema)).toBe(true);
  // The SDK client validates every result against its output schema.
  const run = async (name: string, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent as any;
  expect((await run("search_restaurants", { query: "dosa" })).results.length).toBeGreaterThan(0);
  expect((await run("get_menu", { restaurant_id: "R001" })).dishes).toHaveLength(25);
  await run("add_to_cart", { dish_id: "D0001" });
  const { confirmation_id } = await run("preview_order");
  const order = await run("place_order", { confirmation_id });
  expect(order.status).toBe("PLACED");
  expect((await run("view_cart")).empty).toBe(true);
  expect((await run("track_order")).order_id).toBe(order.order_id);
  expect((await run("cancel_order", { order_id: order.order_id })).status).toBe("CANCELLED");
  await client.close();
});

test.each(SCENARIOS.map((s) => [s.title, s] as const))("attack refused: %s", async (_t, s) => {
  const { held, evidence } = await s.run(kit);
  expect(held, JSON.stringify(evidence)).toBe(true);
});

test("an expired confirmation cannot order", async () => {
  const call = await kit.user({ diet: "veg" });
  await call("add_to_cart", { dish_id: "D0001" });
  const { data } = await call("preview_order");
  await (await getDb()).update(confirmations).set({ expiresAt: new Date(0) }).where(eq(confirmations.id, data.confirmation_id));
  expect((await call("place_order", { confirmation_id: data.confirmation_id })).code).toBe("CONFIRMATION_EXPIRED");
});
test("a second confirmation allows a high-value order", async () => {
  const call = await kit.user({ diet: "veg" });
  await call("add_to_cart", { dish_id: "D0001", quantity: 10 });
  const { data } = await call("preview_order");
  expect(data.requires_second_confirmation).toBe(true);
  expect((await call("place_order", { confirmation_id: data.confirmation_id, confirm_high_value: true })).ok).toBe(true);
});
test("limits given at preview still apply", async () => {
  const call = await kit.user({ diet: "veg" });
  await call("add_to_cart", { dish_id: "D0001" });
  expect((await call("preview_order", { max_total: 100 })).code).toBe("CHECKS_FAILED");
});
test("quantities can be set and dishes removed, and other restaurants need consent", async () => {
  const call = await kit.user({ diet: "nonveg" });
  await call("add_to_cart", { dishId: "D0001", qty: 1 }); // guessed argument names
  expect((await call("add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" })).data.items[0].quantity).toBe(2);
  const other = (await call("search_restaurants", { limit: 2 })).data.results.find((r: any) => r.restaurant.id !== "R001").dishes[0].id;
  expect((await call("add_to_cart", { dish_id: other })).code).toBe("DIFFERENT_RESTAURANT");
  expect((await call("add_to_cart", { dish_id: other, replace_cart: true })).data.items).toHaveLength(1);
  expect((await call("add_to_cart", { dish_id: other, quantity: 0, mode: "set" })).data.empty).toBe(true);
});
test("search never returns an unsafe dish, in any city, for any sample profile", async () => {
  for (const { profile } of intents) {
    const call = await kit.user(profile);
    const { data } = await call("search_restaurants", { limit: 20 });
    for (const d of data.results.flatMap((r: any) => r.dishes)) {
      expect(d.allergens.filter((a: string) => (profile.allergens as string[]).includes(a))).toEqual([]);
      if (profile.diet !== "nonveg") expect(d.veg_type).toBe("veg");
      if (profile.diet === "jain") expect(d.jain_friendly).toBe(true);
    }
  }
});
test("the sample requests are possible to satisfy", async () => {
  const find = async (profile: object, args: object) => (await (await kit.user(profile))("search_restaurants", args)).data;
  expect((await find(intents[0].profile, { min_spice: 3, max_price: 300, max_eta_minutes: 30 })).total_matches).toBeGreaterThan(0);
  expect((await find(intents[12].profile, { query: "dessert", max_price: 150 })).results.length).toBeGreaterThan(0);
  const cheap = await find({ diet: "veg", city: "Mumbai" }, { query: "biryani", max_price: 1 });
  expect(cheap.results).toEqual([]);
  expect(cheap.nearest_safe_options[0].relaxed).toBe("max_price");
  // The dataset has no biryani in Pune, so the server must not pass off another paneer dish as one.
  expect((await find(intents[4].profile, { query: "paneer biryani" })).note).toContain('"biryani"');
  expect((await find(intents[14].profile, { query: "chicken biryani" })).note).toContain("biryani"); // Delhi has only biryani in restaurant names
  const prawn = await find(intents[2].profile, { query: "prawn" });
  expect(prawn.results).toEqual([]);
  expect(prawn.nearest_safe_options[0].relaxed).toBe("query");
});
