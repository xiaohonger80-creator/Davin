import { desc, eq, getDb, tables } from "@kvaos/db";
import { describeLesson, learningStats, type LessonStructure } from "@kvaos/agent";
import { AdminAction } from "@/components/admin/AdminAction";

export const dynamic = "force-dynamic";

/** Davin learning: lessons by source, and the shared pool (structure only) with a hide switch. */
export default async function AdminLessons() {
  const stats = await learningStats();
  const db = await getDb();
  const shared = await db.select().from(tables.lessons).where(eq(tables.lessons.shared, true)).orderBy(desc(tables.lessons.score)).limit(100);
  return (
    <>
      <h1 className="text-2xl font-bold">Davin learning</h1>
      <p className="max-w-3xl text-sm text-muted">
        One lesson per finished video: how it was built and how well it did. Sources are Davin, people editing by hand, and outside AI agents that build
        videos through MCP (Claude, ChatGPT, Gemini…). Workspaces share only when their owner opts in, and other workspaces then see structure only. Turn
        all learning off with the <code>learning</code> flag.
      </p>
      <table className="w-full text-left text-sm">
        <thead><tr className="border-b border-line text-muted"><th className="py-2">Source</th><th>Lessons</th><th>Avg score</th><th>Shared</th></tr></thead>
        <tbody>
          {Object.entries(stats).sort((a, b) => b[1].n - a[1].n).map(([s, v]) => (
            <tr key={s} className="border-b border-line/60" data-source={s}><td className="py-2">{s}</td><td>{v.n}</td><td>{v.avgScore.toFixed(1)}</td><td>{v.shared}</td></tr>
          ))}
        </tbody>
      </table>
      <h2 className="text-lg font-bold">Shared pool</h2>
      {shared.length === 0 ? <p className="text-sm text-muted">No workspace shares lessons yet.</p> : (
        <ul className="space-y-2">
          {shared.map((l) => (
            <li key={l.id} className="card flex flex-wrap items-start justify-between gap-2 p-3 text-sm" data-lesson={l.id}>
              <div className="min-w-0 flex-1">
                <p><b>{l.source}</b> · score {l.score.toFixed(1)} · used {l.uses}× · {l.hidden ? <span className="text-danger">hidden</span> : <span className="text-success">visible</span>}</p>
                <p className="text-xs text-muted">{describeLesson(l.structure as LessonStructure)}</p>
              </div>
              <AdminAction body={{ action: "hide_lesson", lessonId: l.id, hidden: l.hidden ? "no" : "yes" }} label={l.hidden ? "Show" : "Hide"} danger={!l.hidden} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
