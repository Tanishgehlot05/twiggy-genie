import { z } from "zod";
import { body, signedIn } from "@/lib/http";
import { listOrders, placeOrder } from "@/lib/services/orders";

export const GET = signedIn(async (user) => ({ orders: await listOrders(user) }));
export const POST = signedIn(async (user, req) => {
  const b = await body(req, z.object({ confirmation_id: z.string(), confirm_high_value: z.boolean().default(false) }));
  return placeOrder(user, b.confirmation_id, b.confirm_high_value);
});
