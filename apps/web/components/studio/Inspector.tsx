"use client";

import { useEffect, useState } from "react";
import { AudioClipSchema, findItem, LayerSchema, type CompositionDoc, type EditOp, type Layer } from "@kvaos/shared";
import { LABEL_COLORS } from "./Timeline";
import { LayerColours, VideoColours } from "./ColourPanel";

/**
 * Inspector: a form generated from the zod schema of the selected layer / audio clip. Every field commits one
 * `update` op on blur or Enter (one undo step). Objects (transform, box, enter, exit, look) become field groups,
 * arrays (keyframes, effects) a JSON field, and `props` a key/value list.
 */

/** Works with zod 3 (`_def.typeName`) and zod 4 (`_zod.def.type`) schemas. */
type Z = { _zod?: { def: { type: string; innerType?: Z; shape?: Record<string, Z>; entries?: Record<string, string> } }; _def?: { typeName?: string; innerType?: Z; shape?: Record<string, Z> | (() => Record<string, Z>); values?: string[] } };
type ZDef = { type: string; innerType?: Z; shape?: Record<string, Z>; entries?: Record<string, string> };
const V3: Record<string, string> = { ZodOptional: "optional", ZodDefault: "default", ZodNullable: "nullable", ZodNumber: "number", ZodString: "string", ZodBoolean: "boolean", ZodEnum: "enum", ZodObject: "object", ZodArray: "array", ZodRecord: "record", ZodUnknown: "unknown" };
const def = (s: Z): ZDef => {
  if (s._zod) return s._zod.def;
  const d = s._def ?? {};
  const shape = typeof d.shape === "function" ? d.shape() : d.shape;
  return { type: V3[d.typeName ?? ""] ?? "unknown", innerType: d.innerType, shape, entries: d.values ? Object.fromEntries(d.values.map((v) => [v, v])) : undefined };
};
const unwrap = (s: Z): Z => {
  let cur = s;
  while (["optional", "default", "nullable", "prefault"].includes(def(cur).type)) cur = def(cur).innerType!;
  return cur;
};

const HIDE = new Set(["id", "type", "component", "props", "src"]);
const ORDER = ["name", "label", "startSec", "durationSec", "trimStartSec", "playbackRate", "volume", "gainDb", "fadeInSec", "fadeOutSec", "fit", "transform", "box", "enter", "exit", "lut", "effects", "keyframes", "blendMode", "hidden", "locked"];

function Field({ label, schema, value, onCommit }: { label: string; schema: Z; value: unknown; onCommit: (v: unknown) => void }) {
  const s = unwrap(schema);
  const d = def(s);
  const [text, setText] = useState(() => (value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)));
  useEffect(() => setText(value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)), [value]);
  const id = `f-${label}`;
  const commit = () => {
    if (d.type === "number") {
      if (text.trim() === "") return value !== undefined && onCommit(null);
      const n = Number(text);
      if (Number.isFinite(n) && n !== value) onCommit(n);
    } else if (d.type === "array" || d.type === "record") {
      if (text.trim() === "") return value !== undefined && onCommit(null);
      try {
        const v = JSON.parse(text);
        if (JSON.stringify(v) !== JSON.stringify(value)) onCommit(v);
      } catch {
        setText(JSON.stringify(value ?? ""));
      }
    } else if (text !== (value ?? "")) onCommit(text === "" ? null : text);
  };
  const row = "grid grid-cols-[96px_1fr] items-center gap-2";
  if (label === "label")
    return (
      <div className={row}>
        <label htmlFor={id} className="truncate text-muted">{label}</label>
        <div className="flex gap-1">
          {["", ...Object.keys(LABEL_COLORS)].map((c) => (
            <button key={c || "none"} id={c ? undefined : id} aria-label={c || "none"} aria-pressed={(value ?? "") === c} className={`h-5 w-5 rounded-full border ${(value ?? "") === c ? "border-white" : "border-line"}`} style={{ background: c ? LABEL_COLORS[c] : "transparent" }} onClick={() => onCommit(c || null)} />
          ))}
        </div>
      </div>
    );
  if (d.type === "boolean")
    return (
      <label className={row}>
        <span className="text-muted">{label}</span>
        <input type="checkbox" checked={Boolean(value)} onChange={(e) => onCommit(e.target.checked)} />
      </label>
    );
  if (d.type === "enum")
    return (
      <div className={row}>
        <label htmlFor={id} className="truncate text-muted">{label}</label>
        <select id={id} className="input py-1" value={String(value ?? "")} onChange={(e) => onCommit(e.target.value || null)}>
          <option value="">—</option>
          {Object.values(d.entries ?? {}).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </div>
    );
  if (d.type === "object")
    return (
      <fieldset className="space-y-1 rounded-lg border border-line/60 p-2">
        <legend className="px-1 text-xs text-muted">{label}</legend>
        {Object.entries(d.shape ?? {}).map(([k, sub]) => (
          <Field key={k} label={k} schema={sub} value={(value as Record<string, unknown> | undefined)?.[k]} onCommit={(v) => onCommit({ [k]: v })} />
        ))}
      </fieldset>
    );
  return (
    <div className={row}>
      <label htmlFor={id} className="truncate text-muted">{label}</label>
      <input
        id={id}
        className="input py-1 font-mono text-xs"
        inputMode={d.type === "number" ? "decimal" : undefined}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setText(value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));
        }}
      />
    </div>
  );
}

const isColor = (v: unknown) => typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v);

function Props({ value, onCommit }: { value: Record<string, unknown>; onCommit: (patch: Record<string, unknown>) => void }) {
  const [newKey, setNewKey] = useState("");
  return (
    <fieldset className="space-y-1 rounded-lg border border-line/60 p-2">
      <legend className="px-1 text-xs text-muted">props</legend>
      {Object.entries(value).map(([k, v]) => (
        <PropRow key={k} k={k} v={v} onCommit={(nv) => onCommit({ [k]: nv })} />
      ))}
      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (/^[A-Za-z_][\w]{0,40}$/.test(newKey) && !(newKey in value)) {
            onCommit({ [newKey]: "" });
            setNewKey("");
          }
        }}
      >
        <input className="input py-1 text-xs" placeholder="+ prop" value={newKey} onChange={(e) => setNewKey(e.target.value)} aria-label="New prop name" />
      </form>
    </fieldset>
  );
}

function PropRow({ k, v, onCommit }: { k: string; v: unknown; onCommit: (v: unknown) => void }) {
  const str = typeof v === "string" ? v : JSON.stringify(v);
  const [text, setText] = useState(str);
  useEffect(() => setText(typeof v === "string" ? v : JSON.stringify(v)), [v]);
  const commit = () => {
    if (text === str) return;
    if (typeof v === "string") return onCommit(text);
    try {
      onCommit(JSON.parse(text));
    } catch {
      onCommit(text);
    }
  };
  return (
    <div className="grid grid-cols-[96px_1fr_auto] items-center gap-1">
      <span className="truncate text-muted" title={k}>{k}</span>
      {typeof v === "boolean" ? (
        <input type="checkbox" checked={v} onChange={(e) => onCommit(e.target.checked)} aria-label={k} />
      ) : (
        <div className="flex gap-1">
          {isColor(v) ? <input type="color" aria-label={`${k} colour`} value={String(v).slice(0, 7)} onChange={(e) => onCommit(e.target.value)} className="h-7 w-8 shrink-0 rounded" /> : null}
          {typeof v === "string" && v.length > 40 ? (
            <textarea className="input py-1 text-xs" rows={3} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} aria-label={k} />
          ) : (
            <input className="input py-1 font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} aria-label={k} />
          )}
        </div>
      )}
      <button className="px-1 text-muted hover:text-danger" aria-label={`Remove ${k}`} onClick={() => onCommit(null)}>×</button>
    </div>
  );
}

export function Inspector({ doc, selection, apply, t }: { doc: CompositionDoc; selection: string[]; apply: (ops: EditOp[], summary?: string) => Promise<boolean>; t: (k: string) => string }) {
  if (selection.length === 0)
    return (
      <div className="space-y-2 p-3 text-xs">
        <VideoColours doc={doc} apply={apply} t={t} />
        <p className="text-sm text-muted">{t("ed.noSelection")}</p>
      </div>
    );
  if (selection.length > 1) return <p className="p-3 text-sm text-muted">{selection.length} × selected · {selection.join(", ")}</p>;
  let f: ReturnType<typeof findItem>;
  try {
    f = findItem(doc, selection[0]!);
  } catch {
    return <p className="p-3 text-sm text-muted">{t("ed.noSelection")}</p>;
  }
  const item = f.item as Record<string, unknown>;
  const schema = (f.kind === "layer" ? LayerSchema : AudioClipSchema) as unknown as Z;
  const shape = def(schema).shape!;
  const rank = (k: string) => (ORDER.includes(k) ? ORDER.indexOf(k) : 999);
  const keys = Object.keys(shape).filter((k) => !HIDE.has(k)).sort((a, b) => rank(a) - rank(b));
  const id = String(item.id);
  const commit = (k: string) => (v: unknown) => void apply([{ op: "update", id, patch: { [k]: v } }]);
  return (
    <div className="space-y-2 p-3 text-xs" key={id}>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-semibold">{id}</span>
        <span className="rounded bg-surface-2 px-2 py-0.5 text-muted">{f.kind === "layer" ? String(item.type) : f.track.kind}</span>
      </div>
      {item.src ? <p className="truncate font-mono text-muted" title={String(item.src)}>{String(item.src)}</p> : null}
      {f.kind === "layer" && item.component ? <p className="truncate font-mono text-muted">{String(item.component)}</p> : null}
      {f.kind === "layer" ? <LayerColours doc={doc} layer={f.item as Layer} apply={apply} t={t} /> : null}
      {keys.map((k) => (
        <Field key={k} label={k} schema={shape[k]!} value={item[k]} onCommit={commit(k)} />
      ))}
      {f.kind === "layer" ? <Props value={(item.props as Record<string, unknown>) ?? {}} onCommit={(patch) => void apply([{ op: "update", id, patch: { props: patch } }])} /> : null}
    </div>
  );
}
