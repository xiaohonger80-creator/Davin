"use client";

import Link from "next/link";
import { useActionState } from "react";
import { login, requestMagicLink, signup, type FormState } from "@/app/actions";
import type { MessageKey } from "@kvaos/ui";

type T = Record<MessageKey, string>;

const Field = ({ label, ...rest }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className="block space-y-1">
    <span className="text-sm text-muted">{label}</span>
    <input className="input" {...rest} />
  </label>
);

const Message = ({ state }: { state: FormState }) =>
  state?.error ? (
    <p role="alert" className="text-sm text-danger">{state.error}</p>
  ) : state?.ok ? (
    <p role="status" className="text-sm text-success">{state.ok}</p>
  ) : null;

export function LoginForm({ t, next }: { t: T; next?: string }) {
  const [state, action, pending] = useActionState(login, undefined);
  const [magic, magicAction, magicPending] = useActionState(requestMagicLink, undefined);
  return (
    <div className="space-y-6">
      <form action={action} className="space-y-4">
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <Field label={t["auth.email"]} name="email" type="email" autoComplete="email" required />
        <Field label={t["auth.password"]} name="password" type="password" autoComplete="current-password" required />
        <Message state={state} />
        <button className="btn btn-primary w-full" disabled={pending}>{t["auth.login"]}</button>
      </form>
      <form action={magicAction} className="space-y-2 border-t border-line pt-4">
        <Field label={t["auth.email"]} name="email" type="email" autoComplete="email" required />
        <Message state={magic} />
        <button className="btn w-full" disabled={magicPending}>{t["auth.magicLink"]}</button>
      </form>
      <p className="text-sm text-muted">
        {t["auth.noAccount"]} <Link className="text-accent underline" href="/signup">{t["auth.signup"]}</Link>
      </p>
    </div>
  );
}

export function SignupForm({ t, template, invite, email, locale }: { t: T; template?: string; invite?: string; email?: string; locale: "km" | "en" }) {
  const [state, action, pending] = useActionState(signup, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label={t["auth.name"]} name="name" autoComplete="name" required />
      {template ? <input type="hidden" name="template" value={template} /> : null}
      {invite ? <input type="hidden" name="invite" value={invite} /> : null}
      <Field label={t["auth.email"]} name="email" type="email" autoComplete="email" defaultValue={email} required />
      <Field label={t["auth.password"]} name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required />
      <label className="flex items-start gap-2 text-sm text-muted">
        <input type="checkbox" name="terms" required className="mt-1" />
        <span>
          {locale === "km" ? "ខ្ញុំយល់ព្រមនឹង " : "I agree to the "}
          <Link className="text-accent underline" href="/legal/terms" target="_blank">{locale === "km" ? "លក្ខខណ្ឌប្រើប្រាស់" : "Terms"}</Link>
          {locale === "km" ? " និង " : " and "}
          <Link className="text-accent underline" href="/legal/privacy" target="_blank">{locale === "km" ? "គោលការណ៍ឯកជនភាព" : "Privacy Policy"}</Link>
        </span>
      </label>
      <Message state={state} />
      <button className="btn btn-primary w-full" disabled={pending}>{t["auth.signup"]}</button>
      <p className="text-xs text-muted">{locale === "km" ? "ឥតគិតថ្លៃ • មិនត្រូវការកាត • ៣០០ ក្រេឌីតដំបូង" : "Free • no card needed • 300 starter credits"}</p>
      <p className="text-sm text-muted">
        {t["auth.haveAccount"]} <Link className="text-accent underline" href="/login">{t["auth.login"]}</Link>
      </p>
    </form>
  );
}
