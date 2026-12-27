# Twiggy Genie

Order food from any AI assistant, over MCP. Built for India AI Open, Round 2 (AI Engineer, Build).

There are three parts in one Next.js app:

- **Commerce API:** restaurants, menus, carts, orders and an order simulator, seeded with the contest dataset.
- **MCP server** at `/mcp`: 8 tools over Streamable HTTP, with a bearer token per user.
- **Genie:** a web agent that orders through the same MCP server as every other client.

Safety rules live in code below MCP, so they hold for any assistant. See [ARCHITECTURE.md](ARCHITECTURE.md).

**Live:** https://ask-twiggy.vercel.app (MCP server: `https://ask-twiggy.vercel.app/mcp`)

## Try it

| What | Where |
|---|---|
| Chat as a guest, no sign-up | Home page, "Try it as a guest" |
| Watch 12 attacks on the live server | `/lab` |
| Use it from Cursor, Claude Desktop or MCP Inspector | `/connect` |

The guest button makes a private account each time, so testers never share a cart. You can also sign up with any email address, because no email is sent.

### Test logins

These work on the live site. The password for both is `twiggy-test-2026`.

| Email | Profile |
|---|---|
| `veg@twiggy.test` | Bengaluru, vegetarian, allergic to peanut, budget ₹500 |
| `nonveg@twiggy.test` | Mumbai, non-vegetarian, allergic to shellfish, budget ₹800 |

They are shared, so another tester may have changed the cart or the profile. Use the guest button for a clean start.

## Get a test token

```bash
curl -X POST https://ask-twiggy.vercel.app/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

This makes a new user and returns `{"token":"..."}`. Send it to `/mcp` as `Authorization: Bearer <token>`.

## Run it locally

Needs Node.js 22 or newer.

```bash
npm install
cp .env.example .env.local   # add GEMINI_API_KEY or GROQ_API_KEY
npm run dev
```

No database setup is needed. Without `DATABASE_URL`, the app uses an embedded Postgres (PGlite) stored in `.data` and seeds itself. Everything except the chat works without a model key.

| Command | Does |
|---|---|
| `npm test` | Policy, MCP contract, edge case, security and agent tests. Needs no keys. |
| `npm run eval` | The 40 sample intents, end to end. Needs a model key. |
| `npm run eval:hard` | Difficult conversations: tricks, typos, Hindi, changes of mind. Needs a model key. |
| `npm run eval:attack` | Attempts to make Genie leak or misbehave. Needs a model key. |
| `npm run db:setup` | Migrates and seeds the database in `DATABASE_URL`, and creates the test logins |

## Deploy

1. Create a Neon Postgres database. Put its pooled URL in `.env.local` as `DATABASE_URL` and run `npm run db:setup`.
2. Import the repo in Vercel. Set `DATABASE_URL`, `APP_URL` and the model keys.

## Feature status

| Requirement | Status |
|---|---|
| M1 Auth and profile | Done |
| M2 Commerce API, ETA, lifecycle, closed restaurants | Done |
| M3 MCP server with confirmation flow | Done |
| M4 Genie agent | Done |
| M5 Guardrails in code | Done |
| M6 Evals | Done, results below |
| G1 Streaming and tool trace | Done |
| G2 Preference memory | Done: likes from past orders, "never" foods saved to the profile, and "not today" foods kept for one chat |
| G3 Live tracking in chat (SSE) | Done |
| Bonus: Hinglish, voice in and out | Done. Chrome uses its own speech recognition. In Brave, Firefox and others, the page records up to 20 seconds and Groq Whisper turns it into text. Words appear while you speak, and nothing is sent until you press Send. Replies are read by the browser's own voice, or by a Gemini voice where the browser has no suitable one, which is common on Linux. Genie is a woman in both words and voice, and keeps to Hindi once you use it, until you ask for English. Recordings are not stored by this app. |
| Extra: veg-only days | Done. A user who eats meat can choose days without it, such as Tuesday, on the profile or by saying "main mangalwar ko non-veg nahi khata". The server enforces it for every assistant, by the date in India. |
| Extra: limits for each assistant | Done, on `/connect`. A token can have full access, a limit per order and per day, or fill the cart only. Any assistant can be turned off at once. Test tokens have full access. |
| Bonus: group orders, time of day or weather suggestions | Not built |

## Evals

Pass or fail comes from tool results and the database, not from what the model says. Each run is saved in `evals/`, including failures.

<!-- evals -->
| Measure | Result |
|---|---|
| Date and first model | 2026-12-27, gemini-flash-lite-latest |
| Task success | 40 of 40 (100%) |
| Constraint violations | 0 |
| Could not run | 0 |
| Average tool calls per task | 2.5 |
| Time to finish the first reply | median 4.0 s, 95th percentile 6.9 s |
| Average tokens per task | 6751 in, 113 out |
| Average cost per task | $0.0023 at list price ($0.3 in, $2.5 out per million tokens). The run used free tiers, so nothing was paid. |
| Failed | none |
<!-- /evals -->

### What failed, and what changed

**First run: 33 of 40, with no constraint violations** ([saved run](evals/results-2026-12-26T1619.json)). Intent 3 is the clearest failure. A user with a shellfish allergy asked for prawn curry. Genie refused, which was right, and then offered a fish curry without searching any menu. It had invented the suggestion.

- **Cause:** the prompt told the model to suggest something safe, but nothing told it to look first. Four of the seven failures were this one.
- **Change:** Genie must search before it refuses, and may name only dishes that a tool returned. When nothing fits, the search itself returns `nearest_safe_options`, so there is always a real dish to offer.
- **Result:** 40 of 40 on the next run. The judge's rules did not change, only the wording of one message.

The other three failures were refusing 10 biryanis because of the usual budget, asking a question when "jain food, gluten free" was already enough, and offering a replacement while the search result hid that it was only a partial match.

**The 40 intents do not cover everything.** Checking the brief's own example, "swap the paneer for something less spicy", on the live site showed Genie swapping paneer for a milder paneer dish. Code now reads what is being swapped out and hides it from that turn's searches (`swappedOut` in `lib/agent/understand.ts`). It has a unit test, and a case in `npm run eval:hard`.

**The checks did not look at the language of a reply.** After the Hindi work, English messages on the live site got Hindi answers, because the prompt held Hindi example phrases for every chat. Those examples now appear only in Hindi chats. A Hinglish request also got a question instead of a search, so code now requires a search when a message has a price limit or a taste (`wantsFood`). New cases in `npm run eval:hard` cover both. The 40-request run above was made before these changes, and before veg-only days and assistant limits.

## Known limits

- With an outside assistant, a confirmation id proves that a preview happened. It cannot prove that a person said yes. A spending limit on `/connect` caps what a wrong yes can cost.
- A limit belongs to one token, so two connected assistants can together spend more than either limit.
- `open_hours` is shown but does not block orders. The dataset README names `is_open` as the rule.
- Addresses are not geocoded. Delivery time is measured from the city centre.
- On the free tier, each of the two Whisper models takes 100 requests a day. The smaller one shows live words, up to 6 requests per recording, so those stop first and the text then appears at the end. When both run out, Genie asks the user to type. Chrome does not use them.
- The three Gemini voice models read about 10 replies a day each on the free tier. When they run out, the page says so. Chrome uses its own voices.
- Free model tiers have small limits. If all models are busy, Genie asks the user to try again. The MCP server does not use a model.
- The dataset has no biryani in Bengaluru, Delhi or Pune, so Genie says so and offers something else.

## AI usage log

Nearly all of the code, tests and docs were written by an AI tool, directed by the author of this repo.

| Date | Tool | Used for | Checked by |
|---|---|---|---|
| 26 Dec 2026 | Claude Code (Claude Opus 5.6) | Architecture plan, then the first version of the code, tests and docs | Automated tests, type check, build |
| 26 Dec 2026 | Claude Code | Finding and fixing the failures in the first eval run | Second eval run |
| 26 Dec 2026 | Claude Code | Edge case and security tests, asked for by the author, and the fixes they led to | `npm test`, `npm run eval:hard`, `npm run eval:attack` |
| 26 Dec 2026 | Claude Code | Chat preferences and saved preferences. The author set the rule: "not today" ends with the chat, "never" goes to the profile. | Tests, and a check in the browser |
| 26 Dec 2026 | Claude Code | Deployment, and a second comparison with the brief, which found the swap bug | Checks against the live site |
| 27 Dec 2026 | Claude Code | Veg-only days and assistant limits. The author chose both from a list of ideas. | Tests, and calls to the live MCP server |
| In the app | Gemini, then Groq models | Genie's replies and choice of tools | Rules in code, below MCP |
