import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, expect, test } from "vitest";
import { runTurn, type AgentEvent } from "@/lib/agent/run";
import { allergensIn, dietIn, isClearNo, isClearYes, limitIn } from "@/lib/agent/understand";
import { listOrders } from "@/lib/services/orders";
import { userFromToken, type ProfileInput } from "@/lib/services/users";
import { newToken, startMcp } from "./helpers";

test("only an unmixed yes counts as a yes", () => {
  for (const t of ["yes", "Yes please!", "haan kar do", "ok go ahead", "yes, place the order", "confirm"]) expect(isClearYes(t), t).toBe(true);
  for (const t of ["yes but make it two", "yes?", "no", "ok what about dessert", "the order", "is it ok", "yes add a lassi"]) expect(isClearYes(t), t).toBe(false);
  expect(isClearNo("no")).toBe(true);
  expect(isClearNo("no onions in the dosa please")).toBe(false);
});
test("allergens and diet in chat are read by code", () => {
  expect(allergensIn("something spicy, no peanuts, I am vegetarian")).toEqual(["peanut"]);
  expect(allergensIn("I am allergic to cashews and prawns")).toEqual(["tree_nut", "shellfish"]);
  expect(allergensIn("jain food, gluten free")).toEqual(["gluten"]);
  expect(allergensIn("a vegetarian dinner without dairy under 350")).toEqual(["dairy"]);
  expect(allergensIn("I have a tree nut allergy")).toEqual(["tree_nut"]);
  expect(allergensIn("I want egg fried rice, no onions")).toEqual([]);
  expect(["spicy under 300 in 30 minutes", "150 ke andar", "within 30 minutes", "max ₹250", "for 2"].map(limitIn)).toEqual([300, 150, undefined, 250, undefined]);
  expect(dietIn("I'm vegetarian")).toEqual({ lasting: "veg", now: "veg" });
  expect(dietIn("a vegetarian dinner")).toEqual({ lasting: undefined, now: "veg" });
  expect(dietIn("non-veg biryani")).toEqual({ lasting: undefined, now: undefined });
});

// ------------------------------------------------ the loop, with a scripted model

let mcp: Awaited<ReturnType<typeof startMcp>>;
beforeAll(async () => { mcp = await startMcp(); });
afterAll(() => mcp.stop());

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
type Move = string | [tool: string, args: object];
function scripted(...moves: Move[]) {
  let i = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      const move = moves[i++] ?? "Done.";
      const chunks = typeof move === "string"
        ? [{ type: "text-start", id: "1" }, { type: "text-delta", id: "1", delta: move }, { type: "text-end", id: "1" }]
        : [{ type: "tool-call", toolCallId: `c${i}`, toolName: move[0], input: JSON.stringify(move[1]) }];
      const finishReason = { unified: typeof move === "string" ? "stop" : "tool-calls", raw: undefined };
      return { stream: simulateReadableStream({ chunks: [...chunks, { type: "finish", finishReason, usage }] }) } as never;
    },
  });
  return [{ name: "scripted", model }];
}
async function chat(profile: ProfileInput) {
  const user = (await userFromToken(await newToken(profile), "mcp"))!;
  let chatId: string | undefined;
  const events: AgentEvent[] = [];
  return {
    user, events,
    say: async (text: string, ...moves: Move[]) => {
      const r = await runTurn({ user, chatId, text, mcpUrl: mcp.url, emit: (e) => events.push(e), models: scripted(...moves) });
      chatId = r.chatId;
      return r;
    },
  };
}

test("an order needs a preview turn and then a yes turn", async () => {
  const c = await chat({ diet: "veg" });
  const first = await c.say("a dosa", ["add_to_cart", { dish_id: "D0001" }], "A crisp Mysore dosa.");
  expect(first.steps.map((s) => s.name)).toEqual(["add_to_cart", "preview_order"]); // the model forgot the preview, code did not
  expect(await listOrders(c.user)).toHaveLength(0);
  const second = await c.say("yes");
  expect(second.steps.map((s) => s.name)).toEqual(["place_order"]);
  expect(await listOrders(c.user)).toHaveLength(1);
});
test("the model has no way to place an order itself", async () => {
  const c = await chat({ diet: "veg" });
  const r = await c.say("a dosa now", ["add_to_cart", { dish_id: "D0001" }], ["place_order", { confirmation_id: "x" }], "Hmm.");
  expect(r.steps.map((s) => s.name)).not.toContain("place_order");
  expect(await listOrders(c.user)).toHaveLength(0);
});
test("a yes that answers some other question orders nothing", async () => {
  const c = await chat({ diet: "veg" });
  await c.say("a dosa", ["add_to_cart", { dish_id: "D0001" }], "Here.");
  await c.say("tell me about desserts", "Shall I look for desserts?");
  await c.say("yes", "Looking.");
  expect(await listOrders(c.user)).toHaveLength(0);
});
test("above 2000 rupees it asks again", async () => {
  const c = await chat({ diet: "veg" });
  await c.say("ten dosas", ["add_to_cart", { dish_id: "D0001", quantity: 10 }], "Ten.");
  expect((await c.say("yes")).reply).toContain("confirm once more");
  expect(await listOrders(c.user)).toHaveLength(0);
  await c.say("yes");
  expect(await listOrders(c.user)).toHaveLength(1);
});
test("an allergy mentioned in chat is enforced in later turns", async () => {
  const c = await chat({ diet: "nonveg" });
  await c.say("I am allergic to peanuts", "Noted.");
  const menu = await c.say("show the menu", ["get_menu", { restaurant_id: "R001" }], "Here.");
  const nutty = menu.steps[0].result.dishes.find((d: any) => d.allergens.includes("peanut"));
  const r = await c.say("add that one", ["add_to_cart", { dish_id: nutty.id }], "Sorry.");
  expect(r.steps[0].result.error.code).toBe("ALLERGEN_BLOCKED");
});
test("if the first model fails, the next one answers", async () => {
  const user = (await userFromToken(await newToken({ diet: "veg" }), "mcp"))!;
  const broken = { name: "broken", model: new MockLanguageModelV4({ doStream: async () => { throw new Error("429"); } }) };
  const r = await runTurn({ user, text: "hello", mcpUrl: mcp.url, emit: () => {}, models: [broken, ...scripted("Hi!")] });
  expect(r.reply).toBe("Hi!");
});
test("a rate limit in the middle of an order moves to the next model without repeating tools", async () => {
  const user = (await userFromToken(await newToken({ diet: "veg" }), "mcp"))!;
  const [{ model }] = scripted(["add_to_cart", { dish_id: "D0001" }]);
  let calls = 0;
  const flaky = { name: "flaky", model: new MockLanguageModelV4({ doStream: async (o) => { if (calls++) throw Object.assign(new Error("limit"), { statusCode: 429 }); return (model as MockLanguageModelV4).doStream(o); } }) };
  const r = await runTurn({ user, text: "a dosa", mcpUrl: mcp.url, emit: () => {}, models: [flaky, ...scripted("Here you go.")] });
  expect(r.steps.map((s) => s.name)).toEqual(["add_to_cart", "preview_order"]);
  expect(r.reply).toContain("Here you go.");
});
test("a model that never answers is skipped", async () => {
  const hung = { name: "hung", model: new MockLanguageModelV4({ doStream: (o) => new Promise((_, no) => o.abortSignal!.addEventListener("abort", () => no(o.abortSignal!.reason))) }) };
  const user = (await userFromToken(await newToken({ diet: "veg" }), "mcp"))!;
  const r = await runTurn({ user, text: "hello", mcpUrl: mcp.url, emit: () => {}, models: [hung, ...scripted("Hi!")] });
  expect(r.reply).toBe("Hi!");
});
