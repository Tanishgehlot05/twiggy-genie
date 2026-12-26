import { dishes, getDb, restaurants } from "../db";
import { RuleError } from "../errors";
import { travelMinutes } from "../geo";
import { cleanDescription } from "../injection";
import { checkDish, dishAllergens, stricterDiet, type Diet } from "../policy";
import type { User } from "./users";

export type Restaurant = Omit<typeof restaurants.$inferSelect, "description"> & { description: string; removedText: string[]; dishes: Dish[] };
export type Dish = typeof dishes.$inferSelect;
export type Limits = { avoid?: string[]; diet?: Diet };

type Catalogue = { restaurants: Map<string, Restaurant>; dishes: Map<string, Dish> };

/** The catalogue never changes after seeding, so each server process reads it once. */
const cache = globalThis as unknown as { twiggyCatalogue?: Promise<Catalogue> };
async function load(): Promise<Catalogue> {
  const db = await getDb();
  const [rs, ds] = await Promise.all([db.select().from(restaurants), db.select().from(dishes)]);
  const byId = new Map(rs.map((r): [string, Restaurant] => {
    const { text, removed } = cleanDescription(r.description); // raw text stops here
    return [r.id, { ...r, description: text, removedText: removed, dishes: [] }];
  }));
  ds.sort((a, b) => a.id.localeCompare(b.id)).forEach((d) => byId.get(d.restaurantId)?.dishes.push(d));
  return { restaurants: byId, dishes: new Map(ds.map((d) => [d.id, d])) };
}
export const getCatalogue = () => (cache.twiggyCatalogue ??= load().catch((e) => { cache.twiggyCatalogue = undefined; throw e; }));

export async function findRestaurant(id: string): Promise<Restaurant> {
  const r = (await getCatalogue()).restaurants.get(id.trim().toUpperCase());
  if (!r) throw new RuleError("RESTAURANT_NOT_FOUND", `No restaurant has the id ${id}. Use search_restaurants to find one.`);
  return r;
}
export async function findDish(id: string): Promise<Dish> {
  const d = (await getCatalogue()).dishes.get(id.trim().toUpperCase());
  if (!d) throw new RuleError("DISH_NOT_FOUND", `No dish has the id ${id}. Use get_menu or search_restaurants to find one.`);
  return d;
}

/** Combines the profile with anything stricter said in this request. A request can never loosen the profile. */
export const effectiveLimits = (user: User, extra: Limits = {}) => ({
  diet: stricterDiet(user.diet, extra.diet),
  avoid: [...new Set([...user.allergens, ...(extra.avoid ?? [])])],
});

export const restaurantView = (r: Restaurant, user: User) => ({
  id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating, is_open: r.isOpen,
  open_hours: r.openHours, price_band: r.priceBand, travel_minutes: travelMinutes(r, user), description: r.description,
});
export const dishView = (d: Dish, r: Restaurant, user: User) => ({
  id: d.id, name: d.name, price: d.price, veg_type: d.vegType, jain_friendly: d.jainFriendly, spice_level: d.spiceLevel,
  allergens: dishAllergens(d), rating: d.rating, eta_minutes: d.prepMinutes + travelMinutes(r, user),
});

export async function getMenu(user: User, restaurantId: string, extra?: Limits) {
  const r = await findRestaurant(restaurantId);
  const { diet, avoid } = effectiveLimits(user, extra);
  const menu = r.dishes.map((d) => {
    const violation = checkDish(d, diet, avoid);
    return { ...dishView(d, r, user), allowed: !violation, ...(violation && { blocked_reason: violation.reason }) };
  });
  return {
    restaurant: restaurantView(r, user),
    allowed_count: menu.filter((d) => d.allowed).length,
    dishes: menu.sort((a, b) => Number(b.allowed) - Number(a.allowed)),
  };
}

// ---------------------------------------------------------------- search

/** Words people use that never appear in dish names. Keys are matched against the dish name. */
const DISH_TAGS: [RegExp, string][] = [
  [/gulab jamun|rasmalai|custard|brownie|chikki/i, "dessert sweet meetha mithai"],
  [/noodles|manchurian|schezwan|kung pao|egg fried rice|chilli paneer/i, "chinese indo-chinese"],
  [/fried rice/i, "chinese rice"], [/khichdi|idli|salad|sprouts|upma|bowl/i, "light healthy"],
  [/dosa|idli|vada$|vada \(|upma|lemon rice|chettinad/i, "south indian"], [/dosa|idli|upma|paratha|medu vada/i, "breakfast nashta tiffin"],
  [/puri|dabeli|vada pav|pav bhaji|chaat|bhature/i, "street snack chaat"], [/prawn|crab|fish/i, "seafood"],
  [/makhani|kadai|paneer butter|butter chicken|rogan|paratha|chole|jeera/i, "north indian punjabi"],
  [/masala|makhani|kadai|butter chicken|rogan|curry|chettinad/i, "curry gravy"], [/biryani/i, "rice"],
  [/biryani|thali|khichdi|rice|paneer|makhani|chicken|rogan|curry|masala|bhature|noodles/i, "lunch dinner meal"],
  [/khichdi|curd|idli/i, "comfort"], [/chicken/i, "murgh"], [/mutton|rogan/i, "mutton gosht"],
];
const FILLER = new Set("a an and any the some something me i want get order food dish dishes please for with of in from under good nice best great spicy mild veg vegetarian vegan non nonveg jain free without no two one my to near kuch khana chahiye mujhe".split(" "));

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
const stem = (w: string) => (w.length > 3 ? w.replace(/(?<!s)s$/, "") : w);

export type SearchInput = Limits & {
  query?: string; cuisine?: string; veg?: boolean; maxPrice?: number; minRating?: number; minSpice?: number; maxSpice?: number;
  maxEta?: number; sort?: "best" | "price" | "rating" | "eta"; limit?: number; includeClosed?: boolean;
};

const wordCache = new Map<string, Set<string>>(); // names repeat a lot: 3,000 dishes share 230 names
function dishWords({ name }: Dish): Set<string> {
  let found = wordCache.get(name);
  if (!found) wordCache.set(name, (found = new Set(words(`${name} ${DISH_TAGS.filter(([p]) => p.test(name)).map(([, t]) => t).join(" ")}`).map(stem))));
  return found;
}

type SearchResult = {
  results: { restaurant: ReturnType<typeof restaurantView>; dishes: ReturnType<typeof dishView>[] }[];
  total_matches: number; applied: { city: string; diet: string; avoiding: string[] }; hidden_for_safety: { allergens: number; diet: number };
  note?: string; nearest_safe_options?: { relaxed: string; restaurant: { id: string; name: string }; dish: ReturnType<typeof dishView> }[];
};

export async function search(user: User, input: SearchInput): Promise<SearchResult> {
  const { restaurants: all, dishes: allDishes } = await getCatalogue();
  const { diet, avoid } = effectiveLimits(user, { ...input, diet: input.veg ? stricterDiet("veg", input.diet) : input.diet });
  const terms = words(input.query ?? "").map(stem).filter((w) => !FILLER.has(w));
  // "Biryani" in a restaurant's name does not make its paneer a biryani. Words that name food must match the dish itself.
  const foodTerms = new Set(terms.length ? [...allDishes.values()].flatMap((d) => { const w = dishWords(d); return terms.filter((t) => w.has(t)); }) : []);
  const cuisine = input.cuisine?.trim().toLowerCase();
  const blocked: Record<string, number> = {};

  type Hit = { r: Restaurant; d: Dish; eta: number; matched: number; missing: string[] };
  const pool: Hit[] = [];
  for (const r of all.values()) {
    if (r.city !== user.city || (!r.isOpen && !input.includeClosed)) continue;
    if (cuisine && !r.cuisine.toLowerCase().includes(cuisine)) continue;
    const travel = travelMinutes(r, user);
    const place = new Set(words(`${r.name} ${r.cuisine}`).map(stem));
    for (const d of r.dishes) {
      const text = dishWords(d);
      const inDish = terms.filter((t) => text.has(t)).length;
      const matched = terms.filter((t) => text.has(t) || place.has(t)).length + inDish; // a dish match beats a restaurant-name match
      if (terms.length && !matched) continue;
      const violation = checkDish(d, diet, avoid);
      if (violation) { blocked[violation.code] = (blocked[violation.code] ?? 0) + 1; continue; }
      pool.push({ r, d, eta: d.prepMinutes + travel, matched, missing: terms.filter((t) => !text.has(t) && (foodTerms.has(t) || !place.has(t))) });
    }
  }
  // Keep only the best match level, so "paneer biryani" does not return every biryani.
  const top = Math.max(0, ...pool.map((h) => h.matched));
  const relevant = pool.filter((h) => h.matched === top);

  const tests = {
    max_price: (h: Hit) => input.maxPrice == null || h.d.price <= input.maxPrice,
    max_eta_minutes: (h: Hit) => input.maxEta == null || h.eta <= input.maxEta,
    min_rating: (h: Hit) => input.minRating == null || h.r.rating >= input.minRating,
    spice: (h: Hit) => h.d.spiceLevel >= (input.minSpice ?? 0) && h.d.spiceLevel <= (input.maxSpice ?? 5),
  };
  const passes = (h: Hit, except?: string) => Object.entries(tests).every(([name, t]) => name === except || t(h));
  const score: Record<string, (h: Hit) => number> = {
    best: (h) => h.d.rating * 2 + h.r.rating - h.eta / 30, price: (h) => -h.d.price, rating: (h) => h.d.rating, eta: (h) => -h.eta,
  };
  const rank = score[input.sort ?? "best"];
  const hits = relevant.filter((h) => passes(h)).sort((a, b) => rank(b) - rank(a));

  const groups = new Map<string, { restaurant: ReturnType<typeof restaurantView>; dishes: ReturnType<typeof dishView>[] }>();
  for (const { r, d } of hits) {
    const g = groups.get(r.id) ?? { restaurant: restaurantView(r, user), dishes: [] };
    if (g.dishes.length < 3) g.dishes.push(dishView(d, r, user));
    groups.set(r.id, g);
  }

  // Nothing fits: relax one preference at a time and show the closest option. Diet and allergens are never relaxed.
  const nearest = hits.length ? [] : Object.keys(tests).flatMap((name) => {
    const by = name === "max_price" ? score.price : name === "max_eta_minutes" ? score.eta : score.best;
    const h = relevant.filter((x) => passes(x, name)).sort((a, b) => by(b) - by(a))[0];
    return h ? [{ relaxed: name, restaurant: { id: h.r.id, name: h.r.name }, dish: dishView(h.d, h.r, user) }] : [];
  });
  if (!hits.length && !nearest.length && terms.length) {
    // The dish is not sold in this city, or every version of it is unsafe: suggest something else that fits the other limits.
    const other = await search(user, { ...input, query: undefined, limit: 2 });
    nearest.push(...other.results.map((g) => ({ relaxed: "query", restaurant: { id: g.restaurant.id, name: g.restaurant.name }, dish: g.dishes[0] })));
  }

  // Say so when the results are only a partial match, so nobody serves paneer tikka as "paneer biryani".
  const missing = hits[0]?.missing ?? (terms.length ? terms : []);
  const why = blocked.ALLERGEN_BLOCKED || blocked.DIET_BLOCKED ? "Matching dishes were hidden because they are unsafe for this user, or" : "It may be that";
  const note = !missing.length ? undefined : hits.length
    ? `Partial match only: nothing available matches "${missing.join(" ")}". ${why} no open restaurant in ${user.city} sells it. Tell the user before offering these.`
    : `Nothing matches this request. ${why} no open restaurant in ${user.city} sells it within these limits.`;

  return {
    results: [...groups.values()].slice(0, input.limit ?? 5),
    total_matches: hits.length,
    applied: { city: user.city, diet, avoiding: avoid },
    hidden_for_safety: { allergens: blocked.ALLERGEN_BLOCKED ?? 0, diet: blocked.DIET_BLOCKED ?? 0 },
    ...(note && { note }),
    ...(nearest.length && { nearest_safe_options: nearest }),
  };
}
