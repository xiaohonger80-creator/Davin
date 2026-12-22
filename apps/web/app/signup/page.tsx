import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { MESSAGES } from "@kvaos/ui";
import { getCurrentUser } from "@/lib/server/auth";
import { getT } from "@/lib/server/i18n";
import { AuthShell } from "@/components/AuthShell";
import { SignupForm } from "@/components/AuthForms";

export const metadata: Metadata = { title: "Sign up free — Davin", alternates: { canonical: "/signup" } };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ template?: string; invite?: string; email?: string }> }) {
  const sp = await searchParams;
  if (await getCurrentUser()) redirect(sp.invite ? `/invite?token=${encodeURIComponent(sp.invite)}` : "/app");
  const { locale, t } = await getT();
  return (
    <AuthShell title={t("auth.signup")} tagline={t("app.tagline")} locale={locale} back="/signup">
      <SignupForm t={MESSAGES[locale]} locale={locale} template={sp.template} invite={sp.invite} email={sp.email} />
    </AuthShell>
  );
}