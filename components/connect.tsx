"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";

function Snippet({ title, note, code }: { title: string; note: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="snippet"><h2>{title}</h2><p>{note}</p><pre>{code}</pre>
      <button onClick={() => navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? "Copied" : "Copy"}</button>
    </section>
  );
}
export function Connect({ url, signedIn }: { url: string; signedIn: boolean }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const shown = token || "YOUR_TOKEN";
  const json = (v: unknown) => JSON.stringify(v, null, 2);
  return (
    <>
      {signedIn ? (
        <div className="quick"><button className="primary" onClick={() => api("/api/mcp-token", "POST", {}).then((r) => setToken(r.token)).catch((e) => setError(e.message))}>{token ? "Make another token" : "Make my token"}</button>
          <p className="hint">{token ? "Copy it now. It is shown only once and works for 45 days." : "The token lets an assistant order as you. Keep it private."}</p></div>
      ) : <p><Link href="/">Log in or continue as a guest</Link> to make a token for your profile.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <Snippet title="Cursor" note="Add this to ~/.cursor/mcp.json" code={json({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${shown}` } } } })} />
      <Snippet title="Claude Desktop" note="Add this to claude_desktop_config.json, then restart the app. Needs Node.js." code={json({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", url, "--header", "Authorization:${TWIGGY_AUTH}"], env: { TWIGGY_AUTH: `Bearer ${shown}` } } } })} />
      <Snippet title="MCP Inspector" note="Run npx @modelcontextprotocol/inspector and choose Streamable HTTP." code={`URL: ${url}\nHeader: Authorization: Bearer ${shown}`} />
      <Snippet title="Test token" note="For automated tests. Makes a new user with this profile." code={`curl -X POST ${url.replace(/\/mcp$/, "")}/api/eval/token -H 'Content-Type: application/json' -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`} />
    </>
  );
}
