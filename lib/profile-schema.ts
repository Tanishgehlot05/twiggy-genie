import { z } from "zod";

/** Clients send null or "" for "not set", and numbers as text. The meaning is clear, so accept it. */
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === null || v === "" ? undefined : v), schema.optional());
const list = z.preprocess((v) => (typeof v === "string" ? v.split(/[,;]/) : v), z.array(z.string().max(40)).max(20));

export const profileSchema = z.object({
  name: optional(z.string().max(80)), address: optional(z.string().max(200)), city: optional(z.string()),
  lat: optional(z.coerce.number()), lng: optional(z.coerce.number()), diet: optional(z.string()),
  allergens: optional(list), dislikes: optional(list), vegDays: optional(list), budget: optional(z.coerce.number()),
});
