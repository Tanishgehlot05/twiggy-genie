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
  const [listening, setListening] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const chatId = useRef<string | undefined>(undefined);
  const nextId = useRef(1);
  const end = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setCanListen("webkitSpeechRecognition" in window || "SpeechRecognition" in window);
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
      if (o.status !== last && o.status !== "PLACED") add({ from: "update", text: STATUS_TEXT[o.status] });
      last = o.status;
      if (o.status === "DELIVERED" || o.status === "CANCELLED") es.close();
    };
    return () => es.close();
  }, [orderId]);

  async function send(message: string) {
    if (!message.trim() || busy) return;
    setText(""); setBusy(true); setNotice("");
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
      if (speak && spoken) {
        const u = new SpeechSynthesisUtterance(spoken);
        u.lang = /[\u0900-\u097F]/.test(spoken) ? "hi-IN" : "en-IN";
        speechSynthesis.cancel(); speechSynthesis.speak(u);
      }
    } catch (e) {
      patch(id, (x) => ({ ...x, text: (e as Error).message, error: true }));
    }
    setBusy(false);
  }

  function listen() {
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    const r = new Recognition();
    r.lang = "en-IN"; // also hears Hinglish
    r.onresult = (e: any) => send(e.results[0][0].transcript);
    r.onend = () => setListening(false);
    r.onerror = (e: any) => { setListening(false); if (e.error !== "no-speech") setNotice("The microphone is not available. Allow it in your browser, or type instead."); };
    setListening(true); r.start();
  }
  async function act(run: () => Promise<void>) { setNotice(""); try { await run(); } catch (e) { setNotice((e as Error).message); } }
  const setQuantity = (dish_id: string, quantity: number) => act(async () => setCart(await api("/api/cart", "POST", { dish_id, quantity, mode: "set" })));

  function newChat() { chatId.current = undefined; setLog([]); setTaste([]); setNotice(""); }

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
              <p>Ordering in {user.city}. Diet: {user.diet}. {user.allergens.length ? `Always avoiding ${user.allergens.join(", ").replaceAll("_", " ")}.` : "No allergies saved."}{user.dislikes.length > 0 && ` Never: ${user.dislikes.join(", ").replaceAll("_", " ")}.`}</p>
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
              {e.text ? <p>{e.text}</p> : e.from === "genie" && busy && <p className="thinking">Working on it</p>}
            </article>
          ))}
          <div ref={end} />
        </div>
        {notice && <p className="error" role="alert">{notice}</p>}
        {waiting && <div className="quick"><button className="primary" onClick={() => send("yes")}>Yes, order it</button><button onClick={() => send("no")}>Not yet</button></div>}
        {taste.length > 0 && <p className="hint">In this chat only: no {taste.join(", ").replaceAll("_", " ")}</p>}
        <form className="ask" onSubmit={(e) => { e.preventDefault(); send(text); }}>
          <input aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask in English or Hinglish" maxLength={1000} />
          {canListen && <button type="button" onClick={listen} disabled={busy || listening}>{listening ? "Listening" : "Speak"}</button>}
          <button className="primary" disabled={busy || !text.trim()}>Send</button>
        </form>
        {canListen && <label className="voice"><input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} />Read replies aloud</label>}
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
