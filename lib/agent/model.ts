import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";

type Spec = Exclude<LanguageModel, string>;
export type NamedModel = { name: string; model: LanguageModel };

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** In order of preference. Free tiers limit each model separately, so a few models last much longer than one. */
export function models(): NamedModel[] {
  const { GEMINI_API_KEY, GROQ_API_KEY, GEMINI_MODEL = "gemini-flash-lite-latest,gemini-3.1-flash-lite", LLM_ORDER = "gemini,groq" } = process.env;
  const groqModels = process.env.GROQ_MODEL ?? "openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b";
  const google = createGoogleGenerativeAI({ apiKey: GEMINI_API_KEY }), groq = createGroq({ apiKey: GROQ_API_KEY });
  const available: Record<string, NamedModel[]> = {
    gemini: GEMINI_API_KEY ? list(GEMINI_MODEL).map((name) => ({ name, model: google(name) })) : [],
    groq: GROQ_API_KEY ? list(groqModels).map((name) => ({ name, model: groq(name) })) : [],
  };
  return list(LLM_ORDER).flatMap((n) => available[n] ?? []);
}

type Failure = { statusCode?: number; responseHeaders?: Record<string, string> };
const MAX_WAIT_S = 20;
/** An overloaded provider may accept a request and never answer. */
const START_TIMEOUT_MS = Number(process.env.MODEL_START_TIMEOUT_MS ?? 10_000);

/**
 * One model made of several. Every step of the tool loop can move to the next model when one is rate limited.
 * Switching inside a step is safe: a failed step has not run any tool, and finished steps are kept.
 */
export function withFallback(available: NamedModel[], used: (name: string) => void): Spec {
  const first = available[0].model as Spec;
  const attempt = async <T>(signal: AbortSignal | undefined, run: (m: Spec, signal: AbortSignal) => PromiseLike<T>): Promise<T> => {
    let limited: unknown, other: unknown;
    for (let round = 0; round < 2; round++) {
      let wait = Infinity;
      for (const { name, model } of available) {
        // The timer covers only the wait for an answer to begin. A stream that has started is never cut off.
        const slow = new AbortController();
        const timer = setTimeout(() => slow.abort(new Error("no answer in time")), START_TIMEOUT_MS);
        try {
          const out = await run(model as Spec, signal ? AbortSignal.any([signal, slow.signal]) : slow.signal);
          used(name);
          return out;
        } catch (e) {
          if (signal?.aborted) throw e;
          const f = e as Failure;
          console.error(`model ${name} failed: ${f.statusCode ?? ""} ${(e as Error).message.slice(0, 160)}`);
          if (f.statusCode === 429) { limited = e; wait = Math.min(wait, Number(f.responseHeaders?.["retry-after"] ?? /retry in ([\d.]+)s/i.exec((e as Error).message)?.[1] ?? Infinity)); }
          else other = e;
        } finally {
          clearTimeout(timer);
        }
      }
      if (round || wait > MAX_WAIT_S) break;
      await new Promise((r) => setTimeout(r, wait * 1000 + 250));
    }
    throw limited ?? other;
  };
  return {
    specificationVersion: first.specificationVersion, provider: "fallback", modelId: available[0].name, supportedUrls: {},
    doGenerate: (o: any) => attempt(o.abortSignal, (m, abortSignal) => m.doGenerate({ ...o, abortSignal }) as PromiseLike<any>),
    doStream: (o: any) => attempt(o.abortSignal, (m, abortSignal) => m.doStream({ ...o, abortSignal }) as PromiseLike<any>),
  } as Spec;
}
