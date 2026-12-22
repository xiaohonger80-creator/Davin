import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openShare } from "@kvaos/agent";
import { ReportButton } from "@/components/ui/ReportButton";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ sid: string }> }): Promise<Metadata> {
  const { sid } = await params;
  const o = await openShare(sid, "watch");
  return { title: o?.project.title ?? "Video", robots: { index: false } };
}

/** Public watch page, only while the owner keeps it turned on. */
export default async function WatchPage({ params }: { params: Promise<{ sid: string }> }) {
  const { sid } = await params;
  const o = await openShare(sid, "watch");
  if (!o) notFound();
  const v = (o.render.probe as { video?: { width: number; height: number } } | null)?.video;
  const portrait = v ? v.height > v.width : false;
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col items-center gap-4 p-4">
      <h1 className="self-start text-xl font-bold">{o.project.title}</h1>
      <video className={`w-full rounded-xl bg-black ${portrait ? "max-h-[85vh] w-auto" : ""}`} src={`/api/s/${sid}/video`} controls playsInline preload="metadata" />
      <div className="flex w-full items-center justify-between gap-3 text-xs text-muted">
        <span>Made with Davin · AI-generated content may be included</span>
        <ReportButton shareId={sid} />
      </div>
    </main>
  );
}
