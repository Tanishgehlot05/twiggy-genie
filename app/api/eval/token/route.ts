import { body, open } from "@/lib/http";
import { profileSchema } from "@/lib/profile-schema";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { createEvalUser, issueToken } from "@/lib/services/users";

/** Required contract: a fresh user with this profile, and a token that works as the MCP bearer token. */
export const POST = open(async (req) => {
  await rateLimit("eval-token", clientIp(req), 120, 60); // generous: automated tests make many users
  return { token: await issueToken(await createEvalUser(await body(req, profileSchema)), "mcp") };
});
