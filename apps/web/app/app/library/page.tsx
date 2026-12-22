import { requireUser } from "@/lib/server/auth";
import { getDict, getT } from "@/lib/server/i18n";
import { Library } from "@/components/gen/Library";

export const dynamic = "force-dynamic";

export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  await requireUser();
  const { t } = await getT();
  const L = await getDict("lib.", "gen.");
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <h1 className="text-2xl font-bold">{t("lib.title")}</h1>
      <Library L={L} initialType={(await searchParams).type} />
    </div>
  );
}