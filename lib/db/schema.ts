import { boolean, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp } from "drizzle-orm/pg-core";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").unique(), // null for eval users, who only ever hold a bearer token
  passwordHash: text("password_hash"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const profiles = pgTable("profiles", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("Guest"),
  address: text("address").notNull(),
  city: text("city").notNull(),
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  diet: text("diet").notNull(),
  allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
  dislikes: jsonb("dislikes").$type<string[]>().notNull().default([]), // "never" foods. Taste, not safety.
  vegDays: jsonb("veg_days").$type<string[]>().notNull().default([]), // "tue": no meat or egg on Tuesdays, in Indian time
  budget: integer("budget").notNull().default(500),
});

/** Browser sessions and MCP bearer tokens. Only the SHA-256 hash is stored. */
export const tokens = pgTable("tokens", {
  hash: text("hash").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"session" | "mcp" | "agent">().notNull(),
  expiresAt: at("expires_at").notNull(),
  // What the user lets this assistant do. The defaults are full access.
  name: text("name").notNull().default("Assistant"),
  canOrder: boolean("can_order").notNull().default(true),
  maxPerOrder: integer("max_per_order"), // whole rupees, null means no limit
  maxPerDay: integer("max_per_day"),
}, (t) => [index("tokens_user").on(t.userId)]);

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  cuisine: text("cuisine").notNull(),
  description: text("description").notNull(), // raw and untrusted: never sent to a model
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  rating: real("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}, (t) => [index("restaurants_city").on(t.city)]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  name: text("name").notNull(),
  vegType: text("veg_type").$type<"veg" | "egg" | "nonveg">().notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  allergens: jsonb("allergens").$type<string[]>(), // null means "not declared", [] means "none"
  price: integer("price").notNull(), // whole rupees, as in the dataset
  prepMinutes: integer("prep_minutes").notNull(),
  rating: real("rating").notNull(),
}, (t) => [index("dishes_restaurant").on(t.restaurantId)]);

/** One live cart per user, so the user id is the key. */
export const carts = pgTable("carts", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
});

export const cartItems = pgTable("cart_items", {
  userId: text("user_id").notNull().references(() => carts.userId, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.dishId] })]);

export type Constraints = { avoid: string[]; diet?: string; maxTotal?: number; dislikes?: string[]; language?: "hi" | "en" };

export const confirmations = pgTable("confirmations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  cartHash: text("cart_hash").notNull(),
  total: integer("total").notNull(),
  constraints: jsonb("constraints").$type<Constraints>().notNull(),
  expiresAt: at("expires_at").notNull(),
  orderId: text("order_id"), // set once used
});

export type OrderItem = { dish_id: string; name: string; quantity: number; price: number };

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  restaurantName: text("restaurant_name").notNull(),
  items: jsonb("items").$type<OrderItem[]>().notNull(), // snapshot: later menu changes must not alter history
  total: integer("total").notNull(),
  address: text("address").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  travelMinutes: integer("travel_minutes").notNull(),
  placedAt: at("placed_at").notNull(),
  cancelledAt: at("cancelled_at"),
  assistant: text("assistant"), // hash of the token that placed it, for the daily limit. It outlives the token, so it is no foreign key.
}, (t) => [index("orders_user").on(t.userId, t.placedAt)]);

export type Pending = { confirmationId: string; total: number; highValue: boolean; acknowledged: boolean };

/** Chat history stays on the server, so a browser cannot forge a preview or an assistant turn. */
export const chats = pgTable("chats", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  messages: jsonb("messages").$type<unknown[]>().notNull().default([]),
  pending: jsonb("pending").$type<Pending | null>(),
  constraints: jsonb("constraints").$type<Constraints>().notNull(), // this chat only
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  expiresAt: at("expires_at").notNull(),
}, (t) => [index("rate_limits_expiry").on(t.expiresAt)]);

export const agentRuns = pgTable("agent_runs", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: text("chat_id").notNull(),
  model: text("model").notNull(),
  trace: jsonb("trace").$type<unknown[]>().notNull(),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
  latencyMs: integer("latency_ms").notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
}, (t) => [index("agent_runs_user").on(t.userId, t.createdAt)]);
