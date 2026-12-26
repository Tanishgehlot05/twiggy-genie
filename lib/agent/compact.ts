/**
 * The model needs far less than the screen does. Smaller results are faster, cheaper and fit free rate limits.
 * Restaurant descriptions are dropped here too, so Genie never sees them at all.
 */
type Any = any;
const dish = (d: Any) => `${d.id} ${d.name} ₹${d.price} spice${d.spice_level} ${d.eta_minutes}min rated${d.rating}${d.allergens?.length ? ` has:${d.allergens.join(",")}` : ""}${d.may_contain_disliked ? ` UNWANTED:${d.may_contain_disliked}` : ""}`;

export function compactResult({ name, ok, result: r }: { name: string; ok: boolean; result: Any }): unknown {
  if (!ok) return { error: { ...r.error, checks: undefined } };
  switch (name) {
    case "search_restaurants": return {
      total_matches: r.total_matches, hidden_for_safety: r.hidden_for_safety, hidden_for_taste: r.hidden_for_taste || undefined, note: r.note,
      results: r.results.map((g: Any) => ({ restaurant: `${g.restaurant.id} ${g.restaurant.name}, ${g.restaurant.cuisine}, rated ${g.restaurant.rating}${g.restaurant.is_open ? "" : ", CLOSED"}`, dishes: g.dishes.map(dish) })),
      nearest_safe_options: r.nearest_safe_options?.map((n: Any) => `${dish(n.dish)} at ${n.restaurant.name} (relaxed: ${n.relaxed})`),
    };
    case "get_menu": return {
      restaurant: `${r.restaurant.id} ${r.restaurant.name}${r.restaurant.is_open ? "" : ", CLOSED"}`,
      safe_dishes: r.dishes.filter((d: Any) => d.allowed).map(dish), blocked: r.dishes.filter((d: Any) => !d.allowed).map((d: Any) => d.blocked_reason),
    };
    case "add_to_cart": case "view_cart": case "preview_order": return {
      restaurant: r.restaurant?.name, items: r.items.map((i: Any) => `${i.quantity} x ${i.dish_id} ${i.name} ₹${i.line_total}${i.spice_level == null ? "" : ` spice${i.spice_level}`}`), total: r.total, eta_minutes: r.eta_minutes,
    };
    default: return { order_id: r.order_id, status: r.status, restaurant: r.restaurant?.name, total: r.total, can_cancel: r.can_cancel, seconds_to_delivery: r.seconds_to_delivery };
  }
}

/** Code adds the diet to every call, so the model does not need that field. */
export function slimSchema(schema: Any): Any {
  const { diet: _diet, include_closed: _closed, avoid_ingredients: _taste, ...properties } = schema.properties ?? {};
  if (properties.avoid_allergens) properties.avoid_allergens = { type: "array", items: { type: "string" }, description: "Allergens the user mentioned" };
  return { type: "object", properties, required: schema.required, additionalProperties: false };
}
