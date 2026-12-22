"use client";

import { useEffect, useRef, useState } from "react";
import { COLOUR_SWATCHES, colourFields, fromHexAlpha, isCssColor, toHexAlpha, type CompositionDoc, type EditOp, type Layer } from "@kvaos/shared";

type Apply = (ops: EditOp[], summary?: string) => Promise<boolean>;
type T = (k: string) => string;

const CHECKER = "repeating-conic-gradient(#8884 0% 25%, transparent 0% 50%) 50% / 10px 10px";

/** Calls `fn` once the value has stopped changing for a moment (dragging a picker = one undo step). */
function useDebounced<V>(fn: (v: V) => void, ms = 300) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (v: V) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current(v), ms);
  };
}

/** One colour: preview, picker, opacity, exact value, quick swatches, reset. */
export function ColourRow({ label, value, def, onCommit, onReset, t, allowNone }: { label: string; value: string; def: string; onCommit: (v: string) => void; onReset?: () => void; t: T; allowNone?: boolean }) {
  const [local, setLocal] = useState(value);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value);
  useEffect(() => { setLocal(value); setText(value); }, [value]);
  const save = useDebounced<string>((v) => { if (v !== value) onCommit(v); });
  const set = (v: string) => { setLocal(v); setText(v); save(v); };
  const ha = toHexAlpha(local) ?? { hex: "#ffffff", alpha: 1 };
  const changed = value !== def;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`${label}: ${local}`} title={local} className="h-7 w-7 shrink-0 rounded-md border border-line" style={{ background: CHECKER }}>
          <span className="block h-full w-full rounded-md" style={{ background: local }} />
        </button>
        <button type="button" onClick={() => setOpen((o) => !o)} className="min-w-0 flex-1 truncate text-left">{label}</button>
        <input type="color" aria-label={label} value={ha.hex} onChange={(e) => set(fromHexAlpha(e.target.value, ha.alpha || 1))} className="h-7 w-9 shrink-0 cursor-pointer rounded border border-line bg-transparent" />
        {changed && onReset ? <button type="button" className="text-muted hover:text-ink" onClick={onReset} title={t("ed.reset")} aria-label={`${t("ed.reset")} ${label}`}>↺</button> : null}
      </div>
      {open ? (
        <div className="space-y-2 rounded-lg border border-line/60 p-2">
          <div className="flex flex-wrap gap-1">
            {allowNone ? (
              <button type="button" onClick={() => set("transparent")} className="h-5 w-5 rounded-full border border-line" style={{ background: CHECKER }} title={t("ed.none")} aria-label={t("ed.none")} />
            ) : null}
            {COLOUR_SWATCHES.map((c) => (
              <button key={c} type="button" onClick={() => set(fromHexAlpha(c, ha.alpha || 1))} aria-label={c} title={c} className={`h-5 w-5 rounded-full border ${ha.hex.toUpperCase() === c ? "border-white" : "border-line"}`} style={{ background: c }} />
            ))}
          </div>
          <label className="flex items-center gap-2">
            <span className="w-16 text-muted">{t("ed.opacity")}</span>
            <input type="range" min={0} max={100} value={Math.round(ha.alpha * 100)} onChange={(e) => set(fromHexAlpha(ha.hex, Number(e.target.value) / 100))} className="flex-1" aria-label={`${label} ${t("ed.opacity")}`} />
            <span className="w-9 text-right tabular-nums">{Math.round(ha.alpha * 100)}%</span>
          </label>
          <input
            className={`input py-1 font-mono text-xs ${isCssColor(text) ? "" : "border-danger"}`}
            value={text}
            aria-label={`${label} value`}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => isCssColor(text) && text !== value && (setLocal(text.trim()), onCommit(text.trim()))}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        </div>
      ) : null}
    </div>
  );
}

/** A list of colours (gradients, chart bars): one row each, add and remove. */
function ColourList({ label, value, def, onCommit, onReset, t }: { label: string; value: string[]; def: string[]; onCommit: (v: string[]) => void; onReset: () => void; t: T }) {
  const changed = JSON.stringify(value) !== JSON.stringify(def);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span>{label}</span>
        <span className="flex gap-2">
          {value.length < 6 ? <button type="button" className="text-accent" onClick={() => onCommit([...value, value[value.length - 1] ?? "#FFFFFF"])}>{t("ed.addColour")}</button> : null}
          {changed ? <button type="button" className="text-muted hover:text-ink" onClick={onReset} aria-label={`${t("ed.reset")} ${label}`}>↺</button> : null}
        </span>
      </div>
      <div className="space-y-1 border-l border-line/60 pl-2">
        {value.map((c, i) => (
          <div key={i} className="flex items-start gap-1">
            <div className="flex-1">
              <ColourRow label={`${i + 1}`} value={c} def={def[i] ?? c} t={t} onCommit={(v) => onCommit(value.map((x, j) => (j === i ? v : x)))} />
            </div>
            {value.length > 1 ? <button type="button" className="px-1 text-muted hover:text-danger" aria-label={`Remove colour ${i + 1}`} onClick={() => onCommit(value.filter((_, j) => j !== i))}>×</button> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

const allLayers = (doc: CompositionDoc) => doc.tracks.flatMap((tr) => tr.layers);

/** Colours of the selected layer. Captions can be recoloured all at once. */
export function LayerColours({ doc, layer, apply, t }: { doc: CompositionDoc; layer: Layer; apply: Apply; t: T }) {
  const fields = colourFields(layer);
  if (!fields.length) return null;
  const props = (layer.props ?? {}) as Record<string, unknown>;
  const setProp = (key: string, v: unknown, summary?: string) => void apply([{ op: "update", id: layer.id, patch: { props: { [key]: v } } }], summary);
  const captions = layer.type === "caption" ? allLayers(doc).filter((l) => l.type === "caption" && l.id !== layer.id) : [];
  return (
    <fieldset className="space-y-2 rounded-lg border border-line/60 p-2" data-testid="layer-colours">
      <legend className="px-1 text-xs font-semibold">🎨 {t("ed.colours")}</legend>
      {fields.map((f) =>
        f.kind === "colors" ? (
          <ColourList key={f.key} label={t(f.labelKey)} t={t} def={f.def as string[]} value={Array.isArray(props[f.key]) ? (props[f.key] as string[]) : (f.def as string[])} onCommit={(v) => setProp(f.key, v)} onReset={() => setProp(f.key, null)} />
        ) : (
          <ColourRow key={f.key} label={t(f.labelKey)} t={t} def={f.def as string} allowNone={f.key !== "color"} value={typeof props[f.key] === "string" ? (props[f.key] as string) : (f.def as string)} onCommit={(v) => setProp(f.key, v)} onReset={() => setProp(f.key, null)} />
        ),
      )}
      {captions.length ? (
        <button
          type="button"
          className="btn w-full py-1 text-xs"
          onClick={() => void apply(captions.map((c) => ({ op: "update", id: c.id, patch: { props: { color: props.color ?? "#FFFFFF", background: props.background ?? "rgba(10,12,30,0.85)" } } }) as EditOp), t("ed.allCaptions"))}
        >
          {t("ed.allCaptions")} ({captions.length + 1})
        </button>
      ) : null}
    </fieldset>
  );
}

/** Shown when nothing is selected: the video's own background, its background gradient, and all captions. */
export function VideoColours({ doc, apply, t }: { doc: CompositionDoc; apply: Apply; t: T }) {
  const layers = allLayers(doc);
  const gradient = layers.find((l) => l.type === "gradient");
  const caption = layers.find((l) => l.type === "caption");
  return (
    <fieldset className="space-y-2 rounded-lg border border-line/60 p-2 text-xs" data-testid="video-colours">
      <legend className="px-1 font-semibold">🎨 {t("ed.videoColours")}</legend>
      <ColourRow label={t("col.videoBg")} t={t} def="#000000" value={doc.background ?? "#000000"} onCommit={(v) => void apply([{ op: "set_background", color: v }])} />
      {gradient ? <LayerColours doc={doc} layer={gradient} apply={apply} t={t} /> : null}
      {caption ? <LayerColours doc={doc} layer={caption} apply={apply} t={t} /> : null}
    </fieldset>
  );
}
