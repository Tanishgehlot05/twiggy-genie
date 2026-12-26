import { z } from "zod";
export const profileSchema = z.object({
  name: z.string().max(80).optional(), address: z.string().max(200).optional(), city: z.string().optional(),
  lat: z.number().optional(), lng: z.number().optional(), diet: z.string().optional(),
  allergens: z.array(z.string().max(40)).max(20).optional(), budget: z.number().optional(),
});
