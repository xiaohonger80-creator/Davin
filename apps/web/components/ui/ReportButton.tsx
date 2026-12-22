"use client";

import { useState } from "react";

const REASONS = [
  ["impersonation", "ក្លែងខ្លួន / Impersonation"],
  ["no_consent", "គ្មានការយល់ព្រម / No consent"],
  ["copyright", "សិទ្ធិអ្នកនិពន្ធ / Copyright"],
  ["sexual", "ផ្លូវភេទ / Sexual"],
  ["violence", "អំពើហិង្សា / Violence"],
  ["hate", "ការស្អប់ / Hate"],
  ["spam", "សារឥតបានការ / Spam"],
  ["other", "ផ្សេងៗ / Other"],
] as const;

/** Public "Report" on watch and review pages → admin moderation queue. */
export function ReportButton({ shareId }: { shareId: string }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle");
  if (state === "done") return <p role="status" className="text-sm text-success">អរគុណ! យើងនឹងពិនិត្យ។ / Thanks, we will review it.</p>;
  if (!open) return <button onClick={() => setOpen(true)} className="text-sm text-muted underline">⚑ រាយការណ៍ / Report</button>;
  return (
    <form
      className="card w-full max-w-md space-y-2 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setState("busy");
        const f = Object.fromEntries(new FormData(e.currentTarget));
        const r = await fetch("/api/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shareId, ...f }) });
        setState(r.ok ? "done" : ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Error");
      }}
    >
      <label className="block space-y-1 text-sm">
        <span className="text-muted">មូលហេតុ / Reason</span>
        <select name="reason" className="input" required>{REASONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-muted">ព័ត៌មានលម្អិត / Details</span>
        <textarea name="detail" className="input min-h-20" maxLength={2000} />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-muted">អ៊ីមែលទំនាក់ទំនង (ស្រេចចិត្ត) / Contact email (optional)</span>
        <input name="contact" type="email" className="input" maxLength={200} />
      </label>
      {state !== "idle" && state !== "busy" ? <p role="alert" className="text-sm text-danger">{state}</p> : null}
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={state === "busy"}>ផ្ញើ / Send</button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>បោះបង់ / Cancel</button>
      </div>
    </form>
  );
}