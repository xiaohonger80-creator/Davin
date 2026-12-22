"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageKey } from "@kvaos/ui";

type T = Record<MessageKey, string>;
type Msg = { id: string; role: string; kind: string; body: Record<string, unknown>; createdAt: string };
type PlanNode = { id: string; agent: string; task: string; inputs?: string[] };
type PlanBody = { planId: string; status: string; plan: { summary_km: string; summary_en: string; recipe: string[]; deliverables: Array<{ aspect: string; durationSec: number; platform: string }>; nodes: PlanNode[]; assumptions: string[] } };
type State = { ready: boolean; running: boolean; status: string | null; cost: number; autonomy: string; messages: Msg[]; plans: Array<{ id: string; status: string }> };

/** Davin's chat: streaming-style status lines, plan approval card, delivery card. Polls while Davin works. */
export function DavinChat({ projectId, t, onActivity, getContext, headVersion, onUndo }: { projectId: string; t: T; onActivity: () => void; getContext?: () => string; headVersion?: number; onUndo?: () => void }) {
  const [state, setState] = useState<State | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const seen = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/projects/${projectId}/davin`, { cache: "no-store" });
    if (!r.ok) return;
    const s = (await r.json()) as State;
    setState(s);
    if (s.messages.length !== seen.current) {
      if (seen.current && s.messages.slice(seen.current).some((m) => m.kind === "status" || m.kind === "delivery" || m.kind === "edit")) onActivity();
      seen.current = s.messages.length;
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: "end" }));
    }
  }, [projectId, onActivity]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!state?.running && !sending) return;
    const h = setInterval(load, 1500);
    return () => clearInterval(h);
  }, [state?.running, sending, load]);

  const send = async () => {
    if (!text.trim()) return;
    setSending(true);
    setError(null);
    const r = await fetch(`/api/projects/${projectId}/davin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: getContext ? `${text}\n\n${getContext()}` : text }) });
    if (r.ok) setText("");
    else setError((await r.json()).error);
    await load();
    setSending(false);
  };

  const approve = async (planId: string) => {
    setError(null);
    const r = await fetch(`/api/projects/${projectId}/plans/${planId}/approve`, { method: "POST" });
    if (!r.ok) setError((await r.json()).error);
    await load();
  };

  const setAutonomy = async (autonomy: string) => {
    await fetch(`/api/projects/${projectId}/davin`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ autonomy }) });
    await load();
  };

  const planStatus = (id: string) => state?.plans.find((p) => p.id === id)?.status;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-xs">
        <label className="flex items-center gap-1 text-muted">
          {t["davin.autonomy"]}
          <select className="rounded bg-surface-2 px-1 py-0.5 text-fg" value={state?.autonomy ?? "L2"} onChange={(e) => setAutonomy(e.target.value)}>
            <option value="L1">L1</option>
            <option value="L2">L2</option>
            <option value="L3">L3</option>
          </select>
        </label>
        <Link className="text-accent underline" href={`/app/p/${projectId}/evidence`}>{t["davin.evidence"]}</Link>
        <span className="text-muted">{state ? `$${state.cost.toFixed(2)}` : ""}</span>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-3 text-sm" aria-live="polite">
        {!state?.ready ? <p role="alert" className="rounded-lg bg-warning/10 p-3 text-warning">{t["davin.notReady"]}</p> : null}
        {state && !state.messages.length ? (
          <div className="flex gap-2" data-testid="davin-welcome">
            <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-accent to-primary text-sm font-bold text-white">D</span>
            <div className="space-y-2 rounded-2xl rounded-tl-sm bg-surface-2 p-3">
              <p className="font-semibold">{t["davin.welcomeTitle"]}</p>
              <p className="text-muted">{t["davin.welcome"]}</p>
              <p className="text-xs text-muted">{t["davin.try"]}</p>
              <div className="flex flex-col gap-1">
                {(["davin.example1", "davin.example2", "davin.example3"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="rounded-lg border border-line px-2 py-1 text-left text-xs hover:border-accent disabled:opacity-50"
                    disabled={!state.ready}
                    onClick={() => {
                      setText(t[k]);
                      requestAnimationFrame(() => inputRef.current?.focus());
                    }}
                  >
                    {t[k]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
        {state?.messages.map((m) => {
          if (m.kind === "status") return <p key={m.id} className="text-xs text-muted">{String(m.body.text)}</p>;
          if (m.kind === "error") return <p key={m.id} role="alert" className="rounded-lg bg-danger/10 p-2 text-danger">⚠ {String(m.body.text)}</p>;
          if (m.kind === "plan") {
            const b = m.body as unknown as PlanBody;
            const st = planStatus(b.planId) ?? b.status;
            return (
              <div key={m.id} className="space-y-2 rounded-lg border border-accent/40 bg-surface-2 p-3">
                <div className="font-semibold">🗺️ {t["davin.plan"]}</div>
                <p>{b.plan.summary_km}</p>
                <p className="text-muted">{b.plan.summary_en}</p>
                <p className="text-xs text-muted">{b.plan.recipe.join(" + ")} · {b.plan.deliverables.map((d) => `${d.aspect} ${d.durationSec}s ${d.platform}`).join(", ")}</p>
                <ol className="list-decimal space-y-0.5 pl-5 text-xs">
                  {b.plan.nodes.map((n) => <li key={n.id}><span className="text-accent">{n.agent}</span> — {n.task}{n.inputs?.length ? <span className="text-muted"> ← {n.inputs.join(", ")}</span> : null}</li>)}
                </ol>
                {b.plan.assumptions.length ? <ul className="list-disc pl-5 text-xs text-muted">{b.plan.assumptions.map((a) => <li key={a}>{a}</li>)}</ul> : null}
                {st === "proposed" ? (
                  <button className="btn btn-primary w-full" onClick={() => approve(b.planId)} disabled={state.running}>✅ {t["davin.approve"]}</button>
                ) : (
                  <p className="text-xs text-success">{st === "approved" ? `✔ ${t["davin.approved"]}` : st}</p>
                )}
              </div>
            );
          }
          if (m.kind === "edit") {
            const b = m.body as { version: number; summary: string; durationDeltaSec?: number; changes?: Array<{ id: string; kind: string; fields?: string[] }> };
            return (
              <div key={m.id} className="space-y-1 rounded-lg border border-primary/40 bg-surface-2 p-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">✂️ v{b.version} · {b.summary}</span>
                  {onUndo && headVersion === b.version ? <button className="btn px-2 py-0.5 text-xs" onClick={onUndo}>↶ Undo</button> : null}
                </div>
                <ul className="space-y-0.5 font-mono">
                  {(b.changes ?? []).slice(0, 12).map((c) => (
                    <li key={c.id + c.kind} className={c.kind === "added" ? "text-success" : c.kind === "removed" ? "text-danger" : "text-warning"}>
                      {c.kind === "added" ? "+" : c.kind === "removed" ? "−" : "~"} {c.id}{c.fields?.length ? ` (${c.fields.join(", ")})` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            );
          }
          if (m.kind === "delivery") {
            const probe = m.body.probe as { durationSec?: number; video?: { width: number; height: number; fps: number } } | undefined;
            return (
              <div key={m.id} className="space-y-2 rounded-lg border border-success/40 bg-surface-2 p-3">
                <div className="font-semibold">🎬 {probe?.video ? `${probe.video.width}×${probe.video.height} · ${probe.video.fps} fps · ${probe.durationSec?.toFixed(1)} s` : String(m.body.tier)}</div>
                <div className="flex flex-wrap gap-2">
                  <a className="btn px-2 py-1 text-xs" href={`/api/renders/${m.body.renderId}/file?download`}>{t["studio.download"]} MP4</a>
                  <a className="btn px-2 py-1 text-xs" href={`/api/projects/${projectId}/evidence?export`}>{t["evidence.export"]}</a>
                </div>
              </div>
            );
          }
          const mine = m.role === "user";
          return (
            <div key={m.id} className={`whitespace-pre-wrap rounded-lg p-2 ${mine ? "ml-6 bg-primary/20" : "mr-6 bg-surface-2"}`}>
              {mine ? String(m.body.text).replace(/\n*\[Studio context:[^\]]*\]\s*$/, "") : String(m.body.text)}
            </div>
          );
        })}
        {state?.running ? <p className="animate-pulse text-xs text-accent">{t["davin.working"]}</p> : null}
        <div ref={endRef} />
      </div>

      {error ? <p role="alert" className="px-3 text-xs text-danger">{error}</p> : null}
      <form
        className="flex gap-2 border-t border-line p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label className="flex-1">
          <span className="sr-only">{t["davin.placeholder"]}</span>
          <textarea
            ref={inputRef}
            className="input min-h-10 resize-y"
            rows={2}
            value={text}
            maxLength={4000}
            placeholder={t["davin.placeholder"]}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            disabled={!state?.ready || state?.running}
          />
        </label>
        <button className="btn btn-primary self-end" disabled={!state?.ready || state?.running || sending || !text.trim()}>{t["davin.send"]}</button>
      </form>
    </div>
  );
}
