import { KNOWN_ALLERGENS, normaliseAllergens, stricterDiet, type Diet } from "../policy";

/** Small, predictable readers for the few phrases where a model's guess is not good enough. */

/** Devanagari words these readers care about, in the spelling the rules below use. */
const HINDI: [RegExp, string][] = Object.entries({
  "मूंगफली|मूँगफली": "peanut", "दूध|दही|पनीर|डेयरी": "milk", "अंडे|अंडा|अण्डा": "egg", "गेहूं|गेहूँ": "wheat", "सोया": "soy", "मछली": "fish", "झींगा|झींगे": "prawn",
  "काजू": "cashew", "बादाम": "almond", "मेवे|मेवा": "nuts", "एलर्जी": "allergy", "बिना": "bina", "शाकाहारी": "shakahari", "जैन": "jain", "मैं": "main", "मुझे": "mujhe",
  "अंदर": "andar", "कम": "kam", "रुपये|रुपए|रुपया": "rupaye", "हाँ|हां": "haan", "जी": "ji", "ठीक": "theek", "है|हैं": "hai", "कर": "kar", "दीजिए|दीजिये": "dijiye", "दो": "do",
  "करो": "karo", "ऑर्डर|आर्डर": "order", "नहीं|नही": "nahi", "मत": "mat", "लेकिन|पर": "lekin", "से": "se", "के": "ke", "और": "aur", "या": "or", "मंगवा": "mangwa",
}).map(([k, v]) => [new RegExp(`(?<![\\p{L}\\p{M}])(?:${k})(?![\\p{L}\\p{M}])`, "gu"), v]);

function plain(text: string): string {
  const t = text.normalize("NFC").replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/👍|👌|✅/gu, " yes ").replace(/👎|❌/gu, " no ").replace(/[’‘]/g, "'");
  return HINDI.reduce((s, [p, w]) => s.replace(p, w), t).toLowerCase();
}

const YES = new Set("yes y yeah yep yup ok okay sure confirm confirmed haan han haa ha ji theek thik sahi done yes_do".split(" "));
const YES_PADDING = new Set("please pls it this that the order now go ahead place proceed hai looks good great perfect thanks and i want to for me sir bhai absolutely bilkul".split(" "));

/** True only if every word agrees. "Yes but make it two" is a change, not a yes. */
export function isClearYes(text: string): boolean {
  if (text.includes("?")) return false;
  const t = plain(text)
    // In Hindi "do" means both "give" and "two", so "haan kar do" agrees but "haan do kar do" asks for two.
    .replace(/\b(?:order |place )?(?:kar|de|mangwa|bhej) (?:do|dijiye|de)\b|\bkaro\b|\bdo it\b/g, " yes_do ");
  const words = t.replace(/[^\p{L}\p{M}\p{N}_\s']/gu, " ").split(/\s+/).filter(Boolean);
  const agrees = words.some((w) => YES.has(w)) || /\b(go ahead|place (it|the order)|order it)\b/.test(t);
  return words.length > 0 && words.length <= 10 && agrees && words.every((w) => YES.has(w) || YES_PADDING.has(w));
}

const NO = /^\s*(no|nope|nahi|nahin|na|mat kar(o| do)?|don't|do not|cancel that|stop|wait|not now|leave it|rehne do)\b/;
export const isClearNo = (text: string) => NO.test(plain(text)) && text.trim().split(/\s+/).length <= 4;

/** The cancel tool exists only in a turn where the user mentions cancelling, so no other text can trigger it. */
export const asksToCancel = (text: string) => /cancel|radd|रद्द|कैंसिल|कैंसल/i.test(text);

const GENERAL = /^(peanuts?|groundnuts?|mo?u?o?ngpha?li|nuts?|treenut|dairy|milk|lactose|gluten|wheat|soya?|eggs?|shellfish|fish|seafood)$/;
function known(phrase: string, allowSpecific: boolean): string[] {
  const parts = phrase.replace(/tree[\s-]?nuts?/g, "treenut").split(/[^a-z]+/).filter(Boolean);
  return normaliseAllergens(allowSpecific ? parts : parts.filter((p) => GENERAL.test(p))).filter((a) => (KNOWN_ALLERGENS as readonly string[]).includes(a));
}

/** Allergens named in chat are enforced by code from then on, even if the model forgets them. */
export function allergensIn(text: string): string[] {
  const t = plain(text);
  const list = "([a-z -]+(?:(?:,|&)\\s*[a-z -]+)*)";
  const rules: [RegExp, boolean][] = [
    [new RegExp(`(?<!not |n't |never )\\b(?:allergic to|allergy to|allergies?:|intolerant to)\\s+${list}`, "g"), true],
    [new RegExp(`\\b(?:can't|cannot|can not|don't|do not) (?:eat|have|take)\\s+${list}`, "g"), true],
    [/\b([a-z]+(?:[\s-]nuts?)?(?: (?:aur|and|or|&) [a-z]+)*)\s+(?:se )?(?:allergy|allergic|intoleran\w+)\b/g, true],
    [/\b(?:no|without|avoid|bina)\s+((?:any\s+)?[a-z-]+(?:\s+nuts?)?(?:\s*(?:,|and|or|aur|&)\s*[a-z-]+)*)/g, false],
    [/\b((?:tree[\s-]?)?[a-z]+)[\s-]free\b/g, false],
  ];
  const found = rules.flatMap(([p, specific]) => [...t.matchAll(p)].flatMap((m) => known(m[1], specific)));
  if (/\bvegan\b/.test(t) && !/\bnot (a )?vegan\b/.test(t)) found.push("dairy", "egg");
  return [...new Set(found)];
}

/** `lasting` is a statement about the person. `now` covers only this request, such as "a vegetarian dinner". */
export function dietIn(text: string): { lasting?: Diet; now?: Diet } {
  const t = plain(text).replace(/non[\s-]?veg(etarian)?/g, "").replace(/\bnot (an? )?(vegetarian|vegan|veg|jain)\b/g, "");
  const jain = /\bjain\b/.test(t), veg = /\b(pure veg|vegetarian|vegan|veg only|only veg|shakahari)\b/.test(t);
  const said = /\b(i'?m|i am|main|we are|we're)\b[^.!?]{0,20}\b(jain|vegetarian|vegan|veg|shakahari)\b/.exec(t)?.[2];
  const lasting = said ? (said === "jain" ? "jain" : "veg") : undefined;
  const now = jain ? "jain" : veg ? "veg" : undefined;
  return { lasting, now: lasting && now ? stricterDiet(lasting, now) : (now ?? lasting) };
}

/** "under 300", "300 ke andar", "max ₹1,000". Times and distances are not prices. */
export function limitIn(text: string): number | undefined {
  const t = plain(text).replace(/(\d),(?=\d{3}\b)/g, "$1");
  const m = /\b(?:under|below|within|less than|up ?to|max(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|hour|hr|km|kilo))/.exec(t)
    ?? /(\d{2,6})\s*(?:₹|rs\.?|rupees|rupaye)?\s*(?:ke|se)\s*(?:andar|kam|neeche)/.exec(t);
  return m ? Number(m[1]) : undefined;
}
