import { signedIn } from "@/lib/http";
import { cancelOrder, trackOrder } from "@/lib/services/orders";

type Ctx = { params: Promise<{ id: string }> };
export const GET = signedIn<Ctx>(async (user, _req, { params }) => trackOrder(user, (await params).id));
export const DELETE = signedIn<Ctx>(async (user, _req, { params }) => cancelOrder(user, (await params).id));
