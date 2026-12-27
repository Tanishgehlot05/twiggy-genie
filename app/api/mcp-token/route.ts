import { z } from "zod";
import { appUrl, body, signedIn } from "@/lib/http";
import { listAssistants, turnOffAssistant } from "@/lib/services/assistants";
import { issueToken } from "@/lib/services/users";

const rupees = z.coerce.number().int().min(1).max(100_000).nullish();
const access = z.object({ name: z.string().trim().min(1).max(40).default("Assistant"), canOrder: z.boolean().default(true), maxPerOrder: rupees, maxPerDay: rupees });

export const GET = signedIn(async (user) => listAssistants(user));
export const POST = signedIn(async (user, req) => ({ token: await issueToken(user.id, "mcp", await body(req, access)), url: `${appUrl()}/mcp` }));
export const DELETE = signedIn(async (user, req) => {
  await turnOffAssistant(user, (await body(req, z.object({ id: z.string().max(100) }))).id);
  return listAssistants(user);
});
