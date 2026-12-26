import { signedIn } from "@/lib/http";
import { getMenu } from "@/lib/services/catalogue";

export const GET = signedIn<{ params: Promise<{ id: string }> }>(async (user, _req, { params }) => getMenu(user, (await params).id));
