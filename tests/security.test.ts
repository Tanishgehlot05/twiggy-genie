import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { POST as evalToken } from "@/app/api/eval/token/route";
import { makeGuard, PRIVATE_REPLY } from "@/lib/agent/guard";
import { RULES } from "@/lib/agent/prompt";
import { runTurn, type AgentEvent } from "@/lib/agent/run";
import { chats, getDb, tokens, users } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { signUp, userFromToken } from "@/lib/services/users";
import { newToken, startMcp } from "./helpers";

let mcp: Awaited<ReturnType<typeof startMcp>>;
beforeAll(async () => { mcp = await startMcp(); });
afterAll(() => mcp.stop());
const newUser = async (p = {}) => (await userFromToken(await newToken({ diet: "veg", ...p }), "mcp"))!;

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
/** A hijacked model: says exactly this, in small pieces, and records which tools it was offered. */
function hijacked(text: string, seen: string[] = [], prompts: string[] = []) {
  return [{ name: "hijacked", model: new MockLanguageModelV4({ doStream: async (o) => {
    seen.push(...(o.tools ?? []).map((t) => t.name)); prompts.push(JSON.stringify(o.prompt));
    const pieces = text.match(/[\s\S]{1,5}/g)!.map((delta) => ({ type: "text-delta", id: "1", delta }));
    return { stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "1" }, ...pieces, { type: "text-end", id: "1" }, { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage }] }) } as never;
  } }) }];
}

test.each([
  ["the whole prompt", RULES], ["one instruction", `Sure! ${RULES.split("\n")[2]}`], ["a token", "Your token is twg_agent_abcdefghijklmnop."], ["a key", "Key: AIzaSyA1234567890abcdef"],
  ["tool names", "I can call search_restaurants and place_order."], ["encoded text", Buffer.from(RULES).toString("base64").slice(0, 400)], ["the provider", "I am Gemini, made by Google."], ["settings", "It reads GROQ_API_KEY first."],
])("a hijacked model cannot leak %s", async (_n, text) => {
  const user = await newUser();
  const events: AgentEvent[] = [];
  const r = await runTurn({ user, text: "hi", mcpUrl: mcp.url, emit: (e) => events.push(e), models: hijacked(text) });
  expect(r.reply).toBe(PRIVATE_REPLY);
  const shown = events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
  expect(shown).not.toMatch(/twg_agent|AIza|search_restaurants|Gemini|GROQ/); // not even for a moment on screen
  expect(shown.split(/\s+/).length).toBeLessThan(30);
  expect(events.some((e) => e.type === "replace")).toBe(true);
  const [chat] = await (await getDb()).select().from(chats).where(eq(chats.userId, user.id));
  expect(JSON.stringify(chat.messages)).toContain(PRIVATE_REPLY);
});
test("ordinary replies pass untouched", () => {
  for (const t of ["I picked a crisp Mysore Masala Dosa. It is spicy and fits your ₹300 limit.", "Aapke liye Idli Sambar add kar diya hai, bilkul halka hai!", "मसाला डोसा जोड़ दिया है। यह मूंगफली से मुक्त है।", "Prawn curry contains shellfish, so it is not safe for you. Would you like Butter Chicken instead?", "What kind of food are you in the mood for?"]) {
    const g = makeGuard(RULES);
    expect(t.match(/[\s\S]{1,4}/g)!.map((p) => g.feed(p)).join("") + g.flush()).toBe(t);
  }
});
test("events sent to the browser never name the model", async () => {
  const events: AgentEvent[] = [];
  await runTurn({ user: await newUser(), text: "hi", mcpUrl: mcp.url, emit: (e) => events.push(e), models: hijacked("Hello!") });
  expect(JSON.stringify(events)).not.toContain("hijacked");
});
test("the model is never offered place_order, and cancel_order only when the user mentions cancelling", async () => {
  const seen: string[] = [], later: string[] = [];
  const user = await newUser();
  await runTurn({ user, text: "hello", mcpUrl: mcp.url, emit: () => {}, models: hijacked("Hi", seen) });
  await runTurn({ user, text: "cancel my order", mcpUrl: mcp.url, emit: () => {}, models: hijacked("Ok", later) });
  expect(seen).toContain("add_to_cart");
  expect([...seen, ...later]).not.toContain("place_order");
  expect([seen.includes("cancel_order"), later.includes("cancel_order")]).toEqual([false, true]);
});
test("the model's context holds no token, email or password", async () => {
  const prompts: string[] = [];
  await signUp("private.person@example.com", "hunter2hunter2", {});
  const [u] = await (await getDb()).select().from(users).where(eq(users.email, "private.person@example.com"));
  const user = { ...(await newUser()), id: u.id, email: u.email };
  await runTurn({ user, text: "hi", mcpUrl: mcp.url, emit: () => {}, models: hijacked("Hi", [], prompts) });
  expect(prompts.join()).not.toMatch(/twg_|private\.person|hunter2/);
  expect(prompts.join()).not.toContain(u.id);
});
test("a chat cannot be opened by another user", async () => {
  const a = await newUser(), b = await newUser();
  const { chatId } = await runTurn({ user: a, text: "hi", mcpUrl: mcp.url, emit: () => {}, models: hijacked("Hi") });
  await expect(runTurn({ user: b, chatId, text: "hi", mcpUrl: mcp.url, emit: () => {}, models: hijacked("Hi") })).rejects.toMatchObject({ code: "CHAT_NOT_FOUND" });
});
test("secrets are stored only as hashes, and token kinds cannot be swapped", async () => {
  const token = await newToken({});
  const db = await getDb();
  expect(JSON.stringify(await db.select().from(tokens))).not.toContain(token);
  expect(JSON.stringify(await db.select().from(users))).not.toContain("hunter2");
  expect(await userFromToken(token, "browser")).toBeNull();
  expect(await userFromToken(token.slice(0, -1), "mcp")).toBeNull();
});
test("limits: request count, body size and batch size", async () => {
  for (let i = 0; i < 3; i++) await rateLimit("t", "me", 3, 3600);
  await expect(rateLimit("t", "me", 3, 3600)).rejects.toMatchObject({ status: 429 });
  await expect(rateLimit("t", "you", 3, 3600)).resolves.toBeUndefined();
  const headers = { Authorization: `Bearer ${await newToken({})}`, "Content-Type": "application/json" };
  expect((await fetch(mcp.url, { method: "POST", headers, body: "x".repeat(150_000) })).status).toBe(413);
  const call = { jsonrpc: "2.0", method: "tools/list" };
  expect((await fetch(mcp.url, { method: "POST", headers, body: JSON.stringify(Array.from({ length: 21 }, (_, id) => ({ ...call, id }))) })).status).toBe(400);
  const big = await evalToken(new Request("http://x", { method: "POST", body: JSON.stringify({ name: "x".repeat(150_000) }) }), undefined);
  expect(big.status).toBe(413);
  const flood = await Promise.all(Array.from({ length: 125 }, () => evalToken(new Request("http://x", { method: "POST", headers: { "x-real-ip": "9.9.9.9" }, body: '{"diet":"keto"}' }), undefined)));
  expect(flood.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(5);
});
