import { redirect } from "next/navigation";
import { templateById } from "@kvaos/shared";
import { startTemplate } from "@/app/actions";
import { getCurrentUser } from "@/lib/server/auth";
import { getLocale } from "@/lib/server/i18n";
import { AuthShell } from "@/components/AuthShell";

export const metadata = { robots: { index: false } };

/** "Use this template": signed-out visitors sign up first (the template is carried along), others confirm. */
export default async function Start({ searchParams }: { searchParams: Promise<{ template?: string; error?: string }> }) {
  const { template = "", error } = await searchParams;
  const t = templateById(template);
  const user = await getCurrentUser();
  if (!user) redirect(`/signup${t ? `?template=${t.id}` : ""}`);
  if (!t) redirect("/app");
  const l = await getLocale();
  return (
    <AuthShell title={t.title[l]} tagline={t.description[l]} locale={l} back={`/start?template=${t.id}`}>
      <form action={startTemplate} className="space-y-4">
        <input type="hidden" name="template" value={t.id} />
        <input type="hidden" name="guided" value="1" />
        <label className="block space-y-1">
          <span className="text-sm text-muted">{l === "km" ? "ចំណងជើងវីដេអូ" : "Video title"}</span>
          <input name="title" className="input" maxLength={120} placeholder={t.title[l]} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-muted">{l === "km" ? "ឈ្មោះហាង ឬម៉ាក (ស្រេចចិត្ត)" : "Shop or brand name (optional)"}</span>
          <input name="brand" className="input" maxLength={80} />
        </label>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        <button className="btn btn-primary w-full">{l === "km" ? "បង្កើតវីដេអូ" : "Create the video"}</button>
      </form>
    </AuthShell>
  );
}