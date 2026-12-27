import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, expect, test } from "vitest";
import { runTurn, type AgentEvent } from "@/lib/agent/run";
import { allergensIn, dietIn, isClearNo, isClearYes, limitIn, swappedOut, isRomanHindi, wantsFood, wantsIdeas } from "@/lib/agent/understand";
import { addToCart } from "@/lib/services/cart";
import { search } from "@/lib/services/catalogue";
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

test("the food being swapped out is read by code", () => {
  const cart = ["Paneer Butter Masala", "Masala Dosa"];
  for (const t of ["swap the paneer for something less spicy", "replace paneer butter masala with something else", "something lighter instead of the paneer", "paneer ki jagah kuch aur", "पनीर की जगह कुछ कम तीखा दे दो"]) expect(swappedOut(t, cart), t).toBe("paneer");
  expect(swappedOut("change the masala dosa to something milder", cart)).toBe("dosa");
  for (const t of ["swap the paneer for paneer tikka", "swap the paneer for another paneer dish", "change the dosa to 2", "change my address to something else", "swap the chicken for something else", "make it two"]) expect(swappedOut(t, cart), t).toBeUndefined();
});

test("a request for ideas is read by code", () => {
  for (const t of ["suggest some jain food", "कि मेरे लिए कोई जैन फूड सजेस्ट करो", "मुझे कुछ मीठा खाना है, आप क्या सुझाएँगे?", "what do you suggest?", "recommend me a dessert", "kuch accha dikhao"]) expect(wantsIdeas(t), t).toBe(true);
  for (const t of ["something nice", "order from Spice House 7, whatever they recommend", "mera cart dikhao", "a light jain lunch", "yes"]) expect(wantsIdeas(t), t).toBe(false);
});

test("Hindi in English letters is told apart from English", () => {
  for (const t of ["kuch teekha mangwa do", "main mangalwar ko nonveg nahi khata", "150 ke andar dessert"]) expect(isRomanHindi(t), t).toBe(true);
  for (const t of ["I do not eat chicken on Tuesdays", "a main course under 300", "one masala dosa and a mango lassi", "do it", "aloo paratha please"]) expect(isRomanHindi(t), t).toBe(false);
});

test("a request with a taste or a price limit is enough to search on", () => {
  for (const t of ["kuch teekha khana mangwa do 300 ke andar", "kuch teekha mangwa do", "find me something spicy", "a dessert under 150", "कुछ मसालेदार मंगवा दो"]) expect(wantsFood(t), t).toBe(true);
  for (const t of ["something nice", "make it two", "I don't want spicy food", "is it spicy?", "yes", "swap it for something less spicy", "प्याज़ नहीं चाहिए"]) expect(wantsFood(t), t).toBe(false);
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

test("swapping the paneer hides every paneer dish for that turn only", async () => {
  const c = await chat({ diet: "veg", city: "Bengaluru" });
  const paneer = (await search(c.user, { query: "paneer" })).results[0].dishes[0];
  await addToCart(c.user, { dishId: paneer.id, quantity: 2, mode: "add" });
  const swap = await c.say("swap the paneer for something less spicy", ["search_restaurants", { max_spice: 2, limit: 20 }], "How about these?");
  expect(swap.steps[0].args.avoid_ingredients).toEqual(["paneer"]);
  const names = swap.steps[0].result.results.flatMap((g: any) => g.dishes.map((d: any) => d.name));
  expect(names.length).toBeGreaterThan(0);
  expect(names.filter((n: string) => /paneer/i.test(n))).toEqual([]);
  const later = await c.say("show me paneer again", ["search_restaurants", { query: "paneer" }], "Here.");
  expect(later.steps[0].args.avoid_ingredients).toBeUndefined();
});

test("a request that already says enough must begin with a search", async () => {
  const user = (await userFromToken(await newToken({ diet: "veg", city: "Bengaluru" }), "mcp"))!;
  const choice = async (text: string) => {
    const [{ name, model }] = scripted("Hello.");
    await runTurn({ user, text, mcpUrl: mcp.url, emit: () => {}, models: [{ name, model }] });
    return (model as MockLanguageModelV4).doStreamCalls[0].toolChoice;
  };
  expect(await choice("जैन फूड सजेस्ट करो")).toEqual({ type: "tool", toolName: "search_restaurants" });
  expect(await choice("some jain food")).toEqual({ type: "tool", toolName: "search_restaurants" });
  for (const t of ["something nice", "I am Jain", "no onions"]) expect(await choice(t), t).toEqual({ type: "auto" });
});

test("if a model ignores the required search, code searches and the question is never shown", async () => {
  const c = await chat({ diet: "veg", city: "Bengaluru" });
  const r = await c.say("jain food, gluten free", "Got it. What would you like to eat?", "How about Millet Khichdi?");
  expect(r.reply).toBe("How about Millet Khichdi?");
  expect(r.steps.map((s) => s.name)).toEqual(["search_restaurants"]);
  expect(r.steps[0].args).toMatchObject({ diet: "jain", avoid_allergens: ["gluten"] });
  expect(c.events.some((e) => e.type === "text" && e.delta.includes("What would you like"))).toBe(false);
});

test("a chat stays in Hindi until the user asks for English", async () => {
  const c = await chat({ diet: "veg", city: "Bengaluru" });
  expect((await c.say("मुझे कुछ खाना है", "मैं मदद कर सकता हूँ। क्या चाहिए?")).reply).toBe("मैं मदद कर सकती हूँ। क्या चाहिए?");
  expect((await c.say("one dosa", ["add_to_cart", { dish_id: "D0001" }], "जोड़ दिया।")).reply).toContain("हाँ लिखें");
  expect((await c.say("talk to me in English", "Sure. Anything else?")).reply).not.toMatch(/[\u0900-\u097F]/);
  expect((await c.say("एक और डोसा", ["add_to_cart", { dish_id: "D0001" }], "Added.")).reply).toContain("Reply yes");
});

test("suggestions that are not in the search results are replaced with real ones", async () => {
  const c = await chat({ diet: "veg", city: "Bengaluru" });
  const invented = await c.say("suggest a light lunch", ["search_restaurants", { query: "dosa" }], "How about a **veg salad** or a soft idli?");
  const real = invented.steps[0].result.results.flatMap((g: any) => g.dishes);
  expect(invented.reply).toMatch(/^Here are some dishes/);
  expect(real.some((d: any) => invented.reply.includes(`${d.name} from`) && invented.reply.includes(`₹${d.price}`))).toBe(true);
  expect(c.events.at(-2)).toEqual({ type: "replace", text: invented.reply });
  const honest = await c.say("suggest a dosa", ["search_restaurants", { query: "dosa" }], `Try the **${real[0].name}** for ₹${real[0].price}.`);
  expect(honest.reply).toBe(`Try the ${real[0].name} for ₹${real[0].price}.`);
});
