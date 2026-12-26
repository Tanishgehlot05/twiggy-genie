import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createMcpServer, normaliseArguments } from "@/lib/mcp/server";
import { RuleError } from "@/lib/errors";
import { readLimited } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { userFromToken } from "@/lib/services/users";

export const maxDuration = 60;

const CORS = {
  "Access-Control-Allow-Origin": "*", // safe: access needs a bearer token, never a cookie
  "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
};
const rpcError = (status: number, code: number, message: string, headers = {}) =>
  Response.json({ jsonrpc: "2.0", error: { code, message }, id: null }, { status, headers: { ...CORS, ...headers } });

/** Stateless: every request carries its own token and gets its own server, so any instance can answer. */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const user = await userFromToken(token, "mcp");
  if (!user) return rpcError(401, -32001, "Send a valid bearer token. Get one from POST /api/eval/token or the /connect page.", { "WWW-Authenticate": 'Bearer realm="twiggy"' });

  let body: unknown;
  try {
    await rateLimit("mcp", user.id, 300, 60);
    body = JSON.parse(await readLimited(req));
  } catch (e) {
    if (e instanceof RuleError) return rpcError(e.status, -32000, e.message);
    return rpcError(400, -32700, "The body is not valid JSON");
  }
  if (Array.isArray(body) && body.length > 20) return rpcError(400, -32600, "Send at most 20 calls in one batch");

  // The SDK insists that clients accept both types. Plain JSON clients are harmless, so accept them too.
  const headers = new Headers(req.headers);
  headers.set("accept", "application/json, text/event-stream");
  const server = createMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  const res = await transport.handleRequest(new Request(req.url, { method: "POST", headers }), { parsedBody: normaliseArguments(body) });
  Object.entries(CORS).forEach(([k, v]) => res.headers.set(k, v));
  return res;
}

const noStream = () => rpcError(405, -32000, "This server is stateless. Use POST.", { Allow: "POST, OPTIONS" });
export { noStream as GET, noStream as DELETE };
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
