"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { User } from "@/lib/services/users";
import { Header } from "./header";
import { ProfileFields, readProfile } from "./profile-fields";
import { Receipt, type Preview } from "./receipt";

type Step = { id: string; name: string; args: Record<string, unknown>; ok?: boolean; ms?: number; result?: any };
type Entry = { id: number; from: "you" | "genie" | "update"; text: string; steps?: Step[]; preview?: Preview; error?: boolean };
type Cart = { empty: boolean; restaurant: { name: string } | null; items: { dish_id: string; name: string; quantity: number; line_total: number }[]; total: number; eta_minutes: number };
type Order = { order_id: string; status: string; restaurant: { name: string }; total: number; can_cancel: boolean };

const IDEAS = ["Something spicy under ₹300 in 30 minutes", "A light Jain lunch", "Kuch meetha mangwa do, 150 ke andar"];
const STATUS_TEXT: Record<string, string> = {
  PLACED: "Order placed", ACCEPTED: "The restaurant accepted your order", PREPARING: "Your food is being prepared",
  OUT_FOR_DELIVERY: "Your order is out for delivery", DELIVERED: "Delivered. Enjoy your meal!", CANCELLED: "Order cancelled",
};
const DOING: Record<string, string> = {
  search_restaurants: "Searched dishes", get_menu: "Read a menu", add_to_cart: "Updated the cart", view_cart: "Checked the cart",
  preview_order: "Ran the safety checks", place_order: "Placed the order", track_order: "Checked the order", cancel_order: "Cancelled the order",
};
const BLOCKED = "The microphone is blocked. Allow it for this site in your browser, or type instead.";
const NO_MIC = "No microphone was found. Connect one, or type instead.";
const NOT_HEARD = "I did not hear anything. Check the microphone, then try again.";
const MAX_LOOKS = 6; // live reads of one recording, because the free speech limit is small
/** Tells the browser and screen readers which script this is, so Hindi gets a matching size. */
const langOf = (s: string) => (/[\u0900-\u097F]/.test(s) ? "hi" : undefined);
const STATUS_HINDI: Record<string, string> = {
  PLACED: "ऑर्डर हो गया", ACCEPTED: "रेस्टोरेंट ने आपका ऑर्डर ले लिया है", PREPARING: "आपका खाना बन रहा है",
  OUT_FOR_DELIVERY: "आपका ऑर्डर रास्ते में है", DELIVERED: "ऑर्डर पहुँच गया। खाने का आनंद लें!", CANCELLED: "ऑर्डर रद्द हो गया",
};
/** Genie is a woman, so only browser voices known to be women's are used. Hindi and Indian English come first. */
const HER_VOICES = {
  hi: [/google हिन्दी|google hindi|swara|kalpana|lekha|ananya|kavya/i],
  en: [/neerja|heera|veena/i, /google us english|google uk english female|zira|jenny|aria|samantha|karen/i],
};
function herVoice(lang: "hi" | "en") {
  const voices = window.speechSynthesis?.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang)) ?? [];
  for (const names of HER_VOICES[lang]) { const v = voices.find((x) => names.test(x.name)); if (v) return v; }
}
const HINGLISH = /\b(hai|hain|hoon|aap|aapke|aapki|kya|nahi|mein|liye|khana|chahenge|kar|karo)\b/gi;
const isCart = (s: string) => ["add_to_cart", "view_cart", "preview_order"].includes(s);

function outcome({ name, ok, result }: Step) {
  if (ok === undefined) return "working";
  if (!ok) return result?.error?.message ?? "refused";
  if (name === "search_restaurants") {
    const h = result.hidden_for_safety;
    return `${result.total_matches} safe matches${h.allergens + h.diet ? `, ${h.allergens + h.diet} unsafe dishes hidden` : ""}`;
  }
  if (name === "get_menu") return `${result.allowed_count} of ${result.dishes.length} dishes are safe for you`;
  if (isCart(name)) return result.empty ? "cart is empty" : `₹${result.total}, ${result.eta_minutes} min`;
  return result.status ?? "done";
}

export function Genie({ user: initial }: { user: User }) {
  const [user, setUser] = useState(initial);
  const [log, setLog] = useState<Entry[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [taste, setTaste] = useState<string[]>([]);
  const [speak, setSpeak] = useState(false);
  const [voicing, setVoicing] = useState(false);
  const speakNow = useRef(false); // the latest value, for replies that were already on the way
  const hindi = useRef(false); // the language of the latest reply
  const player = useRef<HTMLAudioElement | null>(null);
  const [listening, setListening] = useState(false);
  const [writing, setWriting] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const stopListening = useRef<(() => void) | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const mustRecord = useRef(false);
  const chatId = useRef<string | undefined>(undefined);
  const nextId = useRef(1);
  const end = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setCanListen("webkitSpeechRecognition" in window || "SpeechRecognition" in window || (!!navigator.mediaDevices && "MediaRecorder" in window));
    window.speechSynthesis?.getVoices(); // browsers load the list on the first call
    api("/api/cart").then(setCart).catch(() => {});
    api("/api/orders").then(({ orders }) => { if (orders[0] && !["DELIVERED", "CANCELLED"].includes(orders[0].status)) setOrder(orders[0]); }).catch(() => {});
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [log]);

  const add = (e: Omit<Entry, "id">) => { const id = nextId.current++; setLog((l) => [...l, { ...e, id }]); return id; };
  const patch = (id: number, f: (e: Entry) => Entry) => setLog((l) => l.map((e) => (e.id === id ? f(e) : e)));

  // Status changes are pushed by the server and appear in the conversation.
  const orderId = order?.order_id;
  useEffect(() => {
    if (!orderId) return;
    let last = "";
    const es = new EventSource(`/api/orders/${orderId}/stream`);
    es.onmessage = (m) => {
      const o: Order = JSON.parse(m.data);
      setOrder(o);
      if (o.status !== last && o.status !== "PLACED") add({ from: "update", text: (hindi.current ? STATUS_HINDI : STATUS_TEXT)[o.status] });
      last = o.status;
      if (o.status === "DELIVERED" || o.status === "CANCELLED") es.close();
    };
    return () => es.close();
  }, [orderId]);

  async function send(message: string) {
    if (!message.trim() || busy || listening || writing) return;
    setText(""); setBusy(true); setNotice(""); hush();
    add({ from: "you", text: message });
    const id = add({ from: "genie", text: "", steps: [] });
    let spoken = "";
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: message, chat_id: chatId.current }) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message ?? "Genie did not answer. Try again.");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = (buffer += value).split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          const e = JSON.parse(line);
          if (e.type === "text") { spoken += e.delta; patch(id, (x) => ({ ...x, text: x.text + e.delta })); }
          if (e.type === "replace") { spoken = e.text; patch(id, (x) => ({ ...x, text: e.text })); }
          if (e.type === "profile") { setUser(e.user); add({ from: "update", text: `Saved to your profile: ${e.saved.join(", ")}` }); }
          if (e.type === "taste") setTaste(e.dislikes);
          if (e.type === "tool") patch(id, (x) => ({ ...x, steps: [...x.steps!, { id: e.id, name: e.name, args: e.args }] }));
          if (e.type === "tool_result") {
            patch(id, (x) => ({ ...x, steps: x.steps!.map((s) => (s.id === e.id ? { ...s, ok: e.ok, ms: e.ms, result: e.result } : s)) }));
            if (e.ok && isCart(e.name)) setCart(e.result);
          }
          if (e.type === "preview") patch(id, (x) => ({ ...x, preview: e.preview }));
          if (e.type === "order") { setOrder(e.order); setCart(null); }
          if (e.type === "error") patch(id, (x) => ({ ...x, text: x.text ? `${x.text}\n\n${e.message}` : e.message, error: true }));
          if (e.type === "done") chatId.current = e.chatId;
        }
      }
      if (spoken) hindi.current = !!langOf(spoken);
      if (speakNow.current && spoken) void readAloud(spoken);
    } catch (e) {
      patch(id, (x) => ({ ...x, text: (e as Error).message, error: true }));
    }
    setBusy(false);
  }

  function hush() { window.speechSynthesis?.cancel(); player.current?.pause(); }

  /** Uses the browser's own voice if it has a woman's voice for this language. Otherwise the server makes the audio. */
  async function readAloud(words: string) {
    hush();
    // Browser voices cannot read Hindi typed in English letters, so the server reads that.
    const hinglish = !langOf(words) && (words.match(HINGLISH)?.length ?? 0) > 1;
    const voice = hinglish ? undefined : herVoice(langOf(words) ? "hi" : "en");
    if (voice) {
      const u = new SpeechSynthesisUtterance(words);
      u.voice = voice; u.lang = voice.lang;
      return speechSynthesis.speak(u);
    }
    setVoicing(true);
    try {
      const res = await fetch("/api/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: words.slice(0, 1000) }) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message ?? "I cannot read aloud right now.");
      const url = URL.createObjectURL(await res.blob());
      if (speakNow.current) {
        const audio = (player.current ??= new Audio());
        audio.src = url; audio.onended = () => URL.revokeObjectURL(url);
        await audio.play();
      }
    } catch (e) { setNotice((e as Error).name === "NotAllowedError" ? "Your browser blocked the sound. Allow sound for this site." : (e as Error).message); }
    setVoicing(false);
  }
  function setReading(on: boolean) {
    setSpeak(on); speakNow.current = on;
    const latest = log.findLast((e) => e.from === "genie" && e.text && !e.error);
    if (!on) hush(); else if (latest && !busy) void readAloud(latest.text);
  }

  /** Spoken words only ever fill the message box. The user reads them, changes them and presses Send. */
  function startListening(stop: () => void) {
    stopListening.current = stop; setListening(true); setNotice("Listening. Press Stop when you finish.");
  }
  function stopped(message = "") { stopListening.current = null; setListening(false); setWriting(false); setNotice(message); box.current?.focus(); }

  /** The browser's own recognition is used where it works. Brave has the API but no service behind it, and Firefox has neither. */
  function listen() {
    if (stopListening.current) return stopListening.current();
    hush(); // or the microphone hears Genie
    const before = text.trim() ? `${text.trim()} ` : "";
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Recognition || "brave" in navigator || mustRecord.current) return void record(before);
    const r = new Recognition();
    let words = "", problem = "";
    r.lang = hindi.current ? "hi-IN" : "en-IN"; // en-IN also hears Hinglish
    r.continuous = true; r.interimResults = true;
    r.onresult = (e: any) => { words = [...e.results].map((x: any) => x[0].transcript.trim()).join(" "); setText((before + words).slice(0, 1000)); };
    r.onerror = (e: any) => { problem = e.error; };
    r.onend = () => {
      if (["network", "service-not-allowed", "language-not-supported"].includes(problem)) { mustRecord.current = true; stopListening.current = null; return void record(before); }
      stopped(problem === "not-allowed" ? BLOCKED : problem === "audio-capture" ? NO_MIC : words ? "" : NOT_HEARD);
    };
    startListening(() => r.stop()); r.start();
  }

  async function record(before: string) {
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) {
      return stopped((e as Error).name === "NotFoundError" ? NO_MIC : BLOCKED);
    }
    const type = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
    const r = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32_000 });
    const parts: Blob[] = [];
    // The speech service invents words for silence, such as "Thank you", so the page checks that somebody spoke.
    const sound = new AudioContext(), meter = sound.createAnalyser(), wave = new Float32Array(meter.fftSize);
    sound.createMediaStreamSource(stream).connect(meter);
    let loud = 0, loudSent = 0, looks = 0, busyLooking = false, finished = false, inHindi = hindi.current, seen = false;
    const read = async (query: string) => {
      const res = await fetch(`/api/transcribe${query}`, { method: "POST", headers: { "Content-Type": r.mimeType || "audio/webm" }, body: new Blob(parts) });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new Error(out?.error?.message ?? "Voice did not work. Please type instead.");
      return out as { text: string; hindi: boolean };
    };
    const show = (words: string) => { seen = true; setText((before + words).slice(0, 1000)); };

    // Live words: read what has been recorded so far, every few seconds and only if somebody kept speaking.
    const look = async () => {
      if (busyLooking || finished || looks >= MAX_LOOKS || loud - loudSent < 4) return;
      busyLooking = true; looks++; loudSent = loud;
      try {
        const out = await read(`?live=1${inHindi ? "&hindi=1" : ""}`);
        inHindi = out.hindi;
        if (!finished && out.text) show(out.text);
      } catch { looks = MAX_LOOKS; } // out of quota: the full text still comes at the end
      busyLooking = false;
    };
    const measure = setInterval(() => {
      meter.getFloatTimeDomainData(wave);
      if (Math.sqrt(wave.reduce((t, x) => t + x * x, 0) / wave.length) > 0.01) loud++;
    }, 50);
    const looking = setInterval(look, 2000);
    const limit = setTimeout(() => r.state !== "inactive" && r.stop(), 20_000);

    r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    r.onstop = async () => {
      finished = true;
      clearTimeout(limit); clearInterval(measure); clearInterval(looking); void sound.close();
      stream.getTracks().forEach((t) => t.stop());
      if (loud < 4) return stopped(NOT_HEARD);
      stopListening.current = null; setListening(false); setWriting(true); setNotice("");
      try {
        const { text: words } = await read("");
        if (words) show(words);
        stopped(words || seen ? "" : NOT_HEARD);
      } catch (e) { stopped(seen ? "Please check these words. I could not read the whole recording." : (e as Error).message); }
    };
    startListening(() => r.stop()); r.start(500);
  }

  async function act(run: () => Promise<void>) { setNotice(""); try { await run(); } catch (e) { setNotice((e as Error).message); } }
  const setQuantity = (dish_id: string, quantity: number) => act(async () => setCart(await api("/api/cart", "POST", { dish_id, quantity, mode: "set" })));

  function newChat() { chatId.current = undefined; hindi.current = false; hush(); setLog([]); setTaste([]); setNotice(""); }

  const last = log.findLast((e) => e.from !== "update");
  const waiting = !busy && last?.from === "genie" && !!last.preview;

  return (
    <div className="app">
      <Header>
        <button className="link" disabled={busy} onClick={newChat}>New chat</button>
        <button className="link" onClick={() => dialog.current?.showModal()}>Profile</button>
        <button className="link" onClick={() => act(async () => { await api("/api/auth/logout", "POST", {}); location.reload(); })}>Log out</button>
      </Header>
      <main className="chat">
        <div className="log" aria-live="polite">
          {log.length === 0 && (
            <div className="start">
              <h1>What would you like to eat, {user.name.split(" ")[0]}?</h1>
              <p>Ordering in {user.city}. Diet: {user.diet}{user.vegDays.length > 0 && `, veg only on ${user.vegDays.map((d) => d[0].toUpperCase() + d.slice(1)).join(", ")}`}. {user.allergens.length ? `Always avoiding ${user.allergens.join(", ").replaceAll("_", " ")}.` : "No allergies saved."}{user.dislikes.length > 0 && ` Never: ${user.dislikes.join(", ").replaceAll("_", " ")}.`}</p>
              <div className="ideas">{IDEAS.map((i) => <button key={i} onClick={() => send(i)}>{i}</button>)}</div>
            </div>
          )}
          {log.map((e) => (
            <article key={e.id} className={`${e.from}${e.error ? " failed" : ""}`}>
              {!!e.steps?.length && (
                <ol className="steps">{e.steps.map((s) => (
                  <li key={s.id} className={s.ok === false ? "refused" : ""}>
                    <details><summary><b>{DOING[s.name] ?? s.name}</b> <span>{outcome(s)}</span></summary>
                      <pre>{`${s.name}(${JSON.stringify(s.args, null, 1)})${s.ms != null ? `\n${s.ms} ms` : ""}`}</pre></details>
                  </li>))}</ol>
              )}
              {e.preview && <Receipt preview={e.preview} />}
              {e.text ? <p lang={langOf(e.text)}>{e.text}</p> : e.from === "genie" && busy && <p className="thinking">Working on it</p>}
            </article>
          ))}
          <div ref={end} />
        </div>
        {notice && <p className={listening ? "hint" : "error"} role="alert">{notice}</p>}
        {waiting && <div className="quick"><button className="primary" onClick={() => send("yes")}>Yes, order it</button><button onClick={() => send("no")}>Not yet</button></div>}
        {taste.length > 0 && <p className="hint">In this chat only: no {taste.join(", ").replaceAll("_", " ")}</p>}
        <form className="ask" onSubmit={(e) => { e.preventDefault(); send(text); }}>
          <textarea ref={box} rows={1} className={listening || writing ? "live" : ""} lang={langOf(text)} aria-label="Message" value={text} readOnly={listening || writing} onChange={(e) => setText(e.target.value)} placeholder={listening ? "Speak now" : "Ask in English or Hinglish"} maxLength={1000}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
          {canListen && <button type="button" onClick={listen} disabled={busy || writing}>{writing ? "Writing" : listening ? "Stop" : "Speak"}</button>}
          <button className="primary" disabled={busy || listening || writing || !text.trim()}>Send</button>
        </form>
        <label className="voice"><input type="checkbox" checked={speak} onChange={(e) => setReading(e.target.checked)} />Read replies aloud{voicing && <span className="hint">Preparing the voice</span>}</label>
      </main>
      <aside>
        <h2>Your cart</h2>
        {!cart || cart.empty ? <p className="hint">Nothing here yet.</p> : (
          <>
            <p className="from">{cart.restaurant?.name}</p>
            <ul className="lines">{cart.items.map((i) => (
              <li key={i.dish_id}><span>{i.name}</span>
                <span className="qty"><button aria-label={`One less ${i.name}`} onClick={() => setQuantity(i.dish_id, i.quantity - 1)}>−</button>{i.quantity}<button aria-label={`One more ${i.name}`} onClick={() => setQuantity(i.dish_id, i.quantity + 1)}>+</button></span>
                <span>₹{i.line_total}</span></li>))}</ul>
            <p className="sum"><span>Total</span><span>₹{cart.total}</span></p>
            <p className={cart.total > user.budget ? "over" : "hint"}>{cart.total > user.budget ? `₹${cart.total - user.budget} over your ₹${user.budget} budget` : `About ${cart.eta_minutes} minutes`}</p>
          </>
        )}
        {order && (
          <section className="track">
            <h2>Your order</h2>
            <p className="from">{order.restaurant.name}, ₹{order.total}</p>
            <ol>{["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].map((s, i, all) => <li key={s} className={i <= all.indexOf(order.status) ? "reached" : ""}>{s.replaceAll("_", " ").toLowerCase()}</li>)}</ol>
            {order.status === "CANCELLED" && <p>Cancelled</p>}
            {order.can_cancel && <button onClick={() => act(async () => setOrder(await api(`/api/orders/${order.order_id}`, "DELETE")))}>Cancel order</button>}
          </section>
        )}
      </aside>
      <dialog ref={dialog}>
        <form key={JSON.stringify(user)} onSubmit={(e) => { e.preventDefault(); const p = readProfile(e.currentTarget); act(async () => { setUser(await api("/api/profile", "PUT", p)); dialog.current?.close(); }); }}>
          <h2>Your profile</h2>
          <ProfileFields user={user} />
          {notice && <p className="error" role="alert">{notice}</p>}
          <div className="quick"><button className="primary">Save</button><button type="button" onClick={() => dialog.current?.close()}>Cancel</button></div>
        </form>
      </dialog>
    </div>
  );
}
