import { afterEach, expect, test, vi } from "vitest";
import { asHer, makePersona } from "@/lib/agent/persona";
import { languageAsked } from "@/lib/agent/understand";
import { speak, speechLanguage } from "@/lib/speech";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

test("Genie's own verbs are feminine", () => {
  for (const [from, to] of [
    ["मैं आपकी मदद कर सकता हूँ।", "मैं आपकी मदद कर सकती हूँ।"], ["मैं ढूँढ रहा हूं", "मैं ढूँढ रही हूं"], ["मैं मदद करूँगा।", "मैं मदद करूँगी।"], ["मैं समझ गया।", "मैं समझ गई।"],
    ["मैं यह नहीं बता सकता।", "मैं यह नहीं बता सकती।"], ["Main madad kar sakta hoon", "Main madad kar sakti hoon"], ["main dhoondh raha hoon, abhi karunga", "main dhoondh rahi hoon, abhi karungi"],
  ]) expect(asHer(from)).toBe(to);
});
test("other subjects are left alone", () => {
  for (const t of ["रेस्टोरेंट यह दे सकता है।", "ऑर्डर आ रहा है", "मसाला डोसा जोड़ दिया गया है।", "आप क्या खाना चाहेंगे?", "यह 19 मिनट में पहुँच जाएगा।", "Pasta and a lassi", "Order aa raha hai"]) expect(asHer(t), t).toBe(t);
});
test("the correction works on a stream cut at any place", () => {
  const text = "नमस्ते! मैं आपके लिए खाना ढूँढ सकता हूँ और मदद करूँगा। क्या चाहिए?";
  for (let size = 1; size < 12; size++) {
    const p = makePersona();
    let out = "";
    for (let i = 0; i < text.length; i += size) out += p.feed(text.slice(i, i + size));
    expect(out + p.flush(), `size ${size}`).toBe("नमस्ते! मैं आपके लिए खाना ढूँढ सकती हूँ और मदद करूँगी। क्या चाहिए?");
  }
});
test("asking for a language is read by code", () => {
  for (const t of ["तुम मेरे इंग्लिस में ही बात करो", "talk to me in English", "English please", "reply in english only", "hindi mat bolo"]) expect(languageAsked(t), t).toBe("en");
  for (const t of ["हिंदी में बात करो", "hindi mein bolo", "speak Hindi", "अंग्रेज़ी नहीं"]) expect(languageAsked(t), t).toBe("hi");
  for (const t of ["order a dosa", "मुझे डोसा चाहिए", "yes", "no onions", "say yes"]) expect(languageAsked(t), t).toBeUndefined();
});
test("Hindi, in either script, is read by an Indian Hindi voice", async () => {
  expect(["आप क्या खाएँगे?", "Aap kya khana chahenge?", "What would you like?"].map(speechLanguage)).toEqual(["hi-IN", "hi-IN", "en-IN"]);
  vi.stubEnv("GEMINI_API_KEY", "test");
  const ask = vi.fn(async (_u: string, _i: RequestInit) => Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: "UklGRg==" } }] } }] }));
  vi.stubGlobal("fetch", ask);
  await speak("आप क्या खाएँगे?");
  expect(JSON.parse(ask.mock.calls[0][1].body as string).generationConfig.speechConfig).toEqual({ languageCode: "hi-IN", voiceConfig: { prebuiltVoiceConfig: { voiceName: "Leda" } } });
});
