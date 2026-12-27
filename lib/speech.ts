import { RuleError } from "./errors";
import { lookup } from "./policy";

/** Formats that browsers record. The name tells the speech service how to read the bytes. */
const TYPES: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/wav": "wav" };
export const audioExtension = (contentType: string | null) => lookup(TYPES, (contentType ?? "").split(";")[0].trim().toLowerCase());

type Heard = { text: string; language: string; sure: boolean };

const MODELS = () => (process.env.SPEECH_MODELS ?? "whisper-large-v3,whisper-large-v3-turbo").split(",").map((m) => m.trim()).filter(Boolean);

async function ask(audio: Buffer, extension: string, models: string[], language?: string): Promise<Heard> {
  for (const model of models) {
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
 *
 * `live` is a quick look at an unfinished recording. It uses only the last, smaller model, so the first one's daily limit is
 * kept for the final text. `hindi` skips the first guess once an earlier look has settled the language.
 */
export async function transcribe(audio: Buffer, extension: string, { live = false, hindi = false } = {}): Promise<{ text: string; hindi: boolean }> {
  if (!process.env.GROQ_API_KEY) throw new RuleError("NO_SPEECH_SERVICE", "Voice is not available right now. Please type instead.", {}, 503);
  const models = live ? MODELS().slice(-1) : MODELS();
  if (!hindi) {
    const first = await ask(audio, extension, models);
    if (first.sure && ["english", "hindi"].includes(first.language)) return { text: first.text, hindi: first.language === "hindi" };
  }
  return { text: (await ask(audio, extension, models, "hi")).text, hindi: true };
}

/** Some voice models send bare samples, which a browser cannot play without this header. */
export function toWav(data: Buffer, mimeType: string): Buffer {
  if (data.subarray(0, 4).toString("latin1") === "RIFF") return data;
  const rate = Number(/rate=(\d+)/.exec(mimeType)?.[1] ?? 24_000);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** Hindi typed in English letters, such as "aap kya khana chahenge", also needs a Hindi speaker. */
const HINGLISH = /\b(hai|hain|hoon|aap|aapke|aapki|kya|nahi|mein|liye|khana|chahenge|kar|karo)\b/gi;
export const speechLanguage = (text: string) => (/[\u0900-\u097F]/.test(text) || (text.match(HINGLISH)?.length ?? 0) > 1 ? "hi-IN" : "en-IN");

/** English and Hindi speech from Gemini, with one Indian woman's voice for both. Each model has its own free limit, so the next one takes over. */
export async function speak(text: string): Promise<Buffer> {
  const models = (process.env.VOICE_MODELS ?? "gemini-3.8-flash-lite-tts,gemini-3.8-flash-tts,gemini-3.1-flash-tts-preview").split(",").map((m) => m.trim()).filter(Boolean);
  for (const model of process.env.GEMINI_API_KEY ? models : []) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": process.env.GEMINI_API_KEY!, "Content-Type": "application/json" }, signal: AbortSignal.timeout(18_000),
      body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { languageCode: speechLanguage(text), voiceConfig: { prebuiltVoiceConfig: { voiceName: "Leda" } } } } }),
    }).catch(() => null);
    const audio = res?.ok ? (await res.json().catch(() => null))?.candidates?.[0]?.content?.parts?.[0]?.inlineData : null;
    if (audio?.data) return toWav(Buffer.from(audio.data, "base64"), audio.mimeType ?? "");
    console.error(`voice model ${model} failed: ${res?.status ?? "no answer"}`);
  }
  throw new RuleError("VOICE_BUSY", "I cannot read aloud right now. The free voice limit may be used up for today.", {}, 503);
}
