import { z } from "zod";
import { signedIn } from "@/lib/http";
import { search } from "@/lib/services/catalogue";

const num = z.coerce.number().optional();
const query = z.object({
  q: z.string().optional(), cuisine: z.string().optional(), veg: z.stringbool().optional(), max_price: num, min_rating: num, max_eta: num,
  sort: z.enum(["best", "price", "rating", "eta"]).optional(), limit: z.coerce.number().int().min(1).max(20).optional(),
});
export const GET = signedIn(async (user, req) => {
  const q = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  return search(user, { query: q.q, cuisine: q.cuisine, veg: q.veg, maxPrice: q.max_price, minRating: q.min_rating, maxEta: q.max_eta, sort: q.sort, limit: q.limit });
});
