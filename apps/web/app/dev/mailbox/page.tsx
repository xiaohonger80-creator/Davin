import { notFound } from "next/navigation";
import { db, tables, desc } from "@/lib/server/db";
import { getT } from "@/lib/server/i18n";

export const dynamic = "force-dynamic";

/** Local stand-in for Mailpit. Disabled in production builds. */
export default async function DevMailbox() {
  // Production builds hide it unless the local outbox is explicitly allowed (local E2E runs only).
  if (process.env.NODE_ENV === "production" && process.env.KVAOS_ALLOW_OUTBOX !== "1") notFound();
  const { t } = await getT();
  const mails = await (await db()).select().from(tables.devEmails).orderBy(desc(tables.devEmails.createdAt)).limit(50);
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-2xl font-bold">{t("auth.devMailbox")}</h1>
      {mails.length === 0 ? <p className="text-muted">—</p> : null}
      <ul className="space-y-3">
        {mails.map((m) => (
          <li key={m.id} className="card space-y-1 p-4">
            <div className="text-sm text-muted">{m.createdAt.toLocaleString()} → {m.to}</div>
            <div className="font-semibold">{m.subject}</div>
            {/* The body is the plain-text email; its links are shown as clickable links. */}
            <p className="whitespace-pre-wrap break-all text-sm">
              {m.body.split(/(https?:\/\/[^\s<>"]+)/g).map((part, i) =>
                /^https?:\/\//.test(part) ? <a key={i} className="text-accent underline" href={part}>{part}</a> : part,
              )}
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}
