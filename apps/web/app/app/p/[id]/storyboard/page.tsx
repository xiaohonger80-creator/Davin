import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectForUser, requireUser } from "@/lib/server/auth";
import { getDict, getT } from "@/lib/server/i18n";
import { Storyboard } from "@/components/gen/Storyboard";

export const dynamic = "force-dynamic";

/** Storyboard: one card per shot (key frame, camera move, duration, dialogue, model, cost, face match). */
export default async function StoryboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const project = await getProjectForUser(id, user);
  if (!project) notFound();
  const { locale, t } = await getT();
  const L = await getDict("gen.", "sb.", "lib.consent");
  return (
    <div className="mx-auto max-w-7xl space-y-4 p-6">
      <div>
        <Link href={`/app/p/${id}`} className="text-sm text-accent underline">← {project.title}</Link>
        <h1 className="text-2xl font-bold">{t("sb.title")}</h1>
      </div>
      <Storyboard projectId={id} L={L} locale={locale} />
    </div>
  );
}