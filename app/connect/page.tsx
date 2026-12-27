import { Connect } from "@/components/connect";
import { Header } from "@/components/header";
import { appUrl, currentUser } from "@/lib/http";
import { listAssistants } from "@/lib/services/assistants";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect | Twiggy Genie" };
export default async function Page() {
  const user = await currentUser();
  return (
    <>
      <Header />
      <main className="page">
        <h1>Order from your own assistant</h1>
        <p>Any MCP client can order through Twiggy with your profile. Your diet and allergy rules apply there too.</p>
        <Connect url={`${appUrl()}/mcp`} signedIn={!!user} connected={user ? await listAssistants(user) : []} />
      </main>
    </>
  );
}
