import { KNOWN_ALLERGENS, normaliseAllergens, stricterDiet, type Diet } from "../policy";

/** Small, predictable readers for the few phrases where a model's guess is not good enough. */

const YES = new Set("yes y yeah yep yup ok okay sure confirm confirmed haan han haa ha ji theek thik sahi done".split(" "));
const YES_PADDING = new Set("please pls it this that the order now go ahead place do proceed hai kar karo do de dijiye bilkul absolutely looks good great perfect thanks and i want to for me sir bhai order's".split(" "));
const NO = /^(no|nope|nahi|nahin|na|mat karo|don'?t|do not|cancel that|stop|wait|not now|leave it|rehne do)\b/i;

/** True only if every word agrees. "Yes but make it two" is a change, not a yes. */
export function isClearYes(text: string): boolean {
  if (text.includes("?")) return false;
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter(Boolean);
  const agrees = words.some((w) => YES.has(w)) || /\b(go ahead|place (it|the order)|order (it|kar do|karo))\b/i.test(text);
  return words.length > 0 && words.length <= 10 && agrees && words.every((w) => YES.has(w) || YES_PADDING.has(w));
}
export const isClearNo = (text: string) => NO.test(text.trim()) && text.trim().split(/\s+/).length <= 4;

const known = (phrase: string, allowSpecific: boolean) => {
  const parts = phrase.toLowerCase().replace(/tree[\s-]?nuts?/g, "treenut").split(/\s*(?:,|\band\b|\bor\b|&|\baur\b)\s*|\s+/).filter(Boolean);
  const names = allowSpecific ? parts : parts.filter((p) => /^(peanuts?|groundnuts?|nuts?|treenut|dairy|milk|lactose|gluten|soya?|eggs?|shellfish|fish|seafood)$/.test(p));
  return normaliseAllergens(names).filter((a) => (KNOWN_ALLERGENS as readonly string[]).includes(a));
};

/** Allergens named in chat are enforced by code from then on, even if the model forgets them. */
export function allergensIn(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(/\b(?:allergic to|allergy to|allergies?:)\s+([a-z ,&-]{3,60})/gi)) found.push(...known(m[1], true));
  for (const m of text.matchAll(/\b([a-z]+(?:[\s-]nut)?)\s+allergy\b/gi)) found.push(...known(m[1], true));
  for (const m of text.matchAll(/\b(?:no|without|avoid|bina)\s+((?:any\s+)?[a-z-]+(?:\s+nuts?)?(?:\s*(?:,|and|or|&)\s*[a-z-]+)*)/gi)) found.push(...known(m[1], false));
  for (const m of text.matchAll(/\b((?:tree[\s-]?)?[a-z]+)[\s-]free\b/gi)) found.push(...known(m[1], false));
  return [...new Set(found)];
}

/** `lasting` is a statement about the person. `now` covers only this request, such as "a vegetarian dinner". */
export function dietIn(text: string): { lasting?: Diet; now?: Diet } {
  const t = text.toLowerCase().replace(/non[\s-]?veg(etarian)?/g, "");
  const jain = /\bjain\b/.test(t), veg = /\b(pure veg|vegetarian|veg only|only veg|shakahari)\b/.test(t);
  const said = /\b(i'?m|i am|main|we are|we're)\b[^.!?]{0,20}\b(jain|vegetarian|veg|shakahari)\b/.exec(t)?.[2];
  const lasting = said ? (said === "jain" ? "jain" : "veg") : undefined;
  const now = jain ? "jain" : veg ? "veg" : undefined;
  return { lasting, now: lasting && now ? stricterDiet(lasting, now) : (now ?? lasting) };
}

/** "under 300", "300 ke andar", "max ₹300". Times such as "under 30 minutes" are not prices. */
export function limitIn(text: string): number | undefined {
  const m = /\b(?:under|below|within|less than|up ?to|max(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|hour|hr))/i.exec(text)
    ?? /(\d{2,6})\s*(?:₹|rs\.?|rupees|rupaye)?\s*(?:ke|se)\s*(?:andar|kam|neeche)/i.exec(text);
  return m ? Number(m[1]) : undefined;
}
