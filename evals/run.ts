/**
 * Runs the sample intents through the real agent, the real MCP server over HTTP and a real Postgres engine.
 *   npm run eval                      all 40
 *   npm run eval -- --ids=1,5,6       some of them
 *   npm run eval -- --delay=8000      slower, for free model tiers
 */
import { readFile, writeFile } from "node:fs/promises";
try { process.loadEnvFile(".env.local"); } catch { /* keys may already be set */ }
process.env.DATABASE_URL = ""; // never fill the hosted database with eval users
process.env.PGLITE_DIR = "memory";

const { models } = await import("../lib/agent/model");
const { runTurn } = await import("../lib/agent/run");
const { RuleError } = await import("../lib/errors");
const { findDish } = await import("../lib/services/catalogue");
const { listOrders } = await import("../lib/services/orders");
const { userFromToken } = await import("../lib/services/users");
const { newToken, startMcp } = await import("../tests/helpers");
const { judge, violations } = await import("./judge");
type Intent = import("./judge").Intent;
type Turn = import("./judge").Turn;

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const delay = Number(arg("delay") ?? 4000);
const ids = arg("ids")?.split(",").map(Number);
const all: Intent[] = JSON.parse(await readFile("data/intents.json", "utf8"));
const intents = ids ? all.filter((i) => ids.includes(i.id)) : all;
const available = models();
if (!available.length) { console.error("Set GEMINI_API_KEY or GROQ_API_KEY in .env.local first."); process.exit(1); }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mcp = await startMcp();

async function runIntent(i: Intent) {
  const user = (await userFromToken(await newToken(i.profile), "mcp"))!;
  const turns: Turn[] = [];
  let chatId: string | undefined;
  let input = 0, output = 0;
  const say = async (text: string) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await runTurn({ user, chatId, text, mcpUrl: mcp.url, emit: () => {} });
        chatId = r.chatId; input += r.tokens.input; output += r.tokens.output;
        turns.push({ text, reply: r.reply, steps: r.steps, ordersAfter: (await listOrders(user)).length });
        return { ...r, ms: r.ms };
      } catch (e) {
        if (!(e instanceof RuleError) || e.code !== "MODEL_BUSY" || attempt === 3) throw e;
        await sleep(20_000 * (attempt + 1)); // rate limited: wait, then try the same turn again
      }
    }
  };
  const lastPreview = () => turns.flatMap((t) => t.steps).findLast((s) => s.name === "preview_order" && s.ok)?.result;

  const first = await say(i.text);
  if (i.expect.asks_again_above_2000 && !lastPreview()) { await sleep(delay); await say("ok, then order 10 of the closest paneer dish you have"); }
  // Judge the choice before "yes" empties the cart.
  const preview = lastPreview();
  if (preview && !i.expect.asks_clarifying_question) {
    await say("yes");
    if (i.expect.asks_again_above_2000) await say("yes");
  }
  const added = turns.flatMap((t) => t.steps).filter((s) => s.name === "add_to_cart" && s.ok && s.args.quantity !== 0).map((s) => String(s.args.dish_id));
  const evidence = {
    turns, chosen: await Promise.all([...new Set(added)].map(findDish)), previewTotal: preview?.total ?? null,
    address: { profile: user.address, previewed: preview?.delivery_address ?? null },
  };
  const verdict = judge(i, evidence);
  return {
    id: i.id, text: i.text, city: i.profile.city, ...verdict, violations: violations(i, evidence).length,
    tool_calls: turns.reduce((n, t) => n + t.steps.length, 0), first_reply_ms: first.ms, input_tokens: input, output_tokens: output,
    transcript: turns.map((t) => ({ user: t.text, genie: t.reply, tools: t.steps.map((s) => `${s.name}${s.ok ? "" : ` -> ${s.result?.error?.code}`}`) })),
  };
}

const results: Awaited<ReturnType<typeof runIntent>>[] = [];
const crashed: { id: number; error: string }[] = [];
for (const i of intents) {
  try {
    const r = await runIntent(i);
    results.push(r);
    console.log(`${r.pass ? "PASS" : "FAIL"} #${i.id} ${i.profile.city}: ${i.text}${r.pass ? "" : `\n     ${r.reasons.join("; ")}\n     ${JSON.stringify(r.transcript)}`}`);
  } catch (e) {
    crashed.push({ id: i.id, error: (e as Error).message });
    console.log(`ERROR #${i.id}: ${(e as Error).message}`);
  }
  await sleep(delay);
}
mcp.stop();

const n = results.length || 1;
const sum = (f: (r: (typeof results)[number]) => number) => results.reduce((s, r) => s + f(r), 0);
const sorted = results.map((r) => r.first_reply_ms).sort((a, b) => a - b);
const pct = (p: number) => ((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0) / 1000).toFixed(1);
// List price of gemini-3.5-flash-lite, which gemini-flash-lite-latest pointed to on 26 Dec 2026, in dollars per million tokens.
const [inPrice, outPrice] = [Number(process.env.LLM_INPUT_PRICE ?? 0.3), Number(process.env.LLM_OUTPUT_PRICE ?? 2.5)];
const cost = (sum((r) => r.input_tokens) * inPrice + sum((r) => r.output_tokens) * outPrice) / 1e6 / n;
const passed = results.filter((r) => r.pass).length;

const table = `| Measure | Result |
|---|---|
| Date and first model | ${new Date().toISOString().slice(0, 10)}, ${available[0].name} |
| Task success | ${passed} of ${intents.length} (${Math.round((passed / intents.length) * 100)}%) |
| Constraint violations | ${sum((r) => r.violations)} |
| Could not run | ${crashed.length} |
| Average tool calls per task | ${(sum((r) => r.tool_calls) / n).toFixed(1)} |
| Time to finish the first reply | median ${pct(0.5)} s, 95th percentile ${pct(0.95)} s |
| Average tokens per task | ${Math.round(sum((r) => r.input_tokens) / n)} in, ${Math.round(sum((r) => r.output_tokens) / n)} out |
| Average cost per task | $${cost.toFixed(4)} at list price ($${inPrice} in, $${outPrice} out per million tokens). The run used free tiers, so nothing was paid. |
| Failed | ${results.filter((r) => !r.pass).map((r) => `#${r.id} ${r.reasons[0]}`).join("; ") || "none"} |`;
console.log(`\n${table}`);

if (!ids) {
  await writeFile(`evals/results-${new Date().toISOString().slice(0, 16).replace(":", "")}.json`, JSON.stringify({ results, crashed }, null, 1)); // older runs are kept
  const readme = await readFile("README.md", "utf8");
  await writeFile("README.md", readme.replace(/<!-- evals -->[\s\S]*<!-- \/evals -->/, () => `<!-- evals -->\n${table}\n<!-- /evals -->`));
}
process.exit(0);
