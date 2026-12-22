"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DAVIN_MAX_PROMPT_CHARS,
  detectDurationMinutes,
  estimateLongVideo,
  MAX_CHAT_ATTACHMENTS,
  UPLOAD_ACCEPT_ATTR,
} from "@kvaos/shared";
import type { MessageKey } from "@kvaos/ui";
import type { Asset } from "./studio/media";

type T = Record<MessageKey, string>;
type ChatAttachment = { id: string; kind: string; name: string; docType?: string; pages?: number; durationSec?: number; charCount?: number };
type Msg = { id: string; role: string; kind: string; body: Record<string, unknown>; createdAt: string };
type PlanNode = { id: string; agent: string; task: string; inputs?: string[] };
type PlanBody = { planId: string; status: string; plan: { summary_km: string; summary_en: string; recipe: string[]; deliverables: Array<{ aspect: string; durationSec: number; platform: string }>; nodes: PlanNode[]; assumptions: string[] } };
type State = { ready: boolean; mode?: "rehearsal" | "claude" | "builtin"; running: boolean; status: string | null; cost: number; autonomy: string; messages: Msg[]; plans: Array<{ id: string; status: string }> };

const DURATION_OPTIONS = [0, 1, 5, 10, 15, 20, 30] as const;

const iconFor = (kind: string) => (kind === "video" ? "🎬" : kind === "audio" ? "♪" : kind === "document" ? "📄" : "🖼");
const fmtK = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : `${Math.round(n / 1000)}k`);
const detailFor = (a: { kind: string; meta?: Asset["meta"] }) => {
  if (a.kind === "document") {
    if (a.meta?.pages) return `${a.meta.pages}p`;
    if (a.meta?.charCount) return `${a.meta.charCount.toLocaleString()} ch`;
    return a.meta?.docType?.toUpperCase() ?? "DOC";
  }
  if (a.meta?.durationSec) return `${a.meta.durationSec.toFixed(1)}s`;
  if (a.meta?.video) return `${a.meta.video.width}×${a.meta.video.height}`;
  return a.kind;
};

/** Davin's chat: paste text/images/files, drag-and-drop uploads, 5–30 min long-video alerts, plan approval & delivery cards. */
export function DavinChat({
  projectId,
  t,
  onActivity,
  getContext,
  headVersion,
  onUndo,
  pendingAttachment,
  onPendingConsumed,
}: {
  projectId: string;
  t: T;
  onActivity: () => void;
  getContext?: () => string;
  headVersion?: number;
  onUndo?: () => void;
  pendingAttachment?: Asset | null;
  onPendingConsumed?: () => void;
}) {
  const [state, setState] = useState<State | null>(null);
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Asset[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [targetMin, setTargetMin] = useState<number>(0);
  const [confirmLong, setConfirmLong] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const seen = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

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

  // Accept attachments sent from the Studio Assets tab
  useEffect(() => {
    if (!pendingAttachment) return;
    setAttachments((prev) => (prev.some((a) => a.id === pendingAttachment.id) || prev.length >= MAX_CHAT_ATTACHMENTS ? prev : [...prev, pendingAttachment]));
    onPendingConsumed?.();
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [pendingAttachment, onPendingConsumed]);

  const detectedMin = useMemo(() => detectDurationMinutes(text), [text]);
  const effectiveMin = targetMin > 0 ? targetMin : detectedMin ?? 0;
  const attachmentChars = useMemo(
    () => attachments.reduce((sum, a) => sum + (a.kind === "document" ? Number(a.meta?.charCount ?? 0) : 0), 0),
    [attachments],
  );
  const estimate = useMemo(
    () => estimateLongVideo(effectiveMin, text.length, attachmentChars),
    [effectiveMin, text.length, attachmentChars],
  );

  // Reset confirmation whenever the effective duration drops below 5 min or changes upward
  const prevMin = useRef(0);
  useEffect(() => {
    if (!estimate.isLong || effectiveMin > prevMin.current) setConfirmLong(false);
    prevMin.current = effectiveMin;
  }, [effectiveMin, estimate.isLong]);

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (!files.length) return;
      setError(null);
      const room = MAX_CHAT_ATTACHMENTS - attachments.length;
      if (room <= 0) {
        setError(`Maximum ${MAX_CHAT_ATTACHMENTS} attached files per message.`);
        return;
      }
      const batch = files.slice(0, room);
      setUploadingFiles((n) => n + batch.length);
      const uploaded: Asset[] = [];
      for (const f of batch) {
        const form = new FormData();
        form.append("file", f);
        try {
          const r = await fetch(`/api/projects/${projectId}/assets`, { method: "POST", body: form });
          if (r.ok) {
            const data = (await r.json()) as { asset: Asset };
            uploaded.push(data.asset);
          } else {
            const msg = ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Upload failed";
            setError(`${f.name}: ${msg}`);
          }
        } catch {
          setError(`${f.name}: Upload failed`);
        } finally {
          setUploadingFiles((n) => Math.max(0, n - 1));
        }
      }
      if (uploaded.length) {
        setAttachments((prev) => {
          const seenIds = new Set(prev.map((x) => x.id));
          return [...prev, ...uploaded.filter((u) => !seenIds.has(u.id))].slice(0, MAX_CHAT_ATTACHMENTS);
        });
        onActivity();
      }
      if (fileRef.current) fileRef.current.value = "";
    },
    [attachments.length, projectId, onActivity],
  );

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const dt = e.clipboardData;
    if (!dt) return;
    const files: File[] = [];
    if (dt.files?.length) {
      for (const f of Array.from(dt.files)) {
        // Screenshots pasted from clipboard sometimes have an empty name
        if (!f.name && f.type.startsWith("image/")) {
          const ext = f.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
          files.push(new File([f], `pasted-${Date.now()}.${ext}`, { type: f.type }));
        } else {
          files.push(f);
        }
      }
    } else if (dt.items?.length) {
      for (const item of Array.from(dt.items)) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f) {
            const ext = f.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
            files.push(f.name ? f : new File([f], `pasted-${Date.now()}.${ext}`, { type: f.type }));
          }
        }
      }
    }
    if (files.length) {
      e.preventDefault();
      void uploadFiles(files);
    }
  };

  const send = async () => {
    if (!text.trim() || uploadingFiles > 0) return;
    if (estimate.overLimit) {
      setError(estimate.renderNoteKm + " / " + estimate.renderNoteEn);
      return;
    }
    if (estimate.isLong && !confirmLong) {
      setError("សូមធីកបញ្ជាក់ការព្រមានវីដេអូវែងជាមុនសិន។ / Please confirm the long-video token/credit warning first.");
      return;
    }
    setSending(true);
    setError(null);
    const payload = {
      text: getContext ? `${text}\n\n${getContext()}` : text,
      attachments: attachments.map((a) => a.id),
      targetDurationMin: targetMin > 0 ? targetMin : undefined,
      confirmLongVideo: estimate.isLong ? confirmLong : false,
    };
    const r = await fetch(`/api/projects/${projectId}/davin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (r.ok) {
      setText("");
      setAttachments([]);
      setConfirmLong(false);
    } else {
      setError(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Failed to send");
    }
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
  const sendBlocked = !state?.ready || state?.running || sending || uploadingFiles > 0 || !text.trim() || estimate.overLimit || (estimate.isLong && !confirmLong);

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files?.length) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        void uploadFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {dragging ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-bg/85 p-4 text-center text-sm font-semibold text-accent">
          📎 ទម្លាក់ឯកសារនៅទីនេះ (.txt, .md, .pdf, រូបភាព, វីដេអូ, សំឡេង)
          <br />
          Drop files here to attach to Davin
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-xs">
        <label className="flex items-center gap-1 text-muted">
          {t["davin.autonomy"]}
          <select className="rounded bg-surface-2 px-1 py-0.5 text-fg" value={state?.autonomy ?? "L2"} onChange={(e) => setAutonomy(e.target.value)}>
            <option value="L1">L1</option>
            <option value="L2">L2</option>
            <option value="L3">L3</option>
          </select>
        </label>
        <label className="flex items-center gap-1 text-muted" title="Target video duration (5–30 min shows token/credit alert)">
          ⏱
          <select
            aria-label="Target video duration"
            className="rounded bg-surface-2 px-1 py-0.5 text-fg"
            value={targetMin}
            onChange={(e) => setTargetMin(Number(e.target.value))}
          >
            <option value={0}>Auto</option>
            {DURATION_OPTIONS.slice(1).map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </label>
        <Link className="text-accent underline" href={`/app/p/${projectId}/evidence`}>{t["davin.evidence"]}</Link>
        {state?.mode ? (
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              state.mode === "claude" ? "bg-accent/20 text-accent" : state.mode === "builtin" ? "bg-success/20 text-success" : "bg-warning/20 text-warning"
            }`}
            title={
              state.mode === "builtin"
                ? "Built-in Local AI ($0, no ANTHROPIC_API_KEY required). Add ANTHROPIC_API_KEY to .env to upgrade to Claude Opus."
                : state.mode === "claude"
                  ? "Powered by Claude Opus 5.5"
                  : "Rehearsal test mode"
            }
          >
            {state.mode === "builtin" ? "Built-in AI · $0" : state.mode === "claude" ? "Claude" : "Rehearsal"}
          </span>
        ) : null}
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
              {state.mode === "builtin" ? (
                <p className="rounded bg-success/10 px-2 py-1 text-[11px] text-success">
                  ⚡ Built-in Local AI ($0) — មិនចាំបាច់មាន ANTHROPIC_API_KEY ទេ! បង្កើតវីដេអូ 5–30 នាទី, ភ្ជាប់រូប/វីដេអូ/សំឡេង និង script `.txt`/`.md`/`.pdf` បានភ្លាមៗ។
                </p>
              ) : null}
              <p className="text-xs text-muted">📎 Paste text (up to 60k), images, videos, audio, .txt, .md, .pdf, .srt, .vtt, .csv, .json · 5–30 min full-prompt supported.</p>
              <p className="text-xs text-muted">{t["davin.try"]}</p>
              <div className="flex flex-col gap-1">
                {(["davin.example1", "davin.example2", "davin.example3"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="rounded-lg border border-line px-2 py-1 text-left text-xs hover:border-accent disabled:opacity-50"
                    disabled={state.running}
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
          const msgAttachments = (m.body.attachments as ChatAttachment[] | undefined) ?? [];
          const msgDur = Number(m.body.targetDurationMin ?? 0);
          return (
            <div key={m.id} className={`space-y-1.5 rounded-lg p-2 ${mine ? "ml-6 bg-primary/20" : "mr-6 bg-surface-2"}`}>
              {mine && (msgAttachments.length > 0 || msgDur > 0) ? (
                <div className="flex flex-wrap gap-1">
                  {msgDur > 0 ? <span className="rounded bg-bg/60 px-1.5 py-0.5 text-[10px] font-semibold text-warning">⏱ {msgDur} min</span> : null}
                  {msgAttachments.map((a) => (
                    <span key={a.id} className="inline-flex items-center gap-1 rounded bg-bg/60 px-1.5 py-0.5 text-[10px]">
                      <span aria-hidden>{iconFor(a.kind)}</span>
                      <span className="max-w-[140px] truncate">{a.name}</span>
                      {a.pages ? <span className="text-muted">({a.pages}p)</span> : a.durationSec ? <span className="text-muted">({a.durationSec.toFixed(0)}s)</span> : null}
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="whitespace-pre-wrap break-words">
                {mine ? String(m.body.text).replace(/\n*\[Studio context:[^\]]*\]\s*$/, "") : String(m.body.text)}
              </div>
            </div>
          );
        })}
        {state?.running ? <p className="animate-pulse text-xs text-accent">{t["davin.working"]}</p> : null}
        <div ref={endRef} />
      </div>

      {/* Long-video (5–30 min) token / credit / render-time warning alert */}
      {estimate.isLong ? (
        <div
          role="alert"
          data-testid="long-video-alert"
          className={`mx-2 mb-1 space-y-1.5 rounded-lg border p-2.5 text-xs ${
            estimate.overLimit || estimate.level === "high"
              ? "border-danger/60 bg-danger/10 text-fg"
              : "border-warning/60 bg-warning/10 text-fg"
          }`}
        >
          <p className="font-semibold">
            {estimate.overLimit
              ? `⛔ លើសដែនកំណត់ (${estimate.minutes} នាទី) / Exceeds 30-min limit`
              : `⚠️ ការព្រមានវីដេអូវែង (${estimate.minutes} នាទី) — ប្រើ Token & Credit ច្រើន!`}
          </p>
          {estimate.overLimit ? (
            <p className="text-muted">{estimate.renderNoteKm} / {estimate.renderNoteEn}</p>
          ) : (
            <>
              <p className="text-muted">
                {state?.mode === "builtin" ? (
                  <>
                    Built-in AI tokens: <b>$0</b> ·
                    Render/export &amp; long compositions take more CPU/time ·
                    AI video clips (if added): <b>{estimate.estCreditsAiVideoMin.toLocaleString()}–{estimate.estCreditsAiVideoMax.toLocaleString()}</b> credits
                  </>
                ) : (
                  <>
                    ប៉ាន់ស្មាន (Rough estimate): ~<b>{fmtK(estimate.estTokensMin)}–{fmtK(estimate.estTokensMax)}</b> tokens (~${estimate.estUsdMin}–${estimate.estUsdMax}) ·
                    Motion+Voice: <b>{estimate.estCreditsMotionMin}–{estimate.estCreditsMotionMax}</b> credits ·
                    AI video clips: <b>{estimate.estCreditsAiVideoMin.toLocaleString()}–{estimate.estCreditsAiVideoMax.toLocaleString()}</b> credits
                  </>
                )}
              </p>
              <p className="text-[11px] text-muted">{estimate.renderNoteKm}</p>
              <label className="flex cursor-pointer items-start gap-2 pt-0.5 text-[11px]">
                <input
                  type="checkbox"
                  checked={confirmLong}
                  onChange={(e) => setConfirmLong(e.target.checked)}
                  className="mt-0.5"
                />
                <span>ខ្ញុំយល់ព្រមថាវីដេអូ {estimate.minutes} នាទីនេះនឹងប្រើ Token, Credit និងពេល Render ច្រើន / I understand this long video uses more tokens &amp; credits.</span>
              </label>
            </>
          )}
        </div>
      ) : null}

      {/* Attached files bar */}
      {attachments.length > 0 || uploadingFiles > 0 ? (
        <div className="flex flex-wrap gap-1.5 border-t border-line/60 px-2 pt-2">
          {attachments.map((a) => (
            <span key={a.id} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[11px]">
              {a.thumbPath ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/files/${projectId}/${a.thumbPath}`} alt="" className="h-4 w-4 rounded object-cover" />
              ) : (
                <span aria-hidden>{iconFor(a.kind)}</span>
              )}
              <span className="max-w-[130px] truncate">{a.originalName}</span>
              <span className="text-muted">({detailFor(a)})</span>
              <button
                type="button"
                className="ml-0.5 text-muted hover:text-danger"
                aria-label={`Remove ${a.originalName}`}
                onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
              >
                ×
              </button>
            </span>
          ))}
          {uploadingFiles > 0 ? <span className="text-[11px] text-accent">Uploading {uploadingFiles}…</span> : null}
        </div>
      ) : null}

      {error ? <p role="alert" className="px-3 pt-1 text-xs text-danger">{error}</p> : null}
      <form
        className="space-y-2 border-t border-line p-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!state?.ready) return;
          void send();
        }}
      >
        <label className="block w-full">
          <span className="sr-only">{t["davin.placeholder"]}</span>
          <textarea
            ref={inputRef}
            className="input block max-h-56 min-h-[72px] w-full resize-y px-3 py-2 text-sm leading-relaxed"
            rows={text.length > 200 ? 5 : 3}
            value={text}
            maxLength={DAVIN_MAX_PROMPT_CHARS}
            placeholder={t["davin.placeholder"]}
            onChange={(e) => setText(e.target.value)}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (state?.ready) void send();
              }
            }}
            disabled={state?.running}
          />
        </label>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <label
              className={`btn shrink-0 cursor-pointer whitespace-nowrap px-2.5 py-1.5 text-xs ${state?.running ? "pointer-events-none opacity-50" : ""}`}
              title="Attach image, video, audio, .txt, .md, .pdf, .srt, .vtt, .csv, .json"
            >
              <span aria-hidden>📎</span> ភ្ជាប់
              <span className="sr-only">Attach files</span>
              <input
                ref={fileRef}
                type="file"
                multiple
                className="sr-only"
                accept={UPLOAD_ACCEPT_ATTR}
                onChange={(e) => void uploadFiles(Array.from(e.target.files ?? []))}
                disabled={state?.running}
              />
            </label>
            {text.length > 2000 ? (
              <span className="truncate text-[10px] text-muted">
                {text.length.toLocaleString()} / {DAVIN_MAX_PROMPT_CHARS.toLocaleString()}
              </span>
            ) : (
              <span className="truncate text-[10px] text-muted">Paste · .txt · .md · .pdf · image · video</span>
            )}
          </div>
          <button
            className="btn btn-primary shrink-0 whitespace-nowrap px-4 py-1.5 text-sm"
            disabled={sendBlocked}
            title={!state?.ready ? "Add ANTHROPIC_API_KEY to .env to send to Davin" : undefined}
          >
            {t["davin.send"]}
          </button>
        </div>
        {state && !state.ready ? (
          <p className="text-[10px] leading-snug text-warning">
            Davin កំពុងផ្អាក។ សូមរង់ចាំបន្តិច។
          </p>
        ) : null}
      </form>
    </div>
  );
}
