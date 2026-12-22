import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectForUser, requireUser } from "@/lib/server/auth";
import { getDict, getT } from "@/lib/server/i18n";
import { Variants } from "@/components/gen/Variants";

export const dynamic = "force-dynamic";

/** Variants: sibling versions of the project side by side (hook, CTA, length, shots, music), switch or branch. */
export default async function VariantsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const project = await getProjectForUser(id, user);
  if (!project) notFound();
  const { t } = await getT();
  const L = await getDict("var.");
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <div>
        <Link href={`/app/p/${id}`} className="text-sm text-accent underline">← {project.title}</Link>
        <h1 className="text-2xl font-bold">{t("var.title")}</h1>
      </div>
      <Variants projectId={id} L={L} />
    </div>
  );
}