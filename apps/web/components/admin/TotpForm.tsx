"use client";

import { useActionState } from "react";
import { verifyTotpAction } from "@/app/actions";

export function TotpForm() {
  const [state, action, pending] = useActionState(verifyTotpAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required className="input text-center text-2xl tracking-[0.5em]" aria-label="6-digit code" />
      {state?.error ? <p role="alert" className="text-sm text-danger">{state.error}</p> : null}
      <button className="btn btn-primary w-full" disabled={pending}>Verify / ផ្ទៀងផ្ទាត់</button>
    </form>
  );
}
