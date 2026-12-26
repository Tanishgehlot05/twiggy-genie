import { signedIn } from "@/lib/http";
import { previewOrder } from "@/lib/services/orders";

export const POST = signedIn(async (user) => previewOrder(user, { avoid: [] }));
