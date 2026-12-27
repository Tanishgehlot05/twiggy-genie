import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { isStepCount, jsonSchema, streamText, tool, type ToolSet } from "ai";
import { and, eq, gt, sql } from "drizzle-orm";
import { agentRuns, chats, getDb, type Constraints, type Pending } from "../db";
import { normaliseDislikes } from "../dislikes";
import { RuleError } from "../errors";
import { DAY_NAMES, stricterDiet, type Diet } from "../policy";
import { listOrders } from "../services/orders";
import { issueToken, revokeToken, updateProfile, type User } from "../services/users";
import { compactResult, slimSchema } from "./compact";
import { models, withFallback, type NamedModel } from "./model";
import { makeGuard, PRIVATE_REPLY, PRIVATE_REPLY_HI } from "./guard";
import { makePersona } from "./persona";
import { inHindi, phrases, YES_PROMPTS } from "./phrases";
import { buildPrompt, RULES, type ShownDish } from "./prompt";
import { allergensIn, asksToCancel, dietIn, isClearNo, isClearYes, isRomanHindi, languageAsked, lastingFacts, limitIn, swappedOut, tasteIn, wantsFood, wantsIdeas } from "./understand";

export type ToolStep = { name: string; args: Record<string, unknown>; ok: boolean; ms: number; result: any };
export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "replace"; text: string }
  | { type: "profile"; saved: string[]; user: User }
  | { type: "taste"; dislikes: string[] }
  | { type: "tool"; id: string; name: string; args: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; ms: number; result: unknown }
  | { type: "preview"; preview: unknown }
  | { type: "order"; order: unknown }
  | { type: "error"; message: string }
  | { type: "done"; chatId: string; ms: number; tokens: number };

type Message = { role: "user" | "assistant"; content: string; shown?: ShownDish[] };

const MAX_STEPS = 8;
const HISTORY = 16;
const DAILY_TURNS = Number(process.env.DAILY_TURN_LIMIT ?? 100);
/** A chat left alone this long is a new occasion, so what was said "for now" no longer applies. */
export const CHAT_IDLE_MS = 2 * 3600_000;
const TASTE_TOOLS = new Set(["search_restaurants", "get_menu", "preview_order"]);
/** These accept avoid_allergens and diet, so chat limits are added to every call. */
const LIMITED_TOOLS = new Set(["search_restaurants", "get_menu", "add_to_cart", "preview_order"]);

export async function runTurn(input: {
  user: User; chatId?: string; text: string; mcpUrl: string; emit: (e: AgentEvent) => void; models?: NamedModel[]; signal?: AbortSignal;
}): Promise<{ chatId: string; reply: string; steps: ToolStep[]; tokens: { input: number; output: number }; ms: number }> {
  const { text, emit } = input;
  let { user } = input;
  const started = Date.now();
  const db = await getDb();

  const [{ used }] = await db.select({ used: sql<number>`count(*)::int` }).from(agentRuns)
    .where(and(eq(agentRuns.userId, user.id), gt(agentRuns.createdAt, new Date(Date.now() - 864e5))));
  if (used >= DAILY_TURNS) throw new RuleError("DAILY_LIMIT", "You have reached today's message limit. Please come back tomorrow.", {}, 429);

  const chatId = input.chatId ?? randomUUID();
  await db.insert(chats).values({ id: chatId, userId: user.id, constraints: { avoid: [] } }).onConflictDoNothing();
  const [chat] = await db.select().from(chats).where(and(eq(chats.id, chatId), eq(chats.userId, user.id)));
  if (!chat) throw new RuleError("CHAT_NOT_FOUND", "This chat does not exist.", {}, 404);

  if (Date.now() - chat.updatedAt.getTime() > CHAT_IDLE_MS) Object.assign(chat, { messages: [], pending: null, constraints: { avoid: [] } });

  // Once the user writes in Hindi script or asks for a language, Genie keeps to it for the rest of the chat.
  const language = languageAsked(text) ?? chat.constraints.language ?? (inHindi(text) ? "hi" as const : undefined);
  const hindi = language === "hi";
  const line = phrases(hindi);

  // Lasting facts go to the profile. The model has no part in this, so it cannot be talked into a change, and nothing here can loosen a safety rule.
  const firm = lastingFacts(text), taste = tasteIn(text);
  const never = taste.always ? taste.avoid.filter((d) => !firm.allergens.includes(d)) : [];
  const next = {
    allergens: [...new Set([...user.allergens, ...firm.allergens])], diet: stricterDiet(user.diet, firm.diet),
    dislikes: normaliseDislikes([...user.dislikes, ...never]).filter((d) => !taste.allow.includes(d)),
    vegDays: [...new Set([...user.vegDays, ...firm.vegDays])],
  };
  const saved = [
    ...(next.diet !== user.diet ? [`diet ${next.diet}`] : []), ...next.allergens.filter((a) => !user.allergens.includes(a)).map((a) => `never ${a.replace("_", " ")}`),
    ...firm.vegDays.filter((d) => !user.vegDays.includes(d)).map((d) => `only veg on ${DAY_NAMES[d]}s`),
    ...next.dislikes.filter((d) => !user.dislikes.includes(d)).map((d) => `never ${d.replace("_", " ")}`), ...user.dislikes.filter((d) => !next.dislikes.includes(d)).map((d) => `${d.replace("_", " ")} is fine again`),
  ];
  if (saved.length) {
    user = await updateProfile(user, next);
    emit({ type: "profile", saved, user });
  }

  // Everything else said in chat is remembered by code for this chat only.
  const said = dietIn(text);
  const lasting: Constraints = {
    ...(language && { language }),
    avoid: [...new Set([...chat.constraints.avoid, ...allergensIn(text)])],
    diet: said.lasting ? stricterDiet(said.lasting, chat.constraints.diet as Diet | undefined) : chat.constraints.diet,
    dislikes: [...new Set([...(chat.constraints.dislikes ?? []), ...taste.avoid])].filter((d) => !taste.allow.includes(d) && !user.dislikes.includes(d)),
  };
  if (JSON.stringify(lasting.dislikes) !== JSON.stringify(chat.constraints.dislikes ?? [])) emit({ type: "taste", dislikes: lasting.dislikes! });
  const now: Constraints = { avoid: lasting.avoid, dislikes: lasting.dislikes, diet: said.now ? stricterDiet(said.now, lasting.diet as Diet | undefined) : lasting.diet };

  // Genie is an ordinary MCP client with a short-lived token. It has no private way to change a cart or place an order.
  const token = await issueToken(user.id, "agent");
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(input.mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));

  const steps: ToolStep[] = [];
  let pending: Pending | null = null;
  let needsPreview = false;
  let cutOff = false;
  const maxTotal = limitIn(text); // "under 300" covers the whole order
  let swapped: string | undefined; // the food being swapped out, for this turn only
  let shown: ShownDish[] = [];
  let reply = "";
  let modelName = "code";
  const tokens = { input: 0, output: 0 };
  const say = (s: string) => { reply += s; emit({ type: "text", delta: s }); };

  async function call(name: string, args: Record<string, unknown>): Promise<ToolStep> {
    const id = randomUUID();
    const sent = { ...args };
    if (LIMITED_TOOLS.has(name)) {
      const avoid = [...new Set([...((args.avoid_allergens as string[]) ?? []), ...now.avoid])];
      if (avoid.length) sent.avoid_allergens = avoid;
      const diet = now.diet ? stricterDiet(now.diet as Diet, args.diet as Diet | undefined) : args.diet;
      if (diet) sent.diet = diet;
    }
    const unwanted = [...(now.dislikes ?? []), ...(swapped && name !== "preview_order" ? [swapped] : [])];
    if (TASTE_TOOLS.has(name) && unwanted.length) sent.avoid_ingredients = unwanted;
    emit({ type: "tool", id, name, args: sent });
    const t = Date.now();
    let ok = false;
    let result: any;
    try {
      const res: any = await client.callTool({ name, arguments: sent });
      ok = !res.isError;
      const raw = res.content?.[0]?.text ?? "{}";
      try { result = res.structuredContent ?? JSON.parse(raw); } catch { result = { error: { code: "INVALID_ARGUMENTS", message: raw } }; }
    } catch (e) {
      result = { error: { code: "TOOL_UNAVAILABLE", message: "This step is not available right now." } };
      console.error(`tool ${name} unavailable`, e);
    }
    const step = { name, args: sent, ok, ms: Date.now() - t, result };
    steps.push(step);
    emit({ type: "tool_result", id, name, ok, ms: step.ms, result });

    if (ok && name === "add_to_cart") { pending = null; needsPreview = !result.empty; }
    if (ok && name === "preview_order") {
      needsPreview = false;
      pending = { confirmationId: result.confirmation_id, total: result.total, highValue: result.requires_second_confirmation, acknowledged: false };
      emit({ type: "preview", preview: result });
    }
    if (ok && name === "search_restaurants") {
      const near = (result.nearest_safe_options ?? []).map((n: any) => ({ d: n.dish, r: n.restaurant.name }));
      const found = result.results.flatMap((g: any) => g.dishes.map((d: any) => ({ d, r: g.restaurant.name })));
      shown = [...found, ...near].slice(0, 12).map(({ d, r }) => ({ id: d.id, name: d.name, price: d.price, spice: d.spice_level, eta: d.eta_minutes, restaurant: r }));
    }
    return step;
  }

  const history = chat.messages as Message[];
  const before = chat.pending;

  try {
    if (before && isClearYes(text)) {
      // The only place Genie can order. It needs a preview from the previous turn and a clear yes from the user in this one.
      if (before.highValue && !before.acknowledged) {
        pending = { ...before, acknowledged: true };
        say(line.again(before.total));
      } else {
        const placed = await call("place_order", { confirmation_id: before.confirmationId, ...(before.highValue && { confirm_high_value: true }) });
        if (placed.ok) {
          emit({ type: "order", order: placed.result });
          say(line.placed(placed.result.restaurant.name, placed.result.estimated_minutes));
        } else {
          if (!hindi) say(`${placed.result.error.message.replace(/ Call preview_order.*/, "")} `);
          const again = await call("preview_order", {});
          say(again.ok ? line.fresh : `Nothing was ordered. ${again.result.error.message}`);
        }
      }
    } else if (before && isClearNo(text)) {
      say(line.notOrdered);
    } else {
      await converse();
      // Suggestions must be dishes from the search. Prices prove it, because they read the same in every language.
      if (wantsIdeas(text) && shown.length && !needsPreview && !pending && reply !== PRIVATE_REPLY && reply !== PRIVATE_REPLY_HI) {
        const said = new Set((reply.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+/g) ?? []).map(Number));
        if (!shown.some((d) => said.has(d.price))) {
          const different = shown.filter((d, i) => shown.findIndex((x) => x.name.replace(/ \(.*/, "") === d.name.replace(/ \(.*/, "")) === i).slice(0, 3);
          reply = line.ideas(different.map((d) => line.at(d.name, d.restaurant, d.price)).join(", "));
          emit({ type: "replace", text: reply });
        }
      }
      // Code previews every changed cart. The model cannot forget it, and it saves a model call.
      if (needsPreview) {
        const p = await call("preview_order", maxTotal ? { max_total: maxTotal } : {});
        if (!p.ok) say(`${reply ? "\n\n" : ""}I could not prepare this order: ${p.result.error.message}. What should I change?`);
      }
      if (pending && !/reply yes\b|हाँ लिखें/i.test(reply)) say(`${reply ? "\n\n" : ""}${line.yesPrompt}`);
      if (cutOff && !reply) say(line.interrupted);
      if (!reply) say(line.unclear);
    }
  } finally {
    await client.close().catch(() => {});
    await revokeToken(token).catch(() => {});
  }

  async function converse(searched?: ToolStep) {
    const available = input.models ?? models();
    if (!available.length) throw new RuleError("NO_MODEL", "Genie is not available right now. Please try again later.", {}, 503);
    const { tools: listed } = await client.listTools();
    const tools: ToolSet = Object.fromEntries(listed.filter((t) => t.name !== "place_order" && (t.name !== "cancel_order" || asksToCancel(text))).map((t) => [t.name, tool({
      description: t.description,
      inputSchema: jsonSchema<Record<string, unknown>>(slimSchema(t.inputSchema) as never),
      execute: async (args) => compactResult(await call(t.name, args)),
    })]));
    const [cart, past] = await Promise.all([client.callTool({ name: "view_cart", arguments: {} }), listOrders(user, 5)]);
    const usual = [...new Set(past.filter((o) => o.status !== "CANCELLED").flatMap((o) => o.items.map((i) => `${i.dish_id} ${i.name} from ${o.restaurant.name}`)))].slice(0, 5);
    swapped = swappedOut(text, ((cart.structuredContent as any)?.items ?? []).map((i: any) => i.name));
    const isOut = (name: string) => !!swapped && name.toLowerCase().includes(swapped);
    const lastShown = (history.findLast((m) => m.shown?.length)?.shown ?? []).filter((d) => !isOut(d.name));

    const ideas = wantsIdeas(text);
    // A diet, a price limit, a taste or a request for ideas is enough to search on, so the model is not free to answer with a question instead.
    const mustSearch = !searched && (ideas || wantsFood(text) || (!!said.now && !said.lasting));
    let held = ""; // text before the search, which is dropped if the search never comes
    let failure: unknown;
    const guard = makeGuard(RULES), persona = makePersona();
    const used = new Set<string>();
    const result = streamText({
      model: withFallback(available, (name) => { used.add(name); modelName = [...used].join(", "); }),
      tools, stopWhen: isStepCount(MAX_STEPS),
      prepareStep: ({ stepNumber }) => (mustSearch && stepNumber === 0 ? { toolChoice: { type: "tool" as const, toolName: "search_restaurants" } } : undefined), temperature: 0.2, maxRetries: 0, abortSignal: input.signal, onError: () => {},
      instructions: buildPrompt(user, compactResult({ name: "view_cart", ok: true, result: cart.structuredContent }), now, lastShown, usual.filter((d) => !isOut(d)), saved) + (ideas ? "\n\nThe user wants ideas. From the search results, name two or three different dishes, each with its restaurant and price, and ask which one to add. Do not change the cart in this turn." : "") + (searched ? `\n\nThe app has already searched for this request. Use these results and do not ask what they want to eat: ${JSON.stringify(compactResult(searched))}` : "") + (hindi ? "\n\nThis chat is in Hindi. Write this whole reply in Hindi, in Devanagari letters, even if the message is in English. Say \"सकती हूँ\", \"करूँगी\" about yourself, and \"आप ... चाहेंगे\" to the user." : language === "en" ? "\n\nThe user asked for English. Write this whole reply in English, even if the message is in Hindi." : isRomanHindi(text) ? "\n\nThe latest message is Hindi in English letters. Write this whole reply the same way, with \"sakti hoon\" for yourself. Never use Devanagari letters in this reply." : "\n\nThe latest message is in English. Write this whole reply in English, with no Hindi sentences in any letters."),
      messages: [...history.slice(-HISTORY).map(({ role, content }) => ({ role, content })), { role: "user" as const, content: text }],
    });
    for await (const part of result.stream) {
      if (part.type === "text-delta") { const safe = persona.feed(guard.feed(part.text)); if (safe) { if (mustSearch && !steps.length) held += safe; else say(safe); } }
      else if (part.type === "text-start" && reply && !/\s$/.test(reply)) say("\n\n");
      else if (part.type === "error") failure = part.error;
      else if (part.type === "finish") { tokens.input += part.totalUsage.inputTokens ?? 0; tokens.output += part.totalUsage.outputTokens ?? 0; }
    }
    const rest = persona.feed(guard.flush()) + persona.flush();
    if (rest) { if (mustSearch && !steps.length) held += rest; else say(rest); }
    if (guard.tripped) {
      console.error("reply blocked by the guard");
      reply = hindi ? PRIVATE_REPLY_HI : PRIVATE_REPLY; // the history keeps only the safe version
      emit({ type: "replace", text: reply });
      return;
    }
    // Some models ignore a required tool. Then code searches, and the model answers again with real dishes in front of it.
    const ignored = !!held || (failure as Error | undefined)?.name === "AI_ToolChoiceViolationError";
    if (mustSearch && ignored && !steps.length) {
      const found = await call("search_restaurants", maxTotal ? { max_price: maxTotal } : {});
      if (found.ok) return converse(found);
    }
    if (failure && (steps.length || reply)) cutOff = true;
    if (!failure || steps.length || reply) return; // work already done is kept, and a changed cart still gets its preview
    // A refused key never recovers by waiting, so callers must be able to tell it from a rate limit.
    if ([400, 401, 403, 404].includes((failure as { statusCode?: number }).statusCode ?? 0)) {
      throw new RuleError("MODEL_REJECTED", "Genie is not available right now. Please try again later.", {}, 503);
    }
    throw new RuleError("MODEL_BUSY", "Genie is busy right now. Please try again in a minute.", {}, 503);
  }

  const ms = Date.now() - started;
  // The app's own closing line is left out of the history, or the model starts to copy it.
  const messages: Message[] = [...history, { role: "user", content: text }, { role: "assistant", content: YES_PROMPTS.reduce((t, p) => t.replace(p, ""), reply).trim() || "Here is your order preview.", ...(shown.length && { shown }) }];
  await db.update(chats).set({ messages: messages.slice(-40), pending, constraints: lasting, updatedAt: new Date() }).where(eq(chats.id, chatId));
  await db.insert(agentRuns).values({
    id: randomUUID(), userId: user.id, chatId, model: modelName, inputTokens: tokens.input, outputTokens: tokens.output, latencyMs: ms,
    trace: steps.map(({ name, args, ok, ms, result }) => ({ name, args, ok, ms, error: result?.error?.code })),
  });
  emit({ type: "done", chatId, ms, tokens: tokens.input + tokens.output });
  return { chatId, reply, steps, tokens, ms };
}
