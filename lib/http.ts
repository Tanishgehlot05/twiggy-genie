import { cookies } from "next/headers";
import { ZodError, type ZodType } from "zod";
import { RuleError } from "./errors";
import { issueToken, userFromToken, type User } from "./services/users";

const COOKIE = "twiggy_session";

export async function currentUser(): Promise<User | null> {
  return userFromToken((await cookies()).get(COOKIE)?.value, "browser");
}
export async function startSession(userId: string) {
  (await cookies()).set(COOKIE, await issueToken(userId, "session"), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 14 * 86400,
  });
}
export async function endSession(): Promise<string | undefined> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  jar.delete(COOKIE);
  return token;
}

/** Turns thrown rules into JSON errors, and refuses writes sent from another website. */
export function open<C>(run: (req: Request, ctx: C) => Promise<Response | object>) {
  return async (req: Request, ctx: C) => {
    try {
      if (req.method !== "GET" && req.headers.get("sec-fetch-site") === "cross-site") throw new RuleError("FORBIDDEN", "Cross-site request refused.", {}, 403);
      const out = await run(req, ctx);
      return out instanceof Response ? out : Response.json(out);
    } catch (e) {
      if (e instanceof RuleError) return Response.json({ error: e.toJSON() }, { status: e.status });
      if (e instanceof ZodError) return Response.json({ error: { code: "INVALID_INPUT", message: e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") } }, { status: 400 });
      console.error(e);
      return Response.json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong. Try again." } }, { status: 500 });
    }
  };
}
export function signedIn<C>(run: (user: User, req: Request, ctx: C) => Promise<Response | object>) {
  return open<C>(async (req, ctx) => {
    const user = await currentUser();
    if (!user) throw new RuleError("NOT_SIGNED_IN", "Log in first.", {}, 401);
    return run(user, req, ctx);
  });
}
/** Stops reading at the limit, whatever the Content-Length header claims. */
export async function readBytes(req: Request, max: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (const reader = req.body?.getReader(); reader;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > max) { await reader.cancel(); throw new RuleError("TOO_LARGE", "The request is too large.", {}, 413); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
export const readLimited = async (req: Request, max = 100_000) => (await readBytes(req, max)).toString("utf8");
export async function body<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const text = await readLimited(req);
  let data: unknown;
  try { data = text.trim() ? JSON.parse(text) : {}; } catch { throw new RuleError("INVALID_JSON", "The body is not valid JSON.", {}, 400); }
  return schema.parse(data);
}

/** Never built from the Host header: Genie sends a user's token to this address. */
export function appUrl(): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : `http://localhost:${process.env.PORT ?? 3000}`;
}
