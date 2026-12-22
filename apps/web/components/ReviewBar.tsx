"use client";

import { useState } from "react";

/** Reviewer mode: the studio is read-only for them; they can approve or ask for changes (no render, no spend). */
export function ReviewBar({ projectId, role, l }: { projectId: string; role: "reviewer" | "viewer"; l: "km" | "en" }) {
  const [note, setNote] = useState("");
  const [state, setState] = useState<string | null>(null);
  const k = (km: string, en: string) => (l === "km" ? km : en);
  const send = async (decision: "approve" | "changes") => {
    setState("…");
    const r = await fetch(`/api/projects/${projectId}/approval`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, note }) });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    setState(r.ok ? (decision === "approve" ? k("✅ បានយល់ព្រម", "✅ Approved") : k("✏️ បានស្នើការកែប្រែ", "✏️ Changes requested")) : (j.error ?? "Error"));
    if (r.ok) setNote("");
  };
  return (
    <div role="region" aria-label={k("របៀបពិនិត្យ", "Review mode")} className="flex flex-wrap items-center gap-2 border-b border-line bg-accent/10 px-4 py-2 text-sm">
      <span className="font-semibold">👁 {role === "reviewer" ? k("របៀបអ្នកពិនិត្យ", "Reviewer mode") : k("មើលតែប៉ុណ្ណោះ", "View only")}</span>
      <span className="text-muted">{k("អ្នកមិនអាចកែ បញ្ចេញ ឬចំណាយក្រេឌីតទេ។", "You can't edit, render or spend credits.")}</span>
      {role === "reviewer" ? (
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} className="input w-56 py-1" placeholder={k("កំណត់ចំណាំ (ស្រេចចិត្ត)", "Note (optional)")} aria-label={k("កំណត់ចំណាំ", "Note")} />
          <button onClick={() => send("changes")} className="btn px-3 py-1">{k("ស្នើកែ", "Request changes")}</button>
          <button onClick={() => send("approve")} className="btn btn-primary px-3 py-1">{k("យល់ព្រម", "Approve")}</button>
          {state ? <span role="status">{state}</span> : null}
        </span>
      ) : null}
    </div>
  );
}
