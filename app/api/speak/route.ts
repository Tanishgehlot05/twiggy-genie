import { z } from "zod";
import { body, signedIn } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { speak } from "@/lib/speech";

export const maxDuration = 60;

/** Reads a reply aloud for browsers that have no voices of their own, which is common on Linux. */
export const POST = signedIn(async (_user, req) => {
  const { text } = await body(req, z.object({ text: z.string().trim().min(1).max(1000) }));
  await rateLimit("speak", clientIp(req), 30, 600);
  return new Response(new Uint8Array(await speak(text)), { headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" } });
});
