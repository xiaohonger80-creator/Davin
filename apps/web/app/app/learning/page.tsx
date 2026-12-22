import { can } from "@kvaos/shared";
import { describeLesson, listLessons, type LessonStructure } from "@kvaos/agent";
import { requireUser } from "@/lib/server/auth";
import { db, eq, tables } from "@/lib/server/db";
import { getT } from "@/lib/server/i18n";
import { ApiForm } from "@/components/ui/ApiForm";

export const dynamic = "force-dynamic";

const SOURCE: Record<string, { km: string; en: string; icon: string }> = {
  davin: { km: "Davin", en: "Davin", icon: "✦" },
  user: { km: "អ្នក (កែដោយដៃ)", en: "You (by hand)", icon: "✋" },
  template: { km: "គំរូ", en: "Template", icon: "▦" },
  claude: { km: "Claude", en: "Claude", icon: "◆" },
  chatgpt: { km: "ChatGPT", en: "ChatGPT", icon: "◆" },
  gemini: { km: "Gemini", en: "Gemini", icon: "◆" },
  groq: { km: "Groq", en: "Groq", icon: "◆" },
  cursor: { km: "Cursor", en: "Cursor", icon: "◆" },
  agent: { km: "AI agent ផ្សេងទៀត", en: "Other AI agent", icon: "◆" },
};

/** What Davin learned: one lesson per finished video, who built it, how well it did; plus the sharing opt-in. */
export default async function LearningPage() {
  const user = await requireUser();
  const { locale } = await getT();
  const k = (km: string, en: string) => (locale === "km" ? km : en);
  const lessons = await listLessons(user.workspaceId);
  const [ws] = await (await db()).select({ share: tables.workspaces.shareLessons }).from(tables.workspaces).where(eq(tables.workspaces.id, user.workspaceId));
  const mayShare = can(user.role, "settings");
  const bySource = lessons.reduce<Record<string, number>>((m, l) => ((m[l.source] = (m[l.source] ?? 0) + 1), m), {});
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">{k("អ្វីដែល Davin បានរៀន", "What Davin learned")}</h1>
        <p className="max-w-3xl text-sm text-muted">
          {k(
            "រាល់ពេលវីដេអូមួយ render រួច Davin កត់ត្រាថាវាត្រូវបានធ្វើយ៉ាងដូចម្ដេច (ទម្រង់ ល្បឿន អក្សររត់ hook ចលនា សំឡេង ពណ៌) និងថាវាទទួលបានផលល្អប៉ុណ្ណា (QC ការចែកចាយ ការយល់ព្រមពីអតិថិជន)។ វីដេអូដែល AI agent ផ្សេងៗ ដូចជា Claude, ChatGPT ឬ Gemini បង្កើតតាមរយៈ MCP ក៏ត្រូវបានរៀនដែរ។ Davin ប្រើមេរៀនល្អៗពេលរៀបចំវីដេអូថ្មី។ នេះមិនមែនជាការ train ម៉ូដែលទេ។",
            "Each time a video finishes rendering, Davin records how it was built (format, pacing, captions, hook, motion, audio, colours) and how well it did (QC, delivery, client approval). Videos that outside AI agents such as Claude, ChatGPT or Gemini build through MCP are learned from too. Davin reuses the best lessons when it plans a new video. No model is trained.",
          )}
        </p>
        {lessons.length ? (
          <p className="flex flex-wrap gap-2 text-xs">
            {Object.entries(bySource).map(([s, n]) => (
              <span key={s} className="rounded-full border border-line px-2 py-0.5">{SOURCE[s]?.icon} {SOURCE[s]?.[locale === "km" ? "km" : "en"] ?? s}: {n}</span>
            ))}
          </p>
        ) : null}
      </header>

      <section className="card space-y-2 p-4" data-testid="lessons-sharing">
        <h2 className="font-bold">{k("ចែករំលែកដើម្បីជួយ Davin ឲ្យកាន់តែឆ្លាត", "Share to make Davin smarter for everyone")}</h2>
        <p className="text-sm text-muted">
          {k(
            "បើបើក Davin នៅក្នុង workspace ផ្សេងទៀតអាចរៀនពី រចនាសម្ព័ន្ធ វីដេអូរបស់អ្នកបាន (ពេលវេលា ប្លង់ ចលនា ពណ៌)។ ចំណងជើង អក្សរ សំឡេង រូបភាព និងវីដេអូរបស់អ្នក មិនត្រូវបានចែករំលែកឡើយ។",
            "When on, Davin in other workspaces can learn from the structure of your videos (timing, layout, motion, colours). Your titles, texts, voice, images and footage are never shared.",
          )}
        </p>
        <p className="text-sm">{k("ស្ថានភាព៖ ", "Status: ")}<b>{ws?.share ? k("កំពុងចែករំលែក", "Sharing") : k("មិនចែករំលែក (លំនាំដើម)", "Not sharing (default)")}</b></p>
        {mayShare ? (
          <ApiForm endpoint="/api/lessons" body={{ action: "share", enabled: ws?.share ? "off" : "on" }} label={ws?.share ? k("ឈប់ចែករំលែក", "Stop sharing") : k("បើកការចែករំលែក", "Turn sharing on")} />
        ) : (
          <p className="text-xs text-muted">{k("មានតែម្ចាស់ ឬអ្នកគ្រប់គ្រងប៉ុណ្ណោះដែលអាចប្ដូរបាន។", "Only the owner or an admin can change this.")}</p>
        )}
      </section>

      {lessons.length === 0 ? (
        <p className="text-muted">{k("មិនទាន់មានមេរៀនទេ។ Render វីដេអូមួយ ហើយ Davin នឹងចាប់ផ្ដើមរៀន។", "No lessons yet. Render a video and Davin starts learning.")}</p>
      ) : (
        <ul className="space-y-2" data-testid="lessons-list">
          {lessons.map((l) => {
            const s = SOURCE[l.source] ?? SOURCE.agent!;
            return (
              <li key={l.id} className="card flex flex-wrap items-start justify-between gap-3 p-4" data-lesson={l.id} data-source={l.source}>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold">{l.topic || k("(គ្មានចំណងជើង)", "(untitled)")}</p>
                  <p className="text-xs text-muted">
                    {s.icon} {k("បង្កើតដោយ", "Built by")} <b>{s[locale === "km" ? "km" : "en"]}</b>
                    {l.client ? <> · <code>{l.client}</code></> : null} · {k("ពិន្ទុ", "score")} <b>{Math.round(l.score * 10) / 10}</b> · {k("បានប្រើ", "used")} {l.uses}×
                  </p>
                  <p className="text-xs">{describeLesson(l.structure as LessonStructure)}</p>
                </div>
                <ApiForm endpoint="/api/lessons" body={{ action: "forget", id: l.id }} label={k("បំភ្លេច", "Forget")} buttonClass="btn px-2 py-1 text-xs" />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
