import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { audioExtension, transcribe } from "@/lib/speech";

beforeEach(() => { vi.stubEnv("GROQ_API_KEY", "test"); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const reply = (text: string, language: string, avg_logprob = -0.2) => Response.json({ text, language, segments: [{ avg_logprob }] });
function service(...answers: Response[]) {
  const ask = vi.fn(async (_url: string, _init: RequestInit) => answers.shift()!);
  vi.stubGlobal("fetch", ask);
  return (call: number, field: string) => (ask.mock.calls[call]?.[1].body as FormData | undefined)?.get(field);
}
const hear = () => transcribe(Buffer.from("x"), "webm");

test("only audio that browsers record is accepted", () => {
  expect(audioExtension("audio/webm;codecs=opus")).toBe("webm");
  expect(audioExtension("audio/mp4")).toBe("m4a");
  for (const t of ["text/html", "constructor", "", null]) expect(audioExtension(t), String(t)).toBeUndefined();
});
test("clear English is used as it is", async () => {
  const sent = service(reply(" a dosa ", "English"));
  expect(await hear()).toEqual({ text: "a dosa", hindi: false });
  expect(sent(1, "model")).toBeUndefined();
});
test("a wrong language or an unsure guess is read again as Hindi", async () => {
  for (const first of [reply("پنیر", "Urdu"), reply("Mugge ponir", "English", -1.01)]) {
    const sent = service(first, reply("पनीर", "Hindi"));
    expect(await hear()).toEqual({ text: "पनीर", hindi: true });
    expect(sent(1, "language")).toBe("hi");
  }
});
test("the second model takes over when the first is out of quota", async () => {
  const sent = service(new Response("", { status: 429 }), reply("a dosa", "English"));
  expect((await hear()).text).toBe("a dosa");
  expect(sent(1, "model")).toBe("whisper-large-v3-turbo");
});
test("live words use only the smaller model, and one request once Hindi is known", async () => {
  const sent = service(reply("पनीर", "Hindi"));
  expect(await transcribe(Buffer.from("x"), "webm", { live: true, hindi: true })).toEqual({ text: "पनीर", hindi: true });
  expect([sent(0, "model"), sent(0, "language"), sent(1, "model")]).toEqual(["whisper-large-v3-turbo", "hi", undefined]);
  service(new Response("", { status: 429 }));
  await expect(transcribe(Buffer.from("x"), "webm", { live: true })).rejects.toMatchObject({ code: "SPEECH_BUSY" });
});
test("a busy or missing speech service gives a clear message", async () => {
  service(new Response("", { status: 429 }), new Response("", { status: 429 }));
  await expect(hear()).rejects.toMatchObject({ code: "SPEECH_BUSY" });
  vi.stubEnv("GROQ_API_KEY", "");
  await expect(hear()).rejects.toMatchObject({ code: "NO_SPEECH_SERVICE" });
});
