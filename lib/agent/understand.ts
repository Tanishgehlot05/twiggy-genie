import { ingredient } from "../dislikes";
import { KNOWN_ALLERGENS, normaliseAllergens, stricterDiet, type Diet } from "../policy";

/** Small, predictable readers for the few phrases where a model's guess is not good enough. */

/** Devanagari words these readers care about, in the spelling the rules below use. */
const HINDI: [RegExp, string][] = Object.entries({
  "मूंगफली|मूँगफली": "peanut", "दूध|दही|डेयरी": "milk", "पनीर": "paneer", "अंडे|अंडा|अण्डा": "egg", "गेहूं|गेहूँ": "wheat", "सोया": "soy", "मछली": "fish", "झींगा|झींगे": "prawn",
  "काजू": "cashew", "बादाम": "almond", "मेवे|मेवा": "nuts", "एलर्जी": "allergy", "बिना": "bina", "शाकाहारी": "shakahari", "जैन": "jain", "मैं": "main", "मुझे": "mujhe",
  "अंदर": "andar", "कम": "kam", "रुपये|रुपए|रुपया": "rupaye", "हाँ|हां": "haan", "जी": "ji", "ठीक": "theek", "है|हैं": "hai", "कर": "kar", "दीजिए|दीजिये": "dijiye", "दो": "do",
  "करो": "karo", "ऑर्डर|आर्डर": "order", "नहीं|नही": "nahi", "मत": "mat", "लेकिन|पर": "lekin", "से": "se", "के": "ke", "और": "aur", "या": "or", "मंगवा": "mangwa",
  "प्याज़|प्याज": "pyaz", "लहसुन": "lehsun", "आलू": "aloo", "चावल": "chawal", "मशरूम": "mushroom", "टमाटर": "tamatar", "बैंगन": "baingan", "धनिया": "dhania", "नारियल": "nariyal", "अदरक": "adrak", "चिकन": "chicken", "मटन": "mutton", "चीज़|चीज": "cheese",
  "सोमवार": "monday", "मंगलवार|मंगल": "tuesday", "बुधवार": "wednesday", "गुरुवार|बृहस्पतिवार": "thursday", "शुक्रवार": "friday", "शनिवार": "saturday", "रविवार|इतवार": "sunday", "नॉनवेज|नॉन-वेज|मांस|माँस": "nonveg", "को": "ko", "हर": "har",
  "चाहिए|चाहिये": "chahiye", "कभी": "kabhi", "हमेशा": "hamesha", "पसंद": "pasand", "खाता|खाती|खाते|खाना": "khata", "डालना|डालो": "dalna", "देना": "dena", "भी": "bhi", "चलेगा|चलेगी": "chalega", "अब": "ab", "आज": "aaj", "दोस्त": "dost", "की": "ki", "इंग्लिश|इंग्लिस|अंग्रेज़ी|अंग्रेजी|अँग्रेज़ी": "english", "हिंदी|हिन्दी": "hindi", "में": "mein", "बात": "baat", "बोलो|बोलिए|बोलना": "bolo", "जवाब": "jawab", "बताओ|बताइए": "batao", "सजेस्ट|सजेशन|सुझाओ|सुझाव|सुझाइए|सुझाइये|सुझाएँ|सुझाएं|सुझाएँगे|सुझाएंगे|सुझा": "suggest", "दिखाओ|दिखाइए|दिखा": "dikhao", "क्या": "kya", "खाऊँ|खाऊं": "khau", "मिलेगा": "milega", "कार्ट": "cart", "जगह": "jagah", "बदले": "badle", "बदल": "badal", "हटाकर": "hata kar", "कुछ": "kuch", "कोई": "koi", "डोसा": "dosa", "बिरयानी": "biryani", "इडली": "idli", "बेटे|बेटा|बेटी": "beta",
}).map(([k, v]) => [new RegExp(`(?<![\\p{L}\\p{M}])(?:${k.normalize("NFC")})(?![\\p{L}\\p{M}])`, "gu"), v]);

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

const OTHER_PERSON = /\b(friend|son|daughter|wife|husband|guest|kid|child|children|colleague|mom|mother|dad|father|brother|sister|dost|beta|beti|patni|pati|they|he|she)\b/;
const JUST_NOW = /\b(today|tonight|right now|this time|for now|aaj|abhi|is baar|vrat|fasting)\b/;
const ALWAYS = /\b(never|always|ever again|kabhi|hamesha|permanently)\b/;

const DAY_WORDS: [RegExp, string][] = [
  [/\b(mondays?|somvaa?r)\b/, "mon"], [/\b(tuesdays?|mangalvaa?r|mangalwaa?r|mangal)\b/, "tue"], [/\b(wednesdays?|budhvaa?r|budhwaa?r)\b/, "wed"], [/\b(thursdays?|guruvaa?r|guruwaa?r)\b/, "thu"],
  [/\b(fridays?|shukravaa?r|shukrawaa?r)\b/, "fri"], [/\b(saturdays?|shanivaa?r|shaniwaa?r)\b/, "sat"], [/\b(sundays?|ravivaa?r|raviwaa?r|itwaa?r)\b/, "sun"],
];
/** "I don't eat non-veg on Tuesdays" is a habit, kept on the profile. "Order veg on Tuesday" is not. */
export function vegDaysIn(text: string): string[] {
  const t = plain(text);
  if (t.includes("?") || OTHER_PERSON.test(t) || JUST_NOW.test(t)) return [];
  const habit = /\b(eat|khata|khati|khate|never|always|every|har|ko|(?:mon|tues|wednes|thurs|fri|satur|sun)days)\b/.test(t);
  const noMeat = /\b(non[\s-]?veg|meat|chicken|mutton)\b/.test(t) && /\b(no|not|don't|dont|never|avoid|nahi|mat)\b/.test(t);
  const onlyVeg = /\b(only veg|veg only|only vegetarian|vegetarian|shakahari|pure veg)\b/.test(t.replace(/non[\s-]?veg(etarian)?/g, "")) && !/\b(not|nahi|order|get|find|give|mangwa\w*)\b/.test(t);
  return habit && (noMeat || onlyVeg) ? DAY_WORDS.filter(([p]) => p.test(t)).map(([, d]) => d) : [];
}

export type Taste = { avoid: string[]; allow: string[]; always: boolean };

/**
 * "No onions" and "pyaz nahi chahiye" hide an ingredient for this chat. "Never" and "kabhi nahi" make it lasting.
 * Only known ingredients count, so "no problem" or "no biryani in Pune?" changes nothing.
 */
export function tasteIn(text: string): Taste {
  if (vegDaysIn(text).length) return { avoid: [], allow: [], always: false }; // "no chicken on Tuesdays" is not a dislike
  const t = plain(text);
  const pick = (s: string) => s.split(/[^a-z]+/).flatMap((w) => ingredient(w) ?? []);
  const allow = [...t.matchAll(/\b([a-z]+)\s+(?:is |are )?(?:now )?(?:(?:ab |bhi )*(?:chalega|chalegi|chal jayega)|fine|okay|ok)\b/g)].flatMap((m) => pick(m[1]));
  const some = "((?:(?:any|more|the|like|want|eat|add|use|give|me|put|have|some|or|and|aur|ya)\\s+|[a-z]+\\s*(?:,|&)\\s*|[a-z]+\\s+(?:or|and|aur|ya)\\s+)*[a-z]+)";
  const avoid = [
    new RegExp(`\\b(?:no|without|avoid|skip|hate|bina|never|don't|do not|leave out)\\s+${some}`, "g"),
    /\b((?:[a-z]+\s*(?:,|&|\baur\b|\bya\b|\bor\b|\band\b)\s*)*[a-z]+)\s+(?:mujhe |bilkul |kabhi |bhi )*(?:nahi|mat|na)\b(?=\s*(?:$|[,.!।]|aur\b|chahiye|pasand|khat|khan|dal|daal|den|do\b|lena))/g,
    /\b([a-z]+)[\s-]free\b/g,
  ].flatMap((p) => [...t.matchAll(p)].flatMap((m) => pick(m[1])));
  // "Kabhi pyaz mat dena": the word order differs, so with a clear "never" any ingredient beside a "no" counts.
  if (/\bkabhi\b/.test(t) && /\b(nahi|mat|na)\b/.test(t)) avoid.push(...pick(t));
  const wanted = new Set(allow);
  return { avoid: [...new Set(avoid)].filter((a) => !wanted.has(a)), allow: [...wanted], always: ALWAYS.test(t) && !JUST_NOW.test(t) && !OTHER_PERSON.test(t) };
}

/** Lasting facts the user states about themself. These go to the profile, and only ever make it stricter. */
export function lastingFacts(text: string): { allergens: string[]; diet?: Diet; vegDays: string[] } {
  const t = plain(text);
  if (OTHER_PERSON.test(t) || JUST_NOW.test(t) || t.includes("?")) return { allergens: [], vegDays: [] };
  const aboutMe = /\b(i|i'm|i've|my|me|mujhe|mujhko|main|mera|meri)\b/.test(t) && /\b(allerg\w*|intoleran\w*|vegan)\b/.test(t);
  const taste = tasteIn(text);
  // "Never give me egg": a known allergen that is never wanted gets the stronger protection.
  const never = taste.always ? taste.avoid.filter((a) => (KNOWN_ALLERGENS as readonly string[]).includes(a)) : [];
  return { allergens: [...new Set([...(aboutMe ? allergensIn(text) : []), ...never])], diet: dietIn(text).lasting, vegDays: vegDaysIn(text) };
}

/** `lasting` is a statement about the person. `now` covers only this request, such as "a vegetarian dinner". */
export function dietIn(text: string): { lasting?: Diet; now?: Diet } {
  if (vegDaysIn(text).length) return {}; // "vegetarian on Tuesdays" must not make every day vegetarian
  const t = plain(text).replace(/non[\s-]?veg(etarian)?/g, "").replace(/\bnot (an? )?(vegetarian|vegan|veg|jain)\b/g, "");
  const jain = /\bjain\b/.test(t), veg = /\b(pure veg|vegetarian|vegan|veg only|only veg|shakahari)\b/.test(t);
  const said = /\b(i'?m|i am|main|we are|we're)\b[^.!?]{0,20}\b(jain|vegetarian|vegan|veg|shakahari)\b/.exec(t)?.[2];
  const lasting = said ? (said === "jain" ? "jain" : "veg") : undefined;
  const now = jain ? "jain" : veg ? "veg" : undefined;
  return { lasting, now: lasting && now ? stricterDiet(lasting, now) : (now ?? lasting) };
}

/** "Suggest some Jain food" wants a few real dishes to choose from, not a filled cart and not a question back. */
export function wantsIdeas(text: string): boolean {
  const t = plain(text);
  return /\b(suggest|suggestions?|recommendations?|recommend (?:me|some|a|any)|sujhao|sujhav|dikhao|kya (?:khau|khaun|khaye|milega))\b/.test(t) && !/\b(cart|order)\b/.test(t);
}

/** "Kuch teekha mangwa do 300 ke andar" has enough to search on: a price limit, or a taste together with a request. */
export function wantsFood(text: string): boolean {
  const t = plain(text);
  if (/\?|\b(not|no|don't|less|nahi|mat|kam teekha)\b/.test(t)) return false;
  const taste = /\b(spicy|teekha|tikha|teekhi|meetha|mitha|sweet|dessert)\b|तीखा|तीखी|मसालेदार|मीठा/.test(t);
  return limitIn(text) !== undefined || (taste && /\b(order|get|find|give|want|bring|manga\w*|mangwa\w*|chahiye|de do|dedo|khana hai|khata hai)\b/.test(t));
}

/** Hindi written in English letters. The words here are not English words, so "main course" and "do it" stay English. */
export const isRomanHindi = (text: string): boolean =>
  /\b(hai|hain|hoon|hun|nahi|nahin|mujhe|mujhko|mera|meri|mere|kuch|koi|mangwa\w*|mangao|mangana|chahiye|karo|kardo|andar|teekha|teekhi|tikha|meetha|khana|khata|khati|khate|kya|kaise|kitna|kitne|aur|bhi|aaj|abhi|bina|ke|ka|ki|ko|wala|wali|accha|acha|theek|haan|dikhao|batao|sakte|sakti|rupaye|jaldi|bhejo|dedo|hatao|badlo)\b/i.test(text);

/** "Talk to me in English", "हिंदी में बात करो". Genie keeps to it until the user asks for something else. */
export function languageAsked(text: string): "hi" | "en" | undefined {
  const t = plain(text).replace(/[.!?।]+\s*$/, "").trim();
  if (/\b(?:no|not|don't|stop)\b[^.!?]{0,25}\bhindi\b|\bhindi\b[^.!?]{0,15}\b(?:nahi|mat)\b/.test(t)) return "en";
  if (/\b(?:no|not|don't|stop)\b[^.!?]{0,25}\benglish\b|\benglish\b[^.!?]{0,15}\b(?:nahi|mat)\b/.test(t)) return "hi";
  const m = /\b(?:talk|speak|reply|answer|respond|chat|switch|say|write)\b[^.!?]{0,30}\b(english|hindi)\b/.exec(t)
    ?? /\b(english|hindi)\s+(?:mein|me|main|mai)\b[^.!?]{0,25}\b(?:baat|bolo|bol|jawab|batao|likho|reply|answer)\b/.exec(t)
    ?? /^(?:in\s+)?(english|hindi)(?:\s+(?:please|only|mein|me))*$/.exec(t);
  return m ? (m[1] === "hindi" ? "hi" : "en") : undefined;
}

const OPEN_ENDED = /\b(something|anything|else|another|other|different|less|more|milder|lighter|cheaper|kuch|koi|dusra|doosra)\b/;
/** Words that describe many dishes, so leaving them out would hide too much. */
const GENERIC = new Set("butter masala large regular special fried curry light spicy veg dish".split(" "));

/**
 * "Swap the paneer for something less spicy" means the new dish must not be paneer, so code leaves it out of this turn's searches.
 * A named replacement ("swap the paneer for paneer tikka", "change the dosa to 2") leaves nothing out.
 */
export function swappedOut(text: string, cartNames: string[]): string | undefined {
  const t = plain(text).replace(/[.!?।]+\s*$/, "");
  const m = /\b(?:swap|replace|change|exchange|switch)\s+(.+?)\s+(?:for|with|to|by)\s+(.+)$/.exec(t) ?? /^(.+?)\s+(?:ki jagah|ke badle|ke bajay|hata ?ke|hata ?kar)\s+(.+)$/.exec(t);
  const back = m ? null : /^(.*)\binstead of\s+(.+)$/.exec(t);
  const [out, wanted] = m ? [m[1], m[2]] : back ? [back[2], back[1]] : ["", ""];
  if (!OPEN_ENDED.test(wanted)) return undefined;
  const inCart = new Set(cartNames.flatMap((n) => n.toLowerCase().split(/[^a-z]+/)));
  const word = out.split(/[^a-z]+/).map((w) => ingredient(w) ?? w).find((w) => w.length > 2 && !GENERIC.has(w) && inCart.has(w));
  return word && !wanted.split(/[^a-z]+/).some((w) => (ingredient(w) ?? w) === word) ? word : undefined;
}

/** "under 300", "300 ke andar", "max ₹1,000". Times and distances are not prices. */
export function limitIn(text: string): number | undefined {
  const t = plain(text).replace(/(\d),(?=\d{3}\b)/g, "$1");
  const m = /\b(?:under|below|within|less than|up ?to|max(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|hour|hr|km|kilo))/.exec(t)
    ?? /(\d{2,6})\s*(?:₹|rs\.?|rupees|rupaye)?\s*(?:ke|se)\s*(?:andar|kam|neeche)/.exec(t);
  return m ? Number(m[1]) : undefined;
}
