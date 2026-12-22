"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * A small form that POSTs its fields (plus fixed `body`) as JSON and then refreshes the page, or follows
 * `url` from the response (Stripe Checkout / Portal). Used by settings and the admin console.
 */
export function ApiForm({
  endpoint,
  body = {},
  method = "POST",
  label,
  confirm,
  className = "",
  buttonClass = "btn",
  children,
  numbers = [],
  done,
}: {
  endpoint: string;
  body?: Record<string, unknown>;
  method?: "POST" | "PUT" | "PATCH" | "DELETE";
  label: string;
  confirm?: string;
  className?: string;
  buttonClass?: string;
  children?: React.ReactNode;
  numbers?: string[];
  done?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setMsg({});
    const fields: Record<string, unknown> = Object.fromEntries(new FormData(e.currentTarget));
    for (const n of numbers) if (n in fields) fields[n] === "" ? delete fields[n] : (fields[n] = Number(fields[n]));
    for (const k of Object.keys(fields)) if (fields[k] === "") delete fields[k]; // empty optional fields are "no change"
    try {
      const r = await fetch(endpoint, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fields, ...body }) });
      const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!r.ok) setMsg({ error: j.error ?? `Error ${r.status}` });
      else if (j.url) window.location.assign(j.url);
      else {
        setMsg({ ok: done ?? "✓" });
        router.refresh();
      }
    } catch (err) {
      setMsg({ error: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className={`flex flex-wrap items-center gap-2 ${className}`}>
      {children}
      <button className={buttonClass} disabled={busy}>{busy ? "…" : label}</button>
      {msg.error ? <span role="alert" className="text-sm text-danger">{msg.error}</span> : null}
      {msg.ok ? <span role="status" className="text-sm text-success">{msg.ok}</span> : null}
    </form>
  );
}