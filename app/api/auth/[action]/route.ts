import { z } from "zod";
import { RuleError } from "@/lib/errors";
import { body, endSession, open, startSession } from "@/lib/http";
import { profileSchema } from "@/lib/profile-schema";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { createEvalUser, logIn, revokeToken, signUp } from "@/lib/services/users";

const credentials = z.object({ email: z.email().max(200), password: z.string().min(8).max(200) });

export const POST = open<{ params: Promise<{ action: string }> }>(async (req, { params }) => {
  switch ((await params).action) {
    case "signup": {
      await rateLimit("signup", clientIp(req), 10, 3600);
      const { email, password, ...profile } = await body(req, credentials.extend(profileSchema.shape));
      await startSession(await signUp(email, password, profile));
      return { ok: true };
    }
    case "login": {
      const { email, password } = await body(req, credentials);
      await rateLimit("login-ip", clientIp(req), 30, 600);
      await rateLimit("login-email", email.toLowerCase(), 10, 600); // slows guessing from many addresses too
      await startSession(await logIn(email, password));
      return { ok: true };
    }
    case "demo": // a private throwaway account, so judges never share a cart
      await rateLimit("demo", clientIp(req), 30, 3600);
      await startSession(await createEvalUser({ name: "Demo guest", city: "Bengaluru", address: "14 Indiranagar", diet: "veg", allergens: ["peanut"], budget: 500 }));
      return { ok: true };
    case "logout": {
      const token = await endSession();
      if (token) await revokeToken(token);
      return { ok: true };
    }
    default: throw new RuleError("NOT_FOUND", "Unknown action", {}, 404);
  }
});
