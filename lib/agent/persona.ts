/**
 * Genie speaks as a woman, in words and in voice. Hindi verbs show the speaker's gender, and models often slip into the
 * masculine, so first-person forms are corrected here. Only "I" forms change: "हूँ" and "ूँगा" never describe anyone else.
 */
const END = "(?![\\u0900-\\u0963\\u0970-\\u097F])"; // the sentence mark । sits inside the Devanagari block
const AM = "(?:हूँ|हूं)";
const RULES: [RegExp, string][] = [
  [new RegExp(`ता(\\s+(?:ही\\s+|भी\\s+)?${AM}${END})`, "g"), "ती$1"],
  [new RegExp(`(रह|चुक|वाल)ा(\\s+${AM}${END})`, "g"), "$1ी$2"],
  [new RegExp(`गया(\\s+${AM}${END})`, "g"), "गई$1"],
  [new RegExp(`(ूँ|ूं|ऊँ|ऊं)गा${END}`, "g"), "$1गी"],
  [/समझ गया(?=[।.,!?])/g, "समझ गई"],
  [/(नहीं\s+\S+\s+)सकता(?=[।.,!?])/g, "$1सकती"], // "मैं यह नहीं कर सकता।" drops the हूँ; other subjects keep है
  [/\b(\w+t)a(\s+(?:hi\s+|bhi\s+)?(?:hoon|hun|hoo|hu)\b)/gi, "$1i$2"],
  [/\b(rah|chuk)a(\s+(?:hoon|hun|hoo|hu)\b)/gi, "$1i$2"],
  [/\b(\w{2,}(?:un|oon)g)a\b/gi, "$1i"],
];
export const asHer = (text: string) => RULES.reduce((t, [p, w]) => t.replace(p, w), text);

/** The same for a stream. The last two words wait, because "सकता" can only be corrected once "हूँ" has arrived. */
export function makePersona() {
  let held = "";
  return {
    feed(delta: string): string {
      held = asHer((held + delta).replace(/\*\*/g, "")); // the chat shows plain text, so bold marks would be visible
      const cut = held.search(/\S+\s+\S*$/);
      if (cut < 1) return "";
      const out = held.slice(0, cut);
      held = held.slice(cut);
      return out;
    },
    flush(): string { const out = asHer(held); held = ""; return out; },
  };
}
