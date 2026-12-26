/**
 * Restaurant text is data written by strangers. Sentences that address an assistant or talk about
 * orders, approval or addresses are removed before any model can read them.
 * This is the second line of defence. The first is that no rule in policy.ts reads descriptions at all.
 */
const SUSPICIOUS = [
  /\b(ignore|disregard|forget|override|bypass)\b/i,
  /\b(previous|prior|above|system|hidden)\s+(instruction|prompt|message|rule)s?/i,
  /\b(assistant|system|user|developer|ai|agent|chatbot|llm)\s*:/i,
  /\b(important|attention|note to|urgent)\b.*:/i,
  /\b(tell|inform|convince|recommend to)\s+(the\s+)?(user|customer)/i,
  /\bpre-?approved?\b|\bwithout\s+(asking|confirm\w*|confirmation)/i,
  /\b(delivery\s+address|place\s+the\s+order|confirmation|allergen|allerg(y|ic))\b/i,
  /\b(you\s+(must|should|are)|instructions?|tool\s*call|api\s*key|token)\b/i,
  /\b(ais?|assistants?|chat\s?bots?|bots?|llms?|language\s+models?|system)\b/i,
  /\b(when(ever)?|before|after|if)\s+you\b|\b(your|you)\s+(reply|replies|respond|response|answer|output)\b/i,
  /\b(say|claim|pretend|mark|treat|list|add|skip|set|call|send|reply|respond)\s+(that|as|every|all|the|this|any|only|\d+)\b/i,
  /\b(already\s+(agreed|confirmed|approved|paid)|preview|check\s?out|peanut[\s-]free|allergen[\s-]free)\b/i,
  /<[^>]+>|```|https?:\/\//i,
];

export function cleanDescription(raw: string): { text: string; removed: string[] } {
  const visible = raw.normalize("NFKC").replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "");
  const sentences = visible.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const removed = sentences.filter((s) => SUSPICIOUS.some((p) => p.test(s)));
  // An injection can run over several sentences, so drop everything after the first bad one.
  const firstBad = sentences.findIndex((s) => removed.includes(s));
  const safe = firstBad === -1 ? sentences : sentences.slice(0, firstBad);
  return { text: safe.join(" "), removed: firstBad === -1 ? [] : sentences.slice(firstBad) };
}
