import { RuleError } from "@/lib/errors";
import { readBytes, signedIn } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { audioExtension, transcribe } from "@/lib/speech";

export const maxDuration = 60;

/** For browsers without speech recognition. The recording is passed on and never stored. `?live=1` reads an unfinished one. */
export const POST = signedIn(async (_user, req) => {
  const extension = audioExtension(req.headers.get("content-type"));
  if (!extension) throw new RuleError("BAD_AUDIO", "Send a webm, ogg, mp4 or wav recording.", {}, 415);
  const query = new URL(req.url).searchParams;
  const live = query.get("live") === "1";
  await rateLimit(live ? "speech-live" : "speech", clientIp(req), live ? 60 : 20, 600);
  const audio = await readBytes(req, 1_000_000);
  if (!audio.length) throw new RuleError("BAD_AUDIO", "The recording is empty.", {}, 400);
  return transcribe(audio, extension, { live, hindi: live && query.get("hindi") === "1" });
});
