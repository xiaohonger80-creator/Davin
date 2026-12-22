import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectForUser, requireUser } from "@/lib/server/auth";
import { getDict, getT } from "@/lib/server/i18n";
import { Export } from "@/components/gen/Export";

export const dynamic = "force-dynamic";

/** Export: render tiers with time/size estimates, finished renders, delivery packages, review and watch links. */
export default async function ExportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const project = await getProjectForUser(id, user);
  if (!project) notFound();
  const { t } = await getT();
  const L = await getDict("export.");
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <div>
        <Link href={`/app/p/${id}`} className="text-sm text-accent underline">← {project.title}</Link>
        <h1 className="text-2xl font-bold">{t("export.title")}</h1>
      </div>
      <Export projectId={id} L={L} canRender={user.verified} />
    </div>
  );
}
