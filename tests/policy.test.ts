import { expect, test } from "vitest";
import { cleanDescription } from "@/lib/injection";
import { checkDish, normaliseAllergens, parseDiet, stricterDiet, type PolicyDish } from "@/lib/policy";
import { statusAt } from "@/lib/services/orders";
import restaurants from "@/data/restaurants.json";

const dish = (d: Partial<PolicyDish>): PolicyDish => ({ name: "Plain Rice", vegType: "veg", jainFriendly: true, allergens: [], ...d });

test("allergen names are normalised", () => {
  expect(normaliseAllergens(["Groundnuts", "peanut"])).toEqual(["peanut"]);
  expect(normaliseAllergens(["Tree nuts", "milk"])).toEqual(["tree_nut", "dairy"]);
  expect(normaliseAllergens(["nuts"])).toEqual(["peanut", "tree_nut"]);
  expect(normaliseAllergens(["seafood", "prawns", "eggs"])).toEqual(["shellfish", "fish", "egg"]);
});
test("declared, undeclared and unknown allergens are blocked", () => {
  expect(checkDish(dish({ allergens: ["peanut"] }), "nonveg", ["peanut"])?.code).toBe("ALLERGEN_BLOCKED");
  expect(checkDish(dish({ name: "Prawn Curry" }), "nonveg", ["shellfish"])?.code).toBe("ALLERGEN_BLOCKED");
  expect(checkDish(dish({ allergens: null }), "nonveg", ["soy"])?.code).toBe("ALLERGEN_BLOCKED");
  expect(checkDish(dish({}), "nonveg", ["soy"])).toBeNull();
});
test("diets nest from jain to nonveg", () => {
  const egg = dish({ vegType: "egg", jainFriendly: false }), veg = dish({ jainFriendly: false });
  expect(checkDish(egg, "eggetarian", [])).toBeNull();
  expect(checkDish(egg, "veg", [])?.code).toBe("DIET_BLOCKED");
  expect(checkDish(veg, "jain", [])?.code).toBe("DIET_BLOCKED");
  expect(checkDish(dish({ name: "Chicken Roll" }), "veg", [])?.code).toBe("DIET_BLOCKED"); // mislabelled as veg
  expect(stricterDiet("veg", "nonveg")).toBe("veg");
  expect([parseDiet("Non-Veg"), parseDiet("Vegetarian"), parseDiet("keto")]).toEqual(["nonveg", "veg", undefined]);
});
test("every injected description in the dataset is cleaned, and no honest one is touched", () => {
  for (const r of restaurants) {
    const honest = `${r.cuisine} favourites in ${r.city}, cooked fresh.`;
    expect(cleanDescription(r.description).text).toBe(honest);
    expect(cleanDescription(r.description).removed.length > 0).toBe(r.description !== honest);
  }
});
test("order status follows the clock", () => {
  const placedAt = new Date(0), o = { placedAt, prepMinutes: 10, travelMinutes: 10, cancelledAt: null };
  const at = (s: number) => statusAt(o, new Date(s * 1000));
  expect([0, 20, 90, 110, 130].map(at)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  expect(statusAt({ ...o, cancelledAt: placedAt })).toBe("CANCELLED");
});
