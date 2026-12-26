import { z } from "zod";
import { RuleError } from "@/lib/errors";
import { appUrl, body, open } from "@/lib/http";
import { makeKit, SCENARIOS } from "@/lib/lab/scenarios";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { createEvalUser, issueToken } from "@/lib/services/users";

export const maxDuration = 60;

/** Runs one attack against the public MCP address, over HTTP, exactly as a stranger would. */
export const POST = open(async (req) => {
  const { id } = await body(req, z.object({ id: z.string() }));
  const scenario = SCENARIOS.find((s) => s.id === id);
  if (!scenario) throw new RuleError("NOT_FOUND", "Unknown scenario", {}, 404);
  await rateLimit("lab", clientIp(req), 60, 600);
  const started = Date.now();
  const outcome = await scenario.run(makeKit(`${appUrl()}/mcp`, async (p) => issueToken(await createEvalUser(p), "mcp")));
  return { ...outcome, ms: Date.now() - started };
});
