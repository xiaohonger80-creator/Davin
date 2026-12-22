import Link from "next/link";
import { notFound } from "next/navigation";
import { checkHashes, listClaims, listSources } from "@kvaos/agent";
import { getProjectForUser, requireUser } from "@/lib/server/auth";
import { getT } from "@/lib/server/i18n";

export const dynamic = "force-dynamic";

const statusColor: Record<string, string> = { verified: "text-success", "single-source": "text-warning", conflicting: "text-warning", unverified: "text-danger" };

/** Evidence Pack: every downloaded source (tier, date, hash, file) and every claim with its exact quotes. */
export default async function EvidencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const project = await getProjectForUser(id, user);
  if (!project) notFound();
  const { t } = await getT();
  const [sources, claims, badHashes] = await Promise.all([listSources(id), listClaims(id), checkHashes(id)]);
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/app/p/${id}`} className="text-sm text-accent underline">← {project.title}</Link>
          <h1 className="text-2xl font-bold">{t("evidence.title")}</h1>
        </div>
        {sources.length ? <a className="btn btn-primary" href={`/api/projects/${id}/evidence?export`}>⬇ {t("evidence.export")}</a> : null}
      </div>

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">{t("evidence.sources")} ({sources.length})</h2>
        {!sources.length ? <p className="text-muted">{t("evidence.none")}</p> : null}
        <ul className="space-y-2">
          {sources.map((s) => (
            <li key={s.id} className="rounded-lg bg-surface-2 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{s.id} · {s.title}</span>
                <span className="rounded bg-bg px-2 py-0.5 text-xs">Tier {s.tier}</span>
              </div>
              <div className="text-xs text-muted">
                {s.publisher}{s.publishedAt ? ` · ${s.publishedAt}` : ""} · {s.fileType} · {(s.bytes / 1024).toFixed(0)} KB · retrieved {s.retrievedAt.toISOString().slice(0, 10)}
              </div>
              <div className="break-all text-xs text-muted">{s.finalUrl}</div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <code className={badHashes.includes(s.id) ? "text-danger" : "text-muted"}>SHA-256 {s.sha256.slice(0, 16)}… {badHashes.includes(s.id) ? "✖ changed" : "✔"}</code>
                <a className="underline" href={`/api/projects/${id}/evidence/${s.id}`}>file</a>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">{t("evidence.claims")} ({claims.length})</h2>
        <ul className="space-y-2">
          {claims.map((c) => (
            <li key={c.id} className="rounded-lg bg-surface-2 p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <span>{c.id} · {c.text}</span>
                <span className={statusColor[c.status] ?? ""}>{c.status}</span>
              </div>
              {c.quotes.map((q, i) => (
                <blockquote key={i} className="mt-1 border-l-2 border-accent pl-2 text-xs text-muted">“{q.quote}” — {q.sourceId}, {q.location}</blockquote>
              ))}
              {c.note ? <p className="mt-1 text-xs text-muted">{c.note}</p> : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
