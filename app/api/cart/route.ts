import { z } from "zod";
import { body, signedIn } from "@/lib/http";
import { addToCart, viewCart } from "@/lib/services/cart";

const change = z.object({ dish_id: z.string(), quantity: z.number().int().min(0).max(50), mode: z.enum(["add", "set"]).default("add"), replace_cart: z.boolean().optional() });
export const GET = signedIn(async (user) => viewCart(user));
export const POST = signedIn(async (user, req) => {
  const c = await body(req, change);
  return addToCart(user, { dishId: c.dish_id, quantity: c.quantity, mode: c.mode, replaceCart: c.replace_cart });
});
