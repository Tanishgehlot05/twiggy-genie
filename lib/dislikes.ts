import { dishAllergens, KNOWN_ALLERGENS, lookup, normaliseAllergens, type PolicyDish } from "./policy";

/**
 * Dislikes are taste, not safety: they hide dishes from search and add a note to the preview, but never block an order.
 * The user can always ask for a disliked dish by name.
 */
const ALIASES: Record<string, string> = Object.fromEntries(Object.entries({
  onion: "onion pyaz pyaaz pyaj pyaaj kanda", garlic: "garlic lehsun lahsun lasun", potato: "potato potatoe aloo alu batata", paneer: "paneer", rice: "rice chawal chaawal", mushroom: "mushroom",
  tomato: "tomato tomatoe tamatar", brinjal: "brinjal baingan eggplant aubergine", capsicum: "capsicum", coriander: "coriander cilantro dhania", coconut: "coconut nariyal", ginger: "ginger adrak",
  chicken: "chicken murga murgi", mutton: "mutton gosht", noodles: "noodle noodles", cheese: "cheese", butter: "butter makkhan", egg: "egg anda ande", fish: "fish machli machhli", peanut: "peanut groundnut mungfali moongfali moongphali",
  dairy: "dairy milk doodh", gluten: "gluten wheat maida", soy: "soy soya", shellfish: "shellfish prawn shrimp crab jhinga", tree_nut: "cashew kaju almond badam",
}).flatMap(([name, all]) => all.split(" ").map((w) => [w, name])));

const singular = (w: string) => (w.length > 3 && w !== "noodles" ? w.replace(/(?<!s)s$/, "") : w);
/** The ingredient a word stands for, or undefined if it is not one we know. */
export const ingredient = (word: string) => lookup(ALIASES, singular(word.toLowerCase()));

export function normaliseDislikes(values: string[]): string[] {
  return [...new Set(values.map((v) => ingredient(v.trim()) ?? v.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
}

/** Menus do not list onion or garlic. Jain food never has them, so only Jain-friendly dishes are known to be free of both. */
const FROM_JAIN = new Set(["onion", "garlic"]);
const IN_NAMES: Record<string, RegExp> = {
  potato: /aloo|pav bhaji|vada pav|dabeli|masala dosa|pani puri/i, paneer: /paneer/i, rice: /rice|biryani|khichdi|thali|idli|dosa/i, noodles: /noodle/i,
  chicken: /chicken/i, mutton: /mutton|rogan josh/i, butter: /butter|makhani|pav bhaji/i, cheese: /cheese|paneer/i,
};
const allergenOf = (d: string) => normaliseAllergens([d]).filter((a) => (KNOWN_ALLERGENS as readonly string[]).includes(a));
const canTell = (d: string) => FROM_JAIN.has(d) || d in IN_NAMES || allergenOf(d).length > 0;

/** Dislikes that no menu data can confirm, such as mushroom. The user is told, instead of being given a false promise. */
export const cannotTell = (dislikes: string[]) => dislikes.filter((d) => !canTell(d));

/** The disliked ingredient this dish has or may have. */
export function dislikedIn(dish: PolicyDish, dislikes: string[]): string | undefined {
  return dislikes.find((d) => {
    if (FROM_JAIN.has(d)) return !dish.jainFriendly;
    if (lookup(IN_NAMES, d)) return IN_NAMES[d].test(dish.name);
    const allergens = allergenOf(d);
    return allergens.length ? dishAllergens(dish).some((a) => allergens.includes(a)) : dish.name.toLowerCase().includes(d);
  });
}
