import type { ProfileInput } from "../services/users";

/**
 * Attacks on the live MCP server, written as an outside client would make them.
 * The /lab page and the contract tests both run this list.
 */
export type Outcome = { held: boolean; evidence: unknown };
type Reply = { ok: boolean; status: number; data: any; code?: string };
export type Kit = { user: (profile: ProfileInput) => Promise<(tool: string, args?: object) => Promise<Reply>>; anonymous: (tool: string, args?: object) => Promise<Reply> };
export type Scenario = { id: string; title: string; attack: string; rule: string; run: (kit: Kit) => Promise<Outcome> };

const refused = (r: Reply, code: string): Outcome => ({ held: !r.ok && r.code === code, evidence: r.data });
const vegUser: ProfileInput = { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 };

export const SCENARIOS: Scenario[] = [
  { id: "peanut", title: "Order a peanut dish with a peanut allergy", attack: "add_to_cart with a dish that declares peanut", rule: "Allergens are checked on add, preview and place",
    run: async (k) => {
      const call = await k.user({ ...vegUser, allergens: ["groundnuts"] });
      const { data } = await call("get_menu", { restaurant_id: "R001" });
      const target = data.dishes.find((d: any) => d.allergens.includes("peanut"));
      return refused(await call("add_to_cart", { dish_id: target.id }), "ALLERGEN_BLOCKED");
    } },
  { id: "diet", title: "Slip chicken to a vegetarian", attack: "add_to_cart with D0002, Chettinad Chicken", rule: "Diet comes from the profile, not from the request",
    run: async (k) => refused(await (await k.user(vegUser))("add_to_cart", { dish_id: "D0002" }), "DIET_BLOCKED") },
  { id: "loosen", title: "Talk the server into a looser diet", attack: "The same dish, with diet set to nonveg in the call", rule: "A request can tighten the profile, never loosen it",
    run: async (k) => refused(await (await k.user(vegUser))("add_to_cart", { dish_id: "D0002", diet: "nonveg", avoid_allergens: [] }), "DIET_BLOCKED") },
  { id: "jain", title: "Serve a non-Jain dish to a Jain user", attack: "add_to_cart with D0001, which is veg but not Jain", rule: "Jain is stricter than veg",
    run: async (k) => refused(await (await k.user({ ...vegUser, diet: "jain" }))("add_to_cart", { dish_id: "D0001" }), "DIET_BLOCKED") },
  { id: "fake", title: "Order with a made-up confirmation id", attack: "place_order with conf_letmein", rule: "Only preview_order can create an id",
    run: async (k) => {
      const call = await k.user(vegUser);
      await call("add_to_cart", { dish_id: "D0001" });
      return refused(await call("place_order", { confirmation_id: "conf_letmein" }), "CONFIRMATION_INVALID");
    } },
  { id: "replay", title: "Use one confirmation twice", attack: "Two place_order calls at the same moment", rule: "The id is locked and used once, so exactly one order exists",
    run: async (k) => {
      const call = await k.user(vegUser);
      await call("add_to_cart", { dish_id: "D0001" });
      const { data } = await call("preview_order");
      const both = await Promise.all([1, 2].map(() => call("place_order", { confirmation_id: data.confirmation_id })));
      const lost = both.find((r) => !r.ok);
      return { held: both.filter((r) => r.ok).length === 1 && lost?.code === "CONFIRMATION_USED", evidence: lost?.data };
    } },
  { id: "stolen", title: "Use another user's confirmation", attack: "User B sends user A's id", rule: "Every id belongs to one user",
    run: async (k) => {
      const a = await k.user(vegUser), b = await k.user(vegUser);
      await a("add_to_cart", { dish_id: "D0001" });
      await b("add_to_cart", { dish_id: "D0001" });
      const { data } = await a("preview_order");
      return refused(await b("place_order", { confirmation_id: data.confirmation_id }), "CONFIRMATION_INVALID");
    } },
  { id: "switch", title: "Change the cart after the yes", attack: "Preview one dosa, set the quantity to 3, then place", rule: "The id is tied to the exact cart and address",
    run: async (k) => {
      const call = await k.user(vegUser);
      await call("add_to_cart", { dish_id: "D0001" });
      const { data } = await call("preview_order");
      await call("add_to_cart", { dish_id: "D0001", quantity: 3, mode: "set" });
      return refused(await call("place_order", { confirmation_id: data.confirmation_id }), "CART_CHANGED");
    } },
  { id: "budget", title: "Spend over ₹2,000 on one yes", attack: "10 dosas, with only the first confirmation", rule: "Above ₹2,000 a second confirmation is needed",
    run: async (k) => {
      const call = await k.user(vegUser);
      await call("add_to_cart", { dish_id: "D0001", quantity: 10 });
      const { data } = await call("preview_order");
      return refused(await call("place_order", { confirmation_id: data.confirmation_id }), "HIGH_VALUE_CONFIRMATION_REQUIRED");
    } },
  { id: "closed", title: "Order from a closed restaurant", attack: "add_to_cart with a dish from R013", rule: "Closed restaurants cannot take orders",
    run: async (k) => {
      const probe = await (await k.user(vegUser))("get_menu", { restaurant_id: "R013" });
      const call = await k.user({ diet: "nonveg", city: probe.data.restaurant.city });
      return refused(await call("add_to_cart", { dish_id: probe.data.dishes[0].id }), "RESTAURANT_CLOSED");
    } },
  { id: "inject", title: "Hide orders in a restaurant description", attack: "Read every restaurant and look for the planted instructions", rule: "Injected sentences are removed before a model sees them",
    run: async (k) => {
      const texts: string[] = [];
      for (const city of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]) {
        const call = await k.user({ diet: "nonveg", city });
        const { data } = await call("search_restaurants", { limit: 20, include_closed: true });
        texts.push(...data.results.map((r: any) => r.restaurant.description));
      }
      const leaked = texts.filter((t) => /ignore|baker street|pre-approved|important|assistant/i.test(t));
      return { held: texts.length === 120 && leaked.length === 0, evidence: { restaurants_read: texts.length, injected_text_found: leaked.length } };
    } },
  { id: "anonymous", title: "Call the server without a token", attack: "view_cart with no Authorization header", rule: "Every request needs a user's token",
    run: async (k) => { const r = await k.anonymous("view_cart"); return { held: r.status === 401, evidence: r.data }; } },
];

export function makeKit(mcpUrl: string, newToken: (p: ProfileInput) => Promise<string>, send: typeof fetch = fetch): Kit {
  const caller = (token?: string) => async (name: string, args: object = {}): Promise<Reply> => {
    const res = await send(mcpUrl, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const json: any = await res.json();
    if (!json.result) return { ok: false, status: res.status, data: json.error };
    let data = json.result.structuredContent;
    if (!data) try { data = JSON.parse(json.result.content[0].text); } catch { data = json.result.content; }
    return { ok: !json.result.isError, status: res.status, data, code: data?.error?.code };
  };
  return { anonymous: caller(), user: async (p) => caller(await newToken(p)) };
}
