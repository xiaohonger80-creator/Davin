import { notFound } from "next/navigation";
import { MESSAGES } from "@kvaos/ui";
import { can, makeDemoComposition, type CompositionDoc } from "@kvaos/shared";
import { getProjectForUser, requireUser } from "@/lib/server/auth";
import { getT } from "@/lib/server/i18n";
import { latestComposition } from "@/lib/server/projects";
import { Studio } from "@/components/Studio";
import { ReviewBar } from "@/components/ReviewBar";

export const dynamic = "force-dynamic";

const emptyDoc = (id: string, title: string): CompositionDoc =>
  makeDemoComposition({
    id,
    title,
    durationSec: 5,
    tracks: [{ id: "bg", name: "Background", layers: [{ id: "L01_bg", name: "Background", type: "gradient", startSec: 0, durationSec: 5, props: { colors: ["#0B1026", "#1A1446"], angle: 135, drift: true } }] }],
    audio: [],
  });

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ guided?: string }> }) {
  const { id } = await params;
  const { guided } = await searchParams;
  const user = await requireUser();
  const project = await getProjectForUser(id, user);
  if (!project) notFound();
  // A project Davin is still planning has no composition yet: open it with an empty background.
  const comp = (await latestComposition(id)) ?? { version: 0, doc: emptyDoc(id, project.title) };
  const { locale } = await getT();
  const readOnly = project.role === "reviewer" || project.role === "viewer";
  const studio = (
    <Studio
      projectId={id}
      title={project.title}
      initialDoc={comp.doc as CompositionDoc}
      initialVersion={comp.version}
      canRender={user.verified && can(project.role, "spend") && !user.workspaceSuspended}
      t={MESSAGES[locale]}
      locale={locale}
    />
  );
  if (!readOnly && guided !== "1") return studio;
  return (
    <div className="flex h-full flex-col">
      {readOnly ? <ReviewBar projectId={id} role={project.role as "reviewer" | "viewer"} l={locale} /> : null}
      {guided === "1" && !readOnly ? (
        <p role="status" className="border-b border-line bg-primary/10 px-4 py-2 text-sm">
          {locale === "km"
            ? "🎉 គម្រោងរបស់អ្នករួចរាល់! ប្ដូរអក្សរ ឬពណ៌បើចង់ ហើយចុច «បញ្ចេញ» → «សេចក្ដីព្រាង» (ឥតគិតថ្លៃ) ដើម្បីបានវីដេអូដំបូង។"
            : "🎉 Your project is ready! Change the text or colours if you like, then press Render → Draft (free) to get your first video."}
          {!user.verified ? (locale === "km" ? " សូមបញ្ជាក់អ៊ីមែលរបស់អ្នកមុនសិន។" : " Verify your email first.") : null}
        </p>
      ) : null}
      <div className="min-h-0 flex-1">{studio}</div>
    </div>
  );
}
