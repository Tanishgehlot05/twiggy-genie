# Architecture

## The main decision

An outside assistant connects straight to the MCP server. Nothing in Genie's prompt protects that path. So every rule lives in a service layer below MCP, and the model is treated as an untrusted client that is good at language.

```mermaid
flowchart TD
  X[Claude Desktop, Cursor, Inspector, hidden tests] -->|user's bearer token| M["/mcp: 8 tools"]
  B[Browser] -->|session cookie| C["/api/chat: Genie"]
  B -->|session cookie| R["/api: commerce REST"]
  C -->|10-minute bearer token| M
  C --> L[Gemini, then Groq]
  M --> S[Services: search, cart, orders]
  R --> S
  S --> P[policy.ts: pure rules]
  S --> D[(Postgres)]
```

| Path | Holds |
|---|---|
| `lib/policy.ts` | Diet, allergens and limits. Pure functions. |
| `lib/injection.ts` | Cleaning of restaurant text |
| `lib/services/` | Users, catalogue, cart, orders |
| `lib/mcp/server.ts` | Tool schemas, mapped to services |
| `lib/agent/` | Genie: prompt, loop, yes gate |
| `lib/lab/scenarios.ts` | Attacks used by both `/lab` and the tests |
| `evals/` | Runner and judge for the sample intents |

## Data model

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ tokens : holds
  users ||--o| carts : has
  carts ||--o{ cart_items : contains
  restaurants ||--o{ dishes : sells
  dishes ||--o{ cart_items : "is in"
  users ||--o{ confirmations : previews
  confirmations |o--o| orders : "places one"
  users ||--o{ orders : places
  users ||--o{ chats : has
  users ||--o{ agent_runs : logs
```

- Every user-owned row is read with the `user_id` that came from the token. No tool accepts a user id.
- Tokens are stored as SHA-256 hashes and passwords as salted scrypt hashes. A browser session does not work on `/mcp`, and an MCP token does not work as a session.
- Orders keep a copy of names and prices, so later menu changes do not alter history.

## Why the confirmation id lives in code

A prompt can ask a model to confirm. It cannot make it. `place_order` runs one transaction:

1. Lock the confirmation row, searched by id and user.
2. Refuse if it is unknown, used or expired (5 minutes).
3. Lock the cart and compare its hash with the previewed one. The hash covers dishes, quantities, prices and address.
4. Run every rule again, because the profile may have changed.
5. Above ₹2,000, require `confirm_high_value`.
6. Check the limits of the assistant that is asking, if it has any.
7. Create the order, mark the id used, empty the cart.

If two calls arrive together, the second waits for the lock and then finds the id used. It gets an error that contains the existing order id, so nothing is ordered twice.

### Limits for each assistant

The id proves that a preview happened, not that a person agreed. An outside assistant could say yes by itself. So a user can cap each token on `/connect`: rupees per order, rupees per day, or no ordering at all.

- The limits are columns on `tokens`, and an order records which token placed it. The day starts at midnight in India, and a cancelled order gives its amount back.
- The check runs while the cart row is locked, so two orders sent together cannot both fit under the daily limit.
- No MCP tool can change a limit, and an MCP token does not work on the website's API. A refused order stays in the cart, and the user can place it on the website.
- Turning an assistant off deletes its token. Every request looks its token up, so this works at once.
- Genie's own token has no such limit, because code, not the model, places its orders after the user's yes.

## Guardrails

- **Allergens:** profile words are normalised ("groundnuts" is peanut). A dish is checked by its declared allergens and by its name. If allergen data is missing, the dish is blocked. An empty list means none were declared.
- **Diet:** ordered jain, veg, eggetarian, nonveg. A request may tighten the diet but not loosen it.
- **Veg-only days:** on a chosen day the diet tightens to veg, by the date in India. `effectiveLimits` is the one place that decides, so search, cart, preview and order all agree. Chicken previewed at 11:58 PM on Monday is refused at 12:01 AM on Tuesday. The saved diet itself does not change.
- **Injected text:** sentences that address an assistant or mention approval or addresses are removed as the catalogue loads, along with all text after them. If a new attack passes the filter, it still cannot order, change an address or unblock a dish, because no rule reads descriptions and no tool changes an address.

## What Genie remembers

| The user says | Kept where | Until |
|---|---|---|
| "No onions", "pyaz nahi chahiye" | `chats.constraints` | A new chat, or 2 hours without a message |
| "Never onions", "kabhi nahi" | `profiles.dislikes` | The user takes it back in chat or on the Profile page |
| "I am allergic to peanuts", "I am Jain" | `profiles.allergens`, `profiles.diet` | Only the Profile page can loosen it |
| "I don't eat meat on Tuesdays" | `profiles.veg_days` | Only the Profile page can loosen it |
| "My friend is allergic", "vegetarian today" | `chats.constraints` | A new chat, or 2 hours without a message |

Code in `understand.ts` decides this, not the model, so nobody can talk Genie into removing an allergy. Dislikes are taste: they hide dishes from search and add a note to the receipt, but never block an order.

The dataset does not list onion or garlic. Jain food has neither, so only Jain-friendly dishes count as free of them. For ingredients the data cannot confirm, such as mushroom, the receipt says so.

## Security

| Risk | Defence |
|---|---|
| Genie reveals its instructions, tools or model | The prompt forbids it. `lib/agent/guard.ts` also checks every reply as it streams and replaces it if it copies 7 instruction words in a row, or contains a token, key, tool name, provider name or long encoded text. |
| Something worse than instructions leaks | The prompt holds no token, key, email or user id |
| A hijacked model orders or cancels | It never gets `place_order`. It gets `cancel_order` only in a turn where the user mentions cancelling. |
| Password guessing | 10 tries per email and 30 per address in 10 minutes, with scrypt hashes |
| Flooding and spent model quota | Limits per address for chat, guest accounts and test tokens, and per user for `/mcp` and daily chat turns |
| Oversized requests | 100 KB per body, 1 MB per voice recording, and 20 calls per MCP batch |
| A misheard "yes" places an order | Spoken words only fill the message box. The user reads them and presses Send. Silent recordings are dropped. |
| Script injection and framing | React escaping, a Content Security Policy, and no framing |
| Requests from other sites | SameSite cookies, and cross-site writes are refused |

**What remains:** the guard matches words, so a model tricked into paraphrasing its rules in another language could still give their meaning away. That exposes style rules only, because the safety rules do not depend on being secret. The policy also allows inline scripts, which Next.js needs without per-request nonces.

## How Genie decides

**Ask or act.** It acts if the request gives anything to search for. It asks one question if there is nothing to search for, or if the request refers to something that does not exist, such as "make it two" with an empty cart. It never asks for what the profile already says.

**The yes gate.** The model is never given `place_order`. Code calls it only when the previous turn ended with a preview and this message is a plain yes. "Yes but make it two" goes back to the model. Any other message cancels the pending preview, so a later "yes" to a different question cannot order.

**Other parts done by code, not the model:**
- Allergens stated in chat are stored and added to every later tool call.
- A changed cart is always previewed, even if the model forgets.
- Chat history is stored on the server, so a browser cannot forge a preview.

If the first model fails before doing anything, the next provider takes over. Once a tool has run, it does not retry, because that could add dishes twice.

## Order simulator

Status is calculated from `placed_at` and the clock. There is no background job, so nothing stops on a restart, any server can answer, and tests can pass their own time. ETA is the longest cooking time in the cart plus travel: straight-line distance × 1.3 at 25 km/h.

## Trade-offs

| Choice | Gain | Cost |
|---|---|---|
| One app instead of three services | One deploy and one link | Parts cannot scale separately |
| Stateless MCP | Works on serverless, no lost sessions | No server-initiated messages, such as elicitation |
| Genie calls `/mcp` over HTTP | It proves the public path works | A few extra milliseconds per call |
| Bearer tokens instead of OAuth | Simple for tests and Cursor | Clients that support only OAuth cannot connect |
| Catalogue cached in memory | Fast search | A catalogue change needs a restart |
| Yes detected by a word list | Predictable and testable | An unusual yes gets a new preview, never a wrong order |
| One restaurant per cart | One delivery and one ETA | No mixed orders |
| `open_hours` not enforced | Follows the dataset's rule | Late-night orders are possible |
