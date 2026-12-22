import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openShare } from "@kvaos/agent";
import { getDict } from "@/lib/server/i18n";
import { Review } from "@/components/gen/Review";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Review", robots: { index: false } };

/** Review link: watch, comment on an exact frame, approve or request changes. No account needed. */
export default async function ReviewPage({ params }: { params: Promise<{ sid: string }> }) {
  const { sid } = await params;
  const o = await openShare(sid, "review");
  if (!o) notFound();
  const L = await getDict("review.");
  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4">
      <h1 className="text-xl font-bold">{L["review.title"]}: {o.project.title}</h1>
      <Review sid={sid} L={L} />
    </main>
  );
}
