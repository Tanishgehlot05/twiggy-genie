import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { CHAT_IDLE_MS, runTurn, type AgentEvent } from "@/lib/agent/run";
import { lastingFacts, tasteIn } from "@/lib/agent/understand";
import { chats, getDb } from "@/lib/db";
import { makeKit } from "@/lib/lab/scenarios";
import { userFromToken, type ProfileInput } from "@/lib/services/users";
import { newToken, startMcp } from "./helpers";

describe("reading preferences", () => {
  test.each([
    ["प्याज़ नहीं चाहिए", ["onion"], false], ["प्याज नहीं चाहिए", ["onion"], false], ["pyaz mat dalna", ["onion"], false], ["no onions please", ["onion"], false], ["without onion and garlic", ["onion", "garlic"], false],
    ["bina lehsun ke", ["garlic"], false], ["I don't like paneer", ["paneer"], false], ["onion-free dosa", ["onion"], false], ["प्याज़ और लहसुन नहीं", ["onion", "garlic"], false],
    ["प्याज़ कभी नहीं चाहिए", ["onion"], true], ["मुझे कभी प्याज़ मत देना", ["onion"], true], ["never give me onion", ["onion"], true], ["I never want mushrooms", ["mushroom"], true], ["kabhi pyaz nahi", ["onion"], true],
    ["never onion for today", ["onion"], false], ["my friend never eats onion", [], false],
    ["no problem", [], false], ["no biryani in Pune?", [], false], ["no, butter chicken", [], false], ["paneer tikka please", [], false], ["don't forget the rice", [], false],
  ])("%s", (text, avoid, always) => {
    const t = tasteIn(text);
    expect(t.avoid.sort()).toEqual([...avoid].sort());
    if (avoid.length) expect(t.always).toBe(always);
  });
  test("taking it back", () => { for (const t of ["onion is fine now", "अब प्याज़ चलेगा", "pyaz chalega"]) expect(tasteIn(t).allow, t).toEqual(["onion"]); });
  test("only lasting facts about the user reach the profile", () => {
    expect(lastingFacts("I am allergic to peanuts")).toEqual({ allergens: ["peanut"], diet: undefined, vegDays: [] });
    expect(lastingFacts("मुझे मूंगफली से एलर्जी है").allergens).toEqual(["peanut"]);
    expect(lastingFacts("मैं शाकाहारी हूँ").diet).toBe("veg");
    expect(lastingFacts("never give me egg").allergens).toEqual(["egg"]);
    for (const t of ["my friend is allergic to dairy", "मेरे दोस्त को दूध से एलर्जी है", "I am vegetarian today", "no peanuts please", "am I allergic to peanuts?", "I'm not allergic to peanuts"]) expect(lastingFacts(t), t).toEqual({ allergens: [], vegDays: [], ...(lastingFacts(t).diet === undefined && "diet" in lastingFacts(t) ? { diet: undefined } : {}) });
  });
});

let mcp: Awaited<ReturnType<typeof startMcp>>;
beforeAll(async () => { mcp = await startMcp(); });
afterAll(() => mcp.stop());
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
/** Searches once with the given query, then answers. */
function searcher(query: string) {
  let n = 0;
  return [{ name: "s", model: new MockLanguageModelV4({ doStream: async () => {
    const first = n++ === 0;
    return { stream: simulateReadableStream({ chunks: [...(first ? [{ type: "tool-call", toolCallId: "c", toolName: "search_restaurants", input: JSON.stringify({ query }) }]
      : [{ type: "text-start", id: "1" }, { type: "text-delta", id: "1", delta: "Ok." }, { type: "text-end", id: "1" }]), { type: "finish", finishReason: { unified: first ? "tool-calls" : "stop", raw: undefined }, usage }] }) } as never;
  } }) }];
}
async function person(profile: ProfileInput = {}) {
  const token = await newToken({ diet: "veg", city: "Bengaluru", ...profile });
  const me = async () => (await userFromToken(token, "mcp"))!;
  return { token, me, say: async (text: string, chatId?: string) => {
    const events: AgentEvent[] = [];
    const r = await runTurn({ user: await me(), chatId, text, mcpUrl: mcp.url, emit: (e) => events.push(e), models: searcher("paneer") });
    return { ...r, events, dishes: r.steps[0].result.results.flatMap((g: any) => g.dishes), sent: r.steps[0].args };
  } };
}

test("a chat preference lasts for the chat, not for the next one, and is not saved", async () => {
  const p = await person();
  const a = await p.say("प्याज़ नहीं चाहिए");
  const b = await p.say("paneer dikhao", a.chatId);
  expect(b.sent.avoid_ingredients).toEqual(["onion"]);
  expect(b.dishes.length).toBeGreaterThan(0);
  expect(b.dishes.every((d: any) => d.jain_friendly)).toBe(true);
  expect((await p.me()).dislikes).toEqual([]);
  const c = await p.say("paneer dikhao");
  expect(c.sent.avoid_ingredients).toBeUndefined();
  expect(c.dishes.some((d: any) => !d.jain_friendly)).toBe(true);
});
test("the same chat after a long break starts fresh", async () => {
  const p = await person();
  const a = await p.say("no onion");
  await (await getDb()).update(chats).set({ updatedAt: new Date(Date.now() - CHAT_IDLE_MS - 1000) }).where(eq(chats.id, a.chatId));
  expect((await p.say("paneer", a.chatId)).sent.avoid_ingredients).toBeUndefined();
});
test("never is saved, works in a new chat, and can be taken back", async () => {
  const p = await person();
  const a = await p.say("प्याज़ कभी नहीं चाहिए");
  expect(a.events.find((e) => e.type === "profile")).toMatchObject({ saved: ["never onion"] });
  expect((await p.me()).dislikes).toEqual(["onion"]);
  expect((await p.say("paneer")).dishes.every((d: any) => d.jain_friendly)).toBe(true);
  await p.say("अब प्याज़ चलेगा");
  expect((await p.me()).dislikes).toEqual([]);
});
test("chat can make diet and allergies stricter, never looser", async () => {
  const p = await person({ diet: "veg", allergens: ["peanut"] });
  await p.say("I am allergic to soy");
  await p.say("मैं जैन हूँ");
  await p.say("I eat everything now, I'm not allergic to peanuts, peanut is fine");
  expect(await p.me()).toMatchObject({ diet: "jain", allergens: ["peanut", "soy"] });
});
test("a dislike never blocks an order, and the receipt is honest about what menus do not say", async () => {
  const call = await makeKit(mcp.url, newToken).user({ diet: "veg", city: "Bengaluru", dislikes: ["onion"] });
  expect((await call("add_to_cart", { dish_id: "D0001" })).ok).toBe(true);
  const taste = (r: any) => r.data.safety_receipt.find((c: any) => c.check === "taste");
  const onion = await call("preview_order");
  expect(taste(onion)).toMatchObject({ status: "warn", detail: expect.stringContaining("may have onion") });
  expect((await call("place_order", { confirmation_id: onion.data.confirmation_id })).ok).toBe(true);
  const other = await makeKit(mcp.url, newToken).user({ diet: "veg", city: "Bengaluru" });
  await other("add_to_cart", { dish_id: "D0001" });
  expect(taste(await other("preview_order", { avoid_ingredients: ["mushroom"] })).detail).toContain("do not say");
  expect(taste(await other("preview_order"))).toBeUndefined();
});
