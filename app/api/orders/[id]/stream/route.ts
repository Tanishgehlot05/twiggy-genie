import { signedIn } from "@/lib/http";
import { trackOrder } from "@/lib/services/orders";

export const maxDuration = 60;

/** Pushes each status change. Closes before the platform limit, and EventSource reconnects by itself. */
export const GET = signedIn<{ params: Promise<{ id: string }> }>(async (user, req, { params }) => {
  const { id } = await params;
  await trackOrder(user, id); // unknown or someone else's order: fail before streaming starts
  const encoder = new TextEncoder();
  let stopped = false;
  req.signal.addEventListener("abort", () => { stopped = true; });
  const stream = new ReadableStream({
    async start(controller) {
      try {
        let last = "";
        for (const end = Date.now() + 50_000; !stopped && Date.now() < end;) {
          const order = await trackOrder(user, id);
          if (order.status !== last) controller.enqueue(encoder.encode(`data: ${JSON.stringify(order)}\n\n`));
          last = order.status;
          if (last === "DELIVERED" || last === "CANCELLED") break;
          await new Promise((r) => setTimeout(r, 2000));
        }
        controller.close();
      } catch { /* the browser went away */ }
    },
    cancel() { stopped = true; },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" } });
});
