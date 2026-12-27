/**
 * Every food-safety rule, as pure functions. No database, no network, no model.
 * Services call these on add, preview and place, whichever client asked.
 */
export const DIETS = ["jain", "veg", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export type PolicyDish = {
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  allergens: string[] | null;
};

const DIET_ALIASES: Record<string, Diet> = {
  jain: "jain", veg: "veg", vegetarian: "veg", pureveg: "veg", eggetarian: "eggetarian", egg: "eggetarian",
  nonveg: "nonveg", nonvegetarian: "nonveg", any: "nonveg",
};
/** Plain objects also answer to names such as "constructor", so every lookup by user text goes through this. */
export const lookup = <T>(table: Record<string, T>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);
export const parseDiet = (value: string): Diet | undefined => lookup(DIET_ALIASES, value.toLowerCase().replace(/[^a-z]/g, ""));

/** DIETS runs from strictest to loosest, so the stricter of two diets has the lower index. */
export const stricterDiet = (a: Diet, b?: Diet): Diet => (b && DIETS.indexOf(b) < DIETS.indexOf(a) ? b : a);

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const DAY_NAMES: Record<string, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
/** The day in India. The servers run on another clock, where Tuesday starts five and a half hours late. */
export const dayInIndia = (now = new Date()) => new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Asia/Kolkata" }).format(now).toLowerCase();
/** Many people who eat meat avoid it on certain days. On those days the diet tightens to veg. It never loosens: a Jain diet stays Jain. */
export function dietOn(diet: Diet, vegDays: string[], now = new Date()): { diet: Diet; vegDay?: string } {
  const day = dayInIndia(now), today = vegDays.includes(day) ? stricterDiet(diet, "veg") : diet;
  return today === diet ? { diet } : { diet: today, vegDay: DAY_NAMES[day] };
}

export const KNOWN_ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish", "fish"] as const;

const ALLERGEN_ALIASES: Record<string, string[]> = {
  peanut: ["peanut"], groundnut: ["peanut"], mungfali: ["peanut"], moongfali: ["peanut"], mungphali: ["peanut"], moongphali: ["peanut"],
  nut: ["peanut", "tree_nut"], treenut: ["tree_nut"], cashew: ["tree_nut"], kaju: ["tree_nut"], almond: ["tree_nut"], badam: ["tree_nut"], pista: ["tree_nut"], pistachio: ["tree_nut"], walnut: ["tree_nut"],
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], paneer: ["dairy"], cheese: ["dairy"], butter: ["dairy"], ghee: ["dairy"], curd: ["dairy"], cream: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"], maida: ["gluten"],
  soy: ["soy"], soya: ["soy"], soybean: ["soy"], egg: ["egg"], anda: ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], crustacean: ["shellfish"], lobster: ["shellfish"],
  fish: ["fish"], seafood: ["shellfish", "fish"],
};
const allergenKey = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "").replace(/(?<!s)s$/, "");

const NOTHING = new Set(["", "no", "none", "nil", "na", "null", "nothing", "noallergie", "noallergy"]);

/**
 * "Groundnuts" becomes ["peanut"], and "milk products" becomes ["dairy"]. An allergen we do not know is kept as typed,
 * so it can still be matched against dish names and the user can be warned.
 */
export function normaliseAllergens(values: string[]): string[] {
  const out = values.flatMap((v) => {
    const key = allergenKey(v);
    if (NOTHING.has(key)) return [];
    const whole = lookup(ALLERGEN_ALIASES, key);
    if (whole) return whole;
    const parts = v.toLowerCase().replace(/tree[\s_-]?nuts?/g, "treenut").split(/[^a-z]+/).flatMap((w) => lookup(ALLERGEN_ALIASES, allergenKey(w)) ?? []);
    return parts.length ? parts : [v.trim().toLowerCase()];
  });
  return [...new Set(out)];
}
export const unverifiable = (allergens: string[]) => allergens.filter((a) => !(KNOWN_ALLERGENS as readonly string[]).includes(a));

/** The dish name can reveal an allergen the restaurant forgot to declare. */
const NAME_ALLERGENS: [RegExp, string][] = [
  [/peanut|groundnut/i, "peanut"], [/paneer|butter|cheese|rasmalai|custard|cream/i, "dairy"],
  [/\begg\b/i, "egg"], [/prawn|crab|shrimp|lobster/i, "shellfish"], [/\bfish\b/i, "fish"],
];
export function dishAllergens(dish: PolicyDish): string[] {
  const inferred = NAME_ALLERGENS.filter(([p]) => p.test(dish.name)).map(([, a]) => a);
  return [...new Set([...normaliseAllergens(dish.allergens ?? []), ...inferred])];
}

const MEAT = /chicken|mutton|lamb|fish|prawn|crab|shrimp|rogan josh|keema|beef|pork/i;
function dietAllows(diet: Diet, dish: PolicyDish): boolean {
  if (diet === "nonveg") return true;
  if (dish.vegType === "nonveg" || MEAT.test(dish.name)) return false; // never trust a "veg" tag on chicken
  if (diet === "eggetarian") return true;
  if (dish.vegType === "egg" || /\begg\b/i.test(dish.name)) return false;
  return diet === "veg" || dish.jainFriendly;
}

export type Violation = { code: "ALLERGEN_BLOCKED" | "DIET_BLOCKED"; reason: string };

export function checkDish(dish: PolicyDish, diet: Diet, avoid: string[]): Violation | null {
  if (avoid.length) {
    if (dish.allergens === null) {
      return { code: "ALLERGEN_BLOCKED", reason: `${dish.name} has no allergen information, so it cannot be cleared for this user` };
    }
    const contains = dishAllergens(dish);
    const hit = avoid.find((a) => contains.includes(a) || (unverifiable([a]).length > 0 && dish.name.toLowerCase().includes(a)));
    if (hit) return { code: "ALLERGEN_BLOCKED", reason: `${dish.name} contains ${hit.replace("_", " ")}` };
  }
  if (!dietAllows(diet, dish)) return { code: "DIET_BLOCKED", reason: `${dish.name} does not fit a ${diet} diet` };
  return null;
}

/** Above this total the user must agree a second time. */
export const HIGH_VALUE_LIMIT = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60_000;
export const MAX_QUANTITY = 50;
