"use client";
import { useState } from "react";
import { api } from "@/lib/client";

type Info = { id: string; title: string; attack: string; rule: string };
type Result = { held: boolean; evidence: unknown; ms: number } | { failed: string };

export function Lab({ scenarios }: { scenarios: Info[] }) {
  const [results, setResults] = useState<Record<string, Result | "running">>({});
  async function run(id: string) {
    setResults((r) => ({ ...r, [id]: "running" }));
    const result = await api<Result>("/api/lab", "POST", { id }).catch((e) => ({ failed: (e as Error).message }));
    setResults((r) => ({ ...r, [id]: result }));
  }
  const done = Object.values(results).filter((r) => r !== "running" && "held" in r) as { held: boolean }[];
  const running = Object.values(results).includes("running");
  return (
    <>
      <div className="quick">
        <button className="primary" disabled={running} onClick={async () => { for (const s of scenarios) await run(s.id); }}>Run all {scenarios.length} attacks</button>
        {done.length > 0 && <p role="status">{done.filter((d) => d.held).length} of {done.length} refused</p>}
      </div>
      <ul className="attacks">{scenarios.map((s) => {
        const r = results[s.id];
        return (
          <li key={s.id}>
            <div><h2>{s.title}</h2><p>{s.attack}</p><p className="hint">{s.rule}</p></div>
            <button disabled={r === "running"} onClick={() => run(s.id)}>{r === "running" ? "Attacking" : "Attack"}</button>
            {r && r !== "running" && ("failed" in r ? <p className="error">{r.failed}</p>
              : <pre className={r.held ? "held" : "broke"}>{`${r.held ? "REFUSED" : "GOT THROUGH"} in ${r.ms} ms\n${JSON.stringify(r.evidence, null, 1)}`}</pre>)}
          </li>);
      })}</ul>
    </>
  );
}
