import { z } from "zod";
import { runTurn, type AgentEvent } from "@/lib/agent/run";
import { RuleError } from "@/lib/errors";
import { appUrl, body, signedIn } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const maxDuration = 60;

/** Streams one JSON event per line. */
export const POST = signedIn(async (user, req) => {
  const { text, chat_id } = await body(req, z.object({ text: z.string().trim().min(1).max(1000), chat_id: z.uuid().optional() }));
  await rateLimit("chat", clientIp(req), 60, 600); // new guest accounts do not reset this
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const emit = (e: AgentEvent) => { if (open) try { controller.enqueue(encoder.encode(JSON.stringify(e) + "\n")); } catch { open = false; } };
      try {
        await runTurn({ user, chatId: chat_id, text, mcpUrl: `${appUrl()}/mcp`, emit, signal: req.signal });
      } catch (e) {
        if (!(e instanceof RuleError)) console.error(e);
        emit({ type: "error", message: e instanceof RuleError ? e.message : "Something went wrong. Please try again." });
      }
      if (open) controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache, no-transform" } });
});
