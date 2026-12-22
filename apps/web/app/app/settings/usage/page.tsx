import { requireUser } from "@/lib/server/auth";
import { getDict, getT } from "@/lib/server/i18n";
import { Usage } from "@/components/gen/Usage";

export const dynamic = "force-dynamic";

export default async function UsagePage() {
  await requireUser();
  const { t } = await getT();
  const L = await getDict("usage.", "gen.");
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <h1 className="text-2xl font-bold">{t("usage.title")}</h1>
      <Usage L={L} />
    </div>
  );
}