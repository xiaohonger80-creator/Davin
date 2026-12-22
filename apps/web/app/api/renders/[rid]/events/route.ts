import { guardProject } from "@/lib/server/guard";
import { getRender } from "@/lib/server/renders";

export const dynamic = "force-dynamic";

/** Server-Sent Events: render status every ~0.5 s until it is done or failed. */
export async function GET(req: Request, { params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const first = await getRender(rid);
  if (!first) return new Response("Not found", { status: 404 });
  const g = await guardProject(first.projectId);
  if (g.error) return g.error;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      req.signal.addEventListener("abort", () => (closed = true));
      while (!closed) {
        const r = await getRender(rid);
        if (!r) break;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(r)}\n\n`));
        if (r.status === "done" || r.status === "failed") break;
        await new Promise((ok) => setTimeout(ok, 500));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
