import { headers } from "next/headers";
import { requireUser } from "@/lib/server/auth";
import { getDict, getT } from "@/lib/server/i18n";
import { AccountSettings } from "@/components/AccountSettings";

export const dynamic = "force-dynamic";

export default async function AccountSettingsPage() {
  await requireUser();
  const { t } = await getT();
  const L = await getDict("acct.");
  const h = await headers();
  const origin = process.env.KVAOS_APP_URL ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost:3000"}`;
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-2xl font-bold">{t("nav.settings")}</h1>
      <AccountSettings L={L} origin={origin} />
    </div>
  );
}
