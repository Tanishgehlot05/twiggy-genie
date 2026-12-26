import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { POST } from "@/app/mcp/route";
import { createEvalUser, issueToken, type ProfileInput } from "@/lib/services/users";

/** Serves the real /mcp handler over HTTP, so tests cross the same boundary as an outside client. */
export async function startMcp() {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (req.method !== "POST") return void res.writeHead(405).end();
    const out = await POST(new Request("http://localhost/mcp", { method: "POST", headers: req.headers as Record<string, string>, body: Buffer.concat(chunks) }));
    res.writeHead(out.status, Object.fromEntries(out.headers)).end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, stop: () => server.close() };
}
export const newToken = async (p: ProfileInput) => issueToken(await createEvalUser(p), "mcp");
