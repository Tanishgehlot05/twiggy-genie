import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt } from "drizzle-orm";
import { getDb, profiles, tokens, users } from "../db";
import { normaliseDislikes } from "../dislikes";
import { RuleError } from "../errors";
import { CITIES, parseCity } from "../geo";
import { DAYS, normaliseAllergens, parseDiet, type Diet } from "../policy";

const scryptAsync = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** What one connected assistant may do. Absent for the user's own browser and for Genie, which orders only on the user's yes. */
export type Access = { id: string; name: string; canOrder: boolean; maxPerOrder: number | null; maxPerDay: number | null };
export type User = { access?: Access; id: string; email: string | null; name: string; address: string; city: string; lat: number; lng: number; diet: Diet; allergens: string[]; dislikes: string[]; vegDays: string[]; budget: number };
export type ProfileInput = { name?: string; address?: string; city?: string; lat?: number; lng?: number; diet?: string; allergens?: string[]; dislikes?: string[]; vegDays?: string[]; budget?: number };

const bad = (message: string) => new RuleError("INVALID_PROFILE", message, {}, 400);

function cleanProfile(input: ProfileInput) {
  const diet = parseDiet(input.diet ?? "nonveg");
  if (!diet) throw bad("diet must be one of: veg, jain, eggetarian, nonveg");
  const city = parseCity(input.city ?? "Bengaluru");
  if (!city) throw bad(`city must be one of: ${Object.keys(CITIES).join(", ")}`);
  const budget = Math.round(input.budget ?? 500);
  if (!(budget > 0 && budget <= 100_000)) throw bad("budget must be between 1 and 100000 rupees");
  const chosen = (input.vegDays ?? []).map((d) => d.trim().slice(0, 3).toLowerCase()).filter(Boolean);
  if (chosen.some((d) => !(DAYS as readonly string[]).includes(d))) throw bad("vegDays must be days of the week, such as tue");
  // Coordinates far from the city would break every delivery estimate, so fall back to its centre.
  const centre = CITIES[city];
  const near = input.lat != null && input.lng != null && Math.abs(input.lat - centre.lat) < 0.4 && Math.abs(input.lng - centre.lng) < 0.4;
  return {
    name: input.name?.trim() || "Guest", city, diet, budget,
    address: input.address?.trim() || `City centre, ${city}`,
    lat: near ? input.lat! : centre.lat, lng: near ? input.lng! : centre.lng,
    allergens: normaliseAllergens(input.allergens ?? []),
    dislikes: normaliseDislikes(input.dislikes ?? []),
    vegDays: DAYS.filter((d) => chosen.includes(d)),
  };
}

async function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  return `${salt}:${(await scryptAsync(password, salt, 64)).toString("hex")}`;
}

export async function signUp(email: string, password: string, profile: ProfileInput): Promise<string> {
  const db = await getDb();
  const values = cleanProfile(profile);
  const id = randomUUID();
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const made = await tx.insert(users).values({ id, email: email.toLowerCase(), passwordHash }).onConflictDoNothing().returning({ id: users.id });
    if (!made.length) throw new RuleError("EMAIL_TAKEN", "An account with this email already exists. Log in instead.", {}, 409);
    await tx.insert(profiles).values({ userId: id, ...values });
  });
  return id;
}

const DUMMY_HASH = hashPassword("no such user");
export async function logIn(email: string, password: string): Promise<string> {
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
  // Always do the slow hash, so response time does not reveal which emails exist.
  const stored = user?.passwordHash ?? (await DUMMY_HASH);
  const given = await hashPassword(password, stored.split(":")[0]);
  if (!timingSafeEqual(Buffer.from(given), Buffer.from(stored)) || !user?.passwordHash) {
    throw new RuleError("BAD_LOGIN", "Email or password is wrong.", {}, 401);
  }
  return user.id;
}

export async function createEvalUser(profile: ProfileInput): Promise<string> {
  const db = await getDb();
  const values = cleanProfile(profile);
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(users).values({ id });
    await tx.insert(profiles).values({ userId: id, ...values });
  });
  return id;
}

const LIFETIME_MS = { session: 14 * 864e5, mcp: 45 * 864e5, agent: 10 * 60e3 };
export async function issueToken(userId: string, kind: keyof typeof LIFETIME_MS, access: Partial<Omit<Access, "id">> = {}): Promise<string> {
  const db = await getDb();
  const token = `twg_${kind}_${randomBytes(24).toString("base64url")}`;
  await db.insert(tokens).values({ hash: sha256(token), userId, kind, expiresAt: new Date(Date.now() + LIFETIME_MS[kind]), ...access });
  return token;
}

export async function revokeToken(token: string) {
  await (await getDb()).delete(tokens).where(eq(tokens.hash, sha256(token)));
}

/** Browser sessions and MCP tokens are separate: neither works in place of the other. */
export async function userFromToken(token: string | undefined, use: "browser" | "mcp"): Promise<User | null> {
  if (!token) return null;
  const db = await getDb();
  const [row] = await db.select({ token: tokens, email: users.email, profile: profiles }).from(tokens)
    .innerJoin(users, eq(users.id, tokens.userId)).innerJoin(profiles, eq(profiles.userId, tokens.userId))
    .where(and(eq(tokens.hash, sha256(token)), gt(tokens.expiresAt, new Date())));
  if (!row || (row.token.kind === "session") !== (use === "browser")) return null;
  const { userId, ...profile } = row.profile;
  const { hash, name, canOrder, maxPerOrder, maxPerDay } = row.token;
  return { id: userId, email: row.email, ...profile, diet: profile.diet as Diet, ...(row.token.kind === "mcp" && { access: { id: hash, name, canOrder, maxPerOrder, maxPerDay } }) };
}

export async function updateProfile(user: User, input: ProfileInput) {
  const moved = input.city !== undefined && parseCity(input.city) !== user.city;
  const { id, email, access: _, ...current } = user;
  // A new city makes the old coordinates meaningless.
  const base = moved ? { ...current, lat: undefined, lng: undefined, address: undefined } : current;
  const values = cleanProfile({ ...base, ...input });
  await (await getDb()).update(profiles).set(values).where(eq(profiles.userId, id));
  return { id, email, ...values };
}
