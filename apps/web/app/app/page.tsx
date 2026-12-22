import Link from "next/link";
import { MESSAGES } from "@kvaos/ui";
import { requireUser } from "@/lib/server/auth";
import { getT } from "@/lib/server/i18n";
import { listProjects } from "@/lib/server/projects";
import { NewProjectForm } from "@/components/NewProjectForm";

export const dynamic = "force-dynamic";

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const sp = await searchParams;
  const projects = await listProjects(user.workspaceId);
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      {sp.verified ? <p role="status" className="card p-3 text-success">{t("auth.verified")}</p> : null}
      {sp.welcome ? <p role="status" className="card p-3 text-accent">{t("auth.checkEmail")}</p> : null}
      <div className="flex items-end justify-between gap-4">
        <h1 className="text-2xl font-bold">{t("projects.title")}</h1>
      </div>
      <NewProjectForm t={MESSAGES[locale]} />
      {projects.length === 0 ? (
        <div className="card p-10 text-center text-muted">{t("projects.empty")}</div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <li key={p.id}>
              <Link href={`/app/p/${p.id}`} className="card block space-y-2 p-4 hover:border-accent">
                <div className="aspect-video rounded-lg bg-gradient-to-br from-[#0B1026] via-[#1A1446] to-[#3A1650]" />
                <div className="font-semibold">{p.title}</div>
                <div className="text-xs text-muted">{p.aspect} · {p.fps} fps · {p.updatedAt.toLocaleString()}</div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
