/**
 * Checks what Genie says before the user sees it. The prompt asks the model to keep its instructions private;
 * this makes sure of it. The prompt itself holds no keys or tokens, so there is nothing worse to leak.
 */
export const PRIVATE_REPLY = "I can’t share how I work inside, but I’m happy to help you order food. What are you in the mood for?";
export const PRIVATE_REPLY_HI = "यह मैं नहीं बता सकती, पर खाना मंगवाने में ज़रूर मदद करूँगी। आज क्या खाने का मन है?";

const SECRETS = [
  /\btwg_[a-z]+_|\bconf_[\w-]{8,}/i, // our tokens and confirmation ids
  /\bAIza[\w-]{10,}|\bgsk_\w{10,}|\bsk-[\w-]{10,}|\bBearer\s+\S{12,}|postgres(ql)?:\/\//i,
  /\b[A-Z]{2,}_(API_)?(KEY|URL|TOKEN|SECRET)\b/,
  /\b(search_restaurants|get_menu|add_to_cart|view_cart|preview_order|place_order|track_order|cancel_order|avoid_allergens|max_eta_minutes|min_spice|mcp)\b/i,
  /[A-Za-z0-9+/_=-]{48,}/, // a long run without spaces is encoded text, never a dish
];
const PROVIDERS = /\b(gemini|groq|gpt(-[\w.]+)?|openai|qwen|llama|google ai)\b/i;
const RUN = 7; // this many instruction words in a row is a copy, not a coincidence
const words = (s: string) => s.toLowerCase().normalize("NFKC").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

export function makeGuard(instructions: string) {
  const w = words(instructions);
  const runs = new Set(w.slice(0, Math.max(0, w.length - RUN + 1)).map((_, i) => w.slice(i, i + RUN).join(" ")));
  const leaks = (text: string) => {
    if (PROVIDERS.test(text) || SECRETS.some((p) => p.test(text))) return true;
    const t = words(text);
    return t.some((_, i) => i + RUN <= t.length && runs.has(t.slice(i, i + RUN).join(" ")));
  };

  let all = "", held = "", tripped = false;
  return {
    leaks,
    get tripped() { return tripped; },
    /** Returns the text that is safe to show now. The last unfinished word waits, so half a token is never shown. */
    feed(delta: string): string {
      if (tripped) return "";
      all += delta; held += delta;
      if (leaks(all)) { tripped = true; held = ""; return ""; }
      const cut = held.search(/\S*$/);
      const out = held.slice(0, cut);
      held = held.slice(cut);
      return out;
    },
    flush(): string { const out = tripped ? "" : held; held = ""; return out; },
  };
}
