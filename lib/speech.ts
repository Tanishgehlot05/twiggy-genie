import { RuleError } from "./errors";
import { lookup } from "./policy";

/** Formats that browsers record. The name tells the speech service how to read the bytes. */
const TYPES: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/wav": "wav" };
export const audioExtension = (contentType: string | null) => lookup(TYPES, (contentType ?? "").split(";")[0].trim().toLowerCase());

type Heard = { text: string; language: string; sure: boolean };

const MODELS = () => (process.env.SPEECH_MODELS ?? "whisper-large-v3,whisper-large-v3-turbo").split(",").map((m) => m.trim()).filter(Boolean);

async function ask(audio: Buffer, extension: string, language?: string): Promise<Heard> {
  for (const model of MODELS()) {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(audio)]), `speech.${extension}`);
    form.set("model", model);
    form.set("response_format", "verbose_json");
    form.set("temperature", "0");
    if (language) form.set("language", language);
    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` }, body: form, signal: AbortSignal.timeout(12_000),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      return { text: (j.text ?? "").trim().slice(0, 1000), language: String(j.language ?? "").toLowerCase(), sure: (j.segments?.[0]?.avg_logprob ?? 0) > -0.8 };
    }
    console.error(`speech model ${model} failed: ${res?.status ?? "no answer"}`);
    if (res?.status === 400) throw new RuleError("BAD_AUDIO", "I could not read that recording. Please try again, or type instead.", {}, 400);
  }
  throw new RuleError("SPEECH_BUSY", "Voice is busy right now. Please type instead.", {}, 503);
}

/**
 * Short Hindi is often taken for another language, or written in Urdu script. If the first guess is neither English nor Hindi,
 * or is unsure, the recording is read again as Hindi.
 */
export async function transcribe(audio: Buffer, extension: string): Promise<string> {
  if (!process.env.GROQ_API_KEY) throw new RuleError("NO_SPEECH_SERVICE", "Voice is not available right now. Please type instead.", {}, 503);
  const first = await ask(audio, extension);
  if (first.sure && ["english", "hindi"].includes(first.language)) return first.text;
  return (await ask(audio, extension, "hi")).text;
}
