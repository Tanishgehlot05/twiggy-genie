"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import type { Assistant } from "@/lib/services/assistants";

const allowed = (a: Assistant) => !a.canOrder ? "Fills the cart, cannot order"
  : [a.maxPerOrder != null && `Up to ₹${a.maxPerOrder} per order`, a.maxPerDay != null ? `₹${a.spentToday} of ₹${a.maxPerDay} used today` : `₹${a.spentToday} spent today`].filter(Boolean).join(", ");

function Snippet({ title, note, code }: { title: string; note: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="snippet"><h2>{title}</h2><p>{note}</p><pre>{code}</pre>
      <button onClick={() => navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? "Copied" : "Copy"}</button>
    </section>
  );
}
export function Connect({ url, signedIn, connected }: { url: string; signedIn: boolean; connected: Assistant[] }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [list, setList] = useState(connected);
  const [power, setPower] = useState("full");
  const fail = (e: Error) => setError(e.message);
  const make = async (form: HTMLFormElement) => {
    const f = new FormData(form);
    setError("");
    const limit = (k: string) => (power === "limited" && f.get(k) ? Number(f.get(k)) : null);
    setToken((await api("/api/mcp-token", "POST", { name: f.get("name"), canOrder: power !== "cart", maxPerOrder: limit("maxPerOrder"), maxPerDay: limit("maxPerDay") })).token);
    setList(await api("/api/mcp-token"));
  };
  const shown = token || "YOUR_TOKEN";
  const json = (v: unknown) => JSON.stringify(v, null, 2);
  return (
    <>
      {signedIn ? (
        <>
          <form className="card" onSubmit={(e) => { e.preventDefault(); make(e.currentTarget).catch(fail); }}>
            <label>Assistant name<input name="name" defaultValue="Claude" maxLength={40} required /></label>
            <label>What it may do<select value={power} onChange={(e) => setPower(e.target.value)}>
              <option value="full">Order anything</option><option value="limited">Order up to a limit</option><option value="cart">Fill the cart, I order myself</option>
            </select></label>
            {power === "limited" && <div className="pair">
              <label>Limit per order (₹)<input name="maxPerOrder" type="number" min={1} max={100000} defaultValue={300} required /></label>
              <label>Limit per day (₹)<input name="maxPerDay" type="number" min={1} max={100000} defaultValue={1000} required /></label>
            </div>}
            <div className="quick"><button className="primary">{token ? "Make another token" : "Make my token"}</button>
              <p className="hint">{token ? "The token is in the snippets below. Copy it now: it is shown only once and works for 45 days." : "The token lets an assistant act as you. Keep it private."}</p></div>
          </form>
          {list.length > 0 && <section className="card" aria-label="Connected assistants"><h2>Connected assistants</h2>
            {list.map((a) => <div key={a.id} className="connected"><p><b>{a.name}</b><br />{allowed(a)}</p>
              <button aria-label={`Turn off ${a.name}`} onClick={() => api("/api/mcp-token", "DELETE", { id: a.id }).then(setList).catch(fail)}>Turn off</button></div>)}
          </section>}
        </>
      ) : <p><Link href="/">Log in or continue as a guest</Link> to make a token for your profile.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <Snippet title="Cursor" note="Add this to ~/.cursor/mcp.json" code={json({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${shown}` } } } })} />
      <Snippet title="Claude Desktop" note="Add this to claude_desktop_config.json, then restart the app. Needs Node.js." code={json({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", url, "--header", "Authorization:${TWIGGY_AUTH}"], env: { TWIGGY_AUTH: `Bearer ${shown}` } } } })} />
      <Snippet title="MCP Inspector" note="Run npx @modelcontextprotocol/inspector and choose Streamable HTTP." code={`URL: ${url}\nHeader: Authorization: Bearer ${shown}`} />
      <Snippet title="Test token" note="For automated tests. Makes a new user with this profile." code={`curl -X POST ${url.replace(/\/mcp$/, "")}/api/eval/token -H 'Content-Type: application/json' -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`} />
    </>
  );
}
