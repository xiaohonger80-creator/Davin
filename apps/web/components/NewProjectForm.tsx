"use client";

import { useActionState } from "react";
import { newProject } from "@/app/actions";
import type { MessageKey } from "@kvaos/ui";

export function NewProjectForm({ t }: { t: Record<MessageKey, string> }) {
  const [state, action, pending] = useActionState(newProject, undefined);
  return (
    <form action={action} className="card flex flex-wrap items-center gap-3 p-4">
      <label className="min-w-60 flex-1">
        <span className="sr-only">{t["projects.titlePlaceholder"]}</span>
        <input className="input" name="title" placeholder={t["projects.titlePlaceholder"]} required maxLength={120} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="demo" defaultChecked /> {t["projects.withDemo"]}
      </label>
      <button className="btn btn-primary" disabled={pending}>
        {pending ? t["state.loading"] : `+ ${t["projects.create"]}`}
      </button>
      {state?.error ? <p role="alert" className="w-full text-sm text-danger">{state.error}</p> : null}
    </form>
  );
}
