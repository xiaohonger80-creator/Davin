import Link from "next/link";
import { LanguageToggle } from "./LanguageToggle";

export function AuthShell({ title, tagline, locale, back, children }: { title: string; tagline: string; locale: "km" | "en"; back: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="text-lg font-bold">
            <span className="bg-gradient-to-r from-accent via-primary to-pink-400 bg-clip-text text-transparent">Davin</span>
          </Link>
          <LanguageToggle locale={locale} back={back} />
        </div>
        <div className="card space-y-5 p-6">
          <div>
            <h1 className="text-2xl font-bold">{title}</h1>
            <p className="text-sm text-muted">{tagline}</p>
          </div>
          {children}
        </div>
        {process.env.NODE_ENV !== "production" ? (
          <p className="text-center text-xs text-muted">
            <Link className="underline" href="/dev/mailbox">/dev/mailbox</Link>
          </p>
        ) : null}
      </div>
    </main>
  );
}
