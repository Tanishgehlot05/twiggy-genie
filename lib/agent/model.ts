import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";

export type NamedModel = { name: string; model: LanguageModel };

/** In order of preference. The next one is used when a provider fails before saying anything. */
export function models(): NamedModel[] {
  const { GEMINI_API_KEY, GROQ_API_KEY, GEMINI_MODEL = "gemini-flash-latest", GROQ_MODEL = "openai/gpt-oss-120b", LLM_ORDER = "gemini,groq" } = process.env;
  const available: Record<string, NamedModel | undefined> = {
    gemini: GEMINI_API_KEY ? { name: GEMINI_MODEL, model: createGoogleGenerativeAI({ apiKey: GEMINI_API_KEY })(GEMINI_MODEL) } : undefined,
    groq: GROQ_API_KEY ? { name: GROQ_MODEL, model: createGroq({ apiKey: GROQ_API_KEY })(GROQ_MODEL) } : undefined,
  };
  return LLM_ORDER.split(",").flatMap((n) => available[n.trim()] ?? []);
}
