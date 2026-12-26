# Twiggy Genie

Order food from any AI assistant, over MCP. Built for India AI Open, Round 2 (AI Engineer, Build).

There are three parts in one Next.js app:

- **Commerce API:** restaurants, menus, carts, orders and an order simulator, seeded with the contest dataset.
- **MCP server** at `/mcp`: 8 tools over Streamable HTTP, with a bearer token per user.
- **Genie:** a web agent that orders through the same MCP server as every other client.

Safety rules live in code below MCP, so they hold for any assistant. See [ARCHITECTURE.md](ARCHITECTURE.md).

**Live:** https://twiggy-genie-sepia-two.vercel.app (MCP server: `https://twiggy-genie-sepia-two.vercel.app/mcp`)

## Try it

| What | Where |
|---|---|
| Chat as a guest, no sign-up | Home page, "Try it as a guest" |
| Watch 12 attacks on the live server | `/lab` |
| Use it from Cursor, Claude Desktop or MCP Inspector | `/connect` |

There is no shared test login. The guest button makes a private account each time, so testers never share a cart. You can also sign up with any email address, because no email is sent.

## Get a test token

```bash
curl -X POST http://localhost:3000/api/eval/token \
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
| `npm run db:setup` | Migrates and seeds the database in `DATABASE_URL` |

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
| M6 Evals | Script done, results below |
| G1 Streaming and tool trace | Done |
| G2 Preference memory | Done: likes from past orders, "never" foods saved to the profile, and "not today" foods kept for one chat |
| G3 Live tracking in chat (SSE) | Done |
| Bonus: Hinglish, voice in and out | Done. Voice input needs a browser with speech recognition, such as Chrome. |
| Bonus: group orders, weather suggestions | Not built |

## Evals

Pass or fail comes from tool results and the database, not from what the model says. Each run is saved in `evals/`, including failures.

<!-- evals -->
| Measure | Result |
|---|---|
| Date and first model | 2026-12-26, gemini-flash-lite-latest |
| Task success | 40 of 40 (100%) |
| Constraint violations | 0 |
| Could not run | 0 |
| Average tool calls per task | 3.0 |
| Time to finish the first reply | median 5.1 s, 95th percentile 15.3 s |
| Average tokens per task | 6739 in, 140 out |
| Average cost per task | Not priced: set LLM_INPUT_PRICE and LLM_OUTPUT_PRICE |
| Failed | none |
<!-- /evals -->

## Known limits

- With an outside assistant, a confirmation id proves that a preview happened. It cannot prove that a person said yes.
- `open_hours` is shown but does not block orders. The dataset README names `is_open` as the rule.
- Addresses are not geocoded. Delivery time is measured from the city centre.
- Free model tiers have small limits. If all models are busy, Genie asks the user to try again. The MCP server does not use a model.
- The dataset has no biryani in Bengaluru, Delhi or Pune, so Genie says so and offers something else.

## AI usage log

| Date | Tool | Used for | Checked by |
|---|---|---|---|
| 26 Dec 2026 | Claude Code (Claude Opus 5.6) | Architecture plan, and the first version of the code, tests and docs | Automated tests, type check and build. _Add your own review notes here._ |
