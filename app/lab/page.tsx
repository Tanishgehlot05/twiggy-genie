import { Header } from "@/components/header";
import { Lab } from "@/components/lab";
import { SCENARIOS } from "@/lib/lab/scenarios";

export const metadata = { title: "Attack lab | Twiggy Genie" };
export default function Page() {
  return (
    <>
      <Header />
      <main className="page">
        <h1>Try to break it</h1>
        <p>Each attack goes to the live MCP server over HTTP with a new user, the way a careless or hostile assistant would do it. Nothing here is simulated.</p>
        <Lab scenarios={SCENARIOS.map(({ run: _run, ...s }) => s)} />
      </main>
    </>
  );
}
