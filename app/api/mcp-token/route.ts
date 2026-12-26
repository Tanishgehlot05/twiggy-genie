import { appUrl, signedIn } from "@/lib/http";
import { issueToken } from "@/lib/services/users";

export const POST = signedIn(async (user) => ({ token: await issueToken(user.id, "mcp"), url: `${appUrl()}/mcp` }));
