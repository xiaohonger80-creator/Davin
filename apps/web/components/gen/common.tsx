"use client";
import { useEffect, useMemo, useState } from "react";

export type Dict = Record<string, string>;
export type Preset = { id: string; kind: "camera" | "vfx"; category: string; km: string; en: string; intent: string; preview: { anim: string; speed?: number; tint?: string } };

export const api = async <T,>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> => {
  const r = await fetch(url, { ...init, headers: init?.json !== undefined ? { "Content-Type": "application/json" } : init?.headers, body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j as { error?: string }).error ?? `HTTP ${r.status}`), { data: j, status: r.status });
  return j as T;
};

/** Polls a background generation task until it settles. */
export const waitTask = async (projectId: string, taskId: string, onTick?: () => void) => {
  for (;;) {
    await new Promise((r) => setTimeout(r, 2500));
    onTick?.();
    const { task } = await api<{ task: { state: string; result?: unknown; error?: string } }>(`/api/projects/${projectId}/generate?task=${taskId}`);
    if (task.state !== "running") return task;
  }
};

let presetCache: Promise<{ camera: Preset[]; vfx: Preset[] }> | null = null;
export const usePresets = () => {
  const [p, setP] = useState<{ camera: Preset[]; vfx: Preset[] } | null>(null);
  useEffect(() => {
    presetCache ??= api<{ camera: Preset[]; vfx: Preset[] }>("/api/presets");
    presetCache.then(setP).catch(() => (presetCache = null));
  }, []);
  return p;
};

/** CSS-only previews of camera moves / VFX (a tiny scene: sky, ground, subject). */
const KEYFRAMES = `
@keyframes kv-zoom-in{from{transform:scale(1)}to{transform:scale(1.6)}}
@keyframes kv-zoom-out{from{transform:scale(1.6)}to{transform:scale(1)}}
@keyframes kv-punch{0%,40%{transform:scale(1)}50%,100%{transform:scale(1.5)}}
@keyframes kv-truck-left{from{transform:translateX(18%)}to{transform:translateX(-18%)}}
@keyframes kv-truck-right{from{transform:translateX(-18%)}to{transform:translateX(18%)}}
@keyframes kv-pan-left{from{transform:translateX(12%) perspective(200px) rotateY(-8deg)}to{transform:translateX(-12%) perspective(200px) rotateY(8deg)}}
@keyframes kv-pan-right{from{transform:translateX(-12%) perspective(200px) rotateY(8deg)}to{transform:translateX(12%) perspective(200px) rotateY(-8deg)}}
@keyframes kv-whip-left{0%,45%{transform:translateX(0);filter:blur(0)}50%{filter:blur(4px)}55%,100%{transform:translateX(-40%);filter:blur(0)}}
@keyframes kv-whip-right{0%,45%{transform:translateX(0);filter:blur(0)}50%{filter:blur(4px)}55%,100%{transform:translateX(40%);filter:blur(0)}}
@keyframes kv-tilt-up{from{transform:translateY(-18%)}to{transform:translateY(18%)}}
@keyframes kv-tilt-down{from{transform:translateY(18%)}to{transform:translateY(-18%)}}
@keyframes kv-rise{from{transform:translateY(-14%) scale(1.1)}to{transform:translateY(14%) scale(1.1)}}
@keyframes kv-lower{from{transform:translateY(14%) scale(1.1)}to{transform:translateY(-14%) scale(1.1)}}
@keyframes kv-crane-up{from{transform:translateY(-10%) scale(1.3)}to{transform:translateY(20%) scale(.9)}}
@keyframes kv-crane-down{from{transform:translateY(20%) scale(.9)}to{transform:translateY(-10%) scale(1.3)}}
@keyframes kv-orbit-left{from{transform:perspective(220px) rotateY(-28deg)}to{transform:perspective(220px) rotateY(28deg)}}
@keyframes kv-orbit-right{from{transform:perspective(220px) rotateY(28deg)}to{transform:perspective(220px) rotateY(-28deg)}}
@keyframes kv-orbit-360{from{transform:perspective(220px) rotateY(0)}to{transform:perspective(220px) rotateY(360deg)}}
@keyframes kv-spiral{from{transform:scale(1) rotate(0)}to{transform:scale(1.6) rotate(90deg)}}
@keyframes kv-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}
@keyframes kv-roll{from{transform:rotate(0) scale(1.4)}to{transform:rotate(360deg) scale(1.4)}}
@keyframes kv-shake{0%,100%{transform:translate(0,0)}20%{transform:translate(2%,-1%)}40%{transform:translate(-2%,1%)}60%{transform:translate(1%,2%)}80%{transform:translate(-1%,-2%)}}
@keyframes kv-shake-forward{0%{transform:scale(1) translate(0,0)}25%{transform:scale(1.1) translate(1%,-1%)}50%{transform:scale(1.2) translate(-1%,1%)}75%{transform:scale(1.3) translate(1%,1%)}100%{transform:scale(1.4) translate(0,0)}}
@keyframes kv-drift{0%,100%{transform:translate(-3%,1%) scale(1.08)}50%{transform:translate(3%,-1%) scale(1.12)}}
@keyframes kv-fpv{from{transform:perspective(200px) translateZ(0) rotateZ(-6deg)}to{transform:perspective(200px) translateZ(90px) rotateZ(6deg)}}
@keyframes kv-flyover{from{transform:perspective(200px) rotateX(35deg) translateY(30%)}to{transform:perspective(200px) rotateX(35deg) translateY(-30%)}}
@keyframes kv-topdown{from{transform:perspective(200px) rotateX(55deg) scale(1.1) rotate(0)}to{transform:perspective(200px) rotateX(55deg) scale(1.1) rotate(25deg)}}
@keyframes kv-hero{from{transform:perspective(200px) rotateX(-18deg) scale(1.2) translateY(6%)}to{transform:perspective(200px) rotateX(-18deg) scale(1.35) translateY(0)}}
@keyframes kv-dutch{from{transform:rotate(0) scale(1.2)}to{transform:rotate(-14deg) scale(1.3)}}
@keyframes kv-rack{0%,40%{filter:blur(0)}50%,100%{filter:blur(3px)}}
@keyframes kv-vertigo{from{transform:scale(1);background-size:100%}to{transform:scale(1.5);background-size:60%}}
@keyframes kv-slowmo{0%{transform:translateX(-10%)}100%{transform:translateX(10%)}}
@keyframes kv-timelapse{0%{filter:brightness(1.2) hue-rotate(0)}50%{filter:brightness(.5) hue-rotate(40deg)}100%{filter:brightness(1.2) hue-rotate(0)}}
@keyframes kv-snorri{0%,100%{transform:translate(-2%,1%)}50%{transform:translate(2%,-1%)}}
@keyframes kv-fall{from{transform:translateY(-110%)}to{transform:translateY(110%)}}
@keyframes kv-flash{0%,90%,100%{opacity:0}92%,96%{opacity:.9}}
@keyframes kv-glow{0%,100%{opacity:.25}50%{opacity:.8}}
@keyframes kv-twinkle{0%,100%{opacity:.1}50%{opacity:1}}
@keyframes kv-glitch{0%,100%{transform:translate(0)}20%{transform:translate(-3%,1%);filter:hue-rotate(90deg)}40%{transform:translate(3%,-1%)}60%{transform:translate(-1%,2%);filter:hue-rotate(-90deg)}}
@keyframes kv-dissolve{0%{opacity:1;filter:blur(0)}100%{opacity:0;filter:blur(6px)}}
@keyframes kv-morph{0%,100%{border-radius:50%}50%{border-radius:10%}}
@keyframes kv-float{0%,100%{transform:translateY(4%)}50%{transform:translateY(-12%)}}
@keyframes kv-flicker{0%,100%{opacity:.9}30%{opacity:.4}60%{opacity:1}80%{opacity:.6}}
`;

const CAMERA_STAGE = new Set(["zoom-in", "zoom-out", "zoom-in-fast", "zoom-out-fast", "punch", "truck-left", "truck-right", "pan-left", "pan-right", "whip-left", "whip-right", "tilt-up", "tilt-down", "rise", "lower", "crane-up", "crane-down", "orbit-left", "orbit-right", "orbit-360", "spiral", "spin", "shake", "shake-forward", "drift", "snorri", "fpv", "flyover", "topdown", "hero", "dutch", "roll", "rack", "vertigo", "vertigo-out", "slowmo", "timelapse", "static"]);

export function PresetPreview({ p, size = 64 }: { p: Preset; size?: number }) {
  const anims = p.preview.anim.split(",").map((s) => s.trim()).filter(Boolean);
  const dur = (p.preview.speed ?? 2.4) + "s";
  const stage = anims.find((a) => CAMERA_STAGE.has(a));
  const fx = anims.find((a) => !CAMERA_STAGE.has(a));
  const name = (a: string) => (a.endsWith("-fast") ? a.replace("-fast", "") : a === "vertigo-out" ? "vertigo" : a);
  const speed = (a?: string) => (a?.endsWith("-fast") ? "0.9s" : dur);
  return (
    <div className="relative overflow-hidden rounded-md bg-gradient-to-b from-sky-400/70 to-sky-200/60" style={{ width: size, height: (size * 9) / 16 }} aria-hidden>
      <div
        className="absolute inset-0"
        style={{ animation: stage && stage !== "static" ? `kv-${name(stage)} ${speed(stage)} ease-in-out infinite ${stage.includes("out") ? "reverse" : "alternate"}` : undefined }}
      >
        <div className="absolute inset-x-0 bottom-0 h-[35%] bg-emerald-700/80" />
        <div className="absolute bottom-[25%] left-[42%] h-[45%] w-[16%] rounded-t-full bg-amber-900" />
        <div className="absolute left-[15%] top-[18%] h-[18%] w-[10%] rounded-full bg-yellow-200" />
      </div>
      {fx ? (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: p.preview.tint ?? (fx === "fall" ? "radial-gradient(circle,#fff 1px,transparent 1.5px) 0 0/8px 8px" : "rgba(255,200,80,.5)"),
            mixBlendMode: "screen",
            animation: `kv-${fx} ${dur} linear infinite`,
          }}
        />
      ) : null}
    </div>
  );
}

export function PresetPicker({ kind, value, onChange, locale, L }: { kind: "camera" | "vfx"; value: string | null | undefined; onChange: (id: string | null) => void; locale: "km" | "en"; L: Dict }) {
  const presets = usePresets();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const list = presets?.[kind] ?? [];
  const cur = list.find((p) => p.id === value);
  const groups = useMemo(() => {
    const m = new Map<string, Preset[]>();
    for (const p of list) if (!q || `${p.km} ${p.en} ${p.id} ${p.category}`.toLowerCase().includes(q.toLowerCase())) m.set(p.category, [...(m.get(p.category) ?? []), p]);
    return [...m];
  }, [list, q]);
  return (
    <div className="relative">
      <style>{KEYFRAMES}</style>
      <button type="button" className="btn flex w-full items-center gap-2 px-2 py-1 text-left text-xs" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {cur ? <PresetPreview p={cur} size={40} /> : null}
        <span className="truncate">{kind === "camera" ? "🎥" : "✨"} {cur ? (locale === "km" ? cur.km : cur.en) : L["gen.none"]}</span>
      </button>
      {open ? (
        <div className="absolute z-30 mt-1 max-h-80 w-80 overflow-auto rounded-lg border border-line bg-surface p-2 shadow-xl" role="listbox">
          <input className="input mb-2 w-full text-xs" placeholder="🔍" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <button type="button" className="mb-1 w-full rounded px-2 py-1 text-left text-xs hover:bg-surface-2" onClick={() => (onChange(null), setOpen(false))}>
            {L["gen.none"]}
          </button>
          {groups.map(([cat, ps]) => (
            <div key={cat} className="mb-2">
              <div className="px-1 text-[10px] uppercase text-muted">{cat}</div>
              <div className="grid grid-cols-3 gap-1">
                {ps.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    title={p.intent}
                    role="option"
                    aria-selected={p.id === value}
                    onClick={() => (onChange(p.id), setOpen(false))}
                    className={`flex flex-col items-center gap-1 rounded p-1 text-[10px] leading-tight hover:bg-surface-2 ${p.id === value ? "ring-2 ring-accent" : ""}`}
                  >
                    <PresetPreview p={p} size={72} />
                    <span className="line-clamp-2 text-center">{locale === "km" ? p.km : p.en}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export type Estimate = { model: string; name: string; credits: number; etaSec: number; free: boolean; maxCredits: number; fallbacks: { model: string; name: string; credits: number }[]; skipped: { id: string; reason: string }[] };
export type Guard = { allow: boolean; code?: string; reason?: string };

/** Shows an estimate and the guard verdict; the user's click is the approval. */
export function EstimateBox({ e, guard, L, onApprove, busy }: { e: Estimate; guard: Guard; L: Dict; onApprove: () => void; busy: boolean }) {
  return (
    <div className="space-y-1 rounded-lg bg-surface-2 p-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {L["gen.model"]}: <b>{e.name}</b> · ~{Math.round(e.etaSec)}s {e.free ? <span className="text-success">· {L["gen.free"]}</span> : null}
        </span>
        <b>
          {e.credits} {L["gen.credits"]}
          {e.maxCredits > e.credits ? ` (≤ ${e.maxCredits})` : ""}
        </b>
      </div>
      {e.fallbacks.length ? <div className="text-muted">{L["gen.fallbacks"]}: {e.fallbacks.map((f) => `${f.name} (${f.credits})`).join(" → ")}</div> : null}
      {!guard.allow ? <div className="text-danger">⛔ {L["gen.blocked"]}: {guard.reason}</div> : null}
      <button className="btn btn-primary w-full py-1 text-sm" disabled={!guard.allow || busy} onClick={onApprove}>
        {busy ? L["gen.running"] : `✅ ${L["gen.approveSpend"]} · ${e.maxCredits} ${L["gen.credits"]}`}
      </button>
    </div>
  );
}
