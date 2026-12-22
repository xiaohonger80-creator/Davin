"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type Dict } from "./common";
import { MemoryList } from "./MemoryList";

type Ref = { path: string; view: string; mime: string; bytes: number };
type Entity = { id: string; type: string; name: string; description: string; personBased: boolean; consentId: string | null; refs: Ref[]; meta: { outfit?: string; styleLock?: string; cloneStatus?: string } };
const TYPES = ["character", "product", "location", "voice", "style"] as const;
const VIEWS: Record<string, string[]> = {
  character: ["front", "side", "three_quarter", "full_body", "outfit"],
  product: ["product", "logo", "detail"],
  location: ["location", "detail"],
  voice: ["voice"],
  style: ["style"],
};

export function Library({ L, initialType }: { L: Dict; initialType?: string }) {
  const [type, setType] = useState<string>(TYPES.includes(initialType as never) || initialType === "memory" ? initialType! : "character");
  const [list, setList] = useState<Entity[] | null>(null);
  const [statement, setStatement] = useState<{ km: string; en: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", description: "", outfit: "", personBased: false });

  const load = useCallback(async () => {
    if (type === "memory") return;
    try {
      const r = await api<{ entities: Entity[]; consentStatement: { km: string; en: string } }>(`/api/entities?type=${type}`);
      setList(r.entities);
      setStatement(r.consentStatement);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [type]);
  useEffect(() => {
    setList(null);
    void load();
  }, [load]);

  const create = async () => {
    if (!form.name.trim()) return;
    setErr(null);
    try {
      await api("/api/entities", { method: "POST", json: { type, name: form.name, description: form.description, personBased: type === "voice" ? true : form.personBased, meta: form.outfit ? { outfit: form.outfit } : undefined } });
      setForm({ name: "", description: "", outfit: "", personBased: false });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div role="tablist" className="flex flex-wrap gap-1">
        {TYPES.map((t) => (
          <button key={t} role="tab" aria-selected={t === type} className={`btn px-3 py-1 text-sm ${t === type ? "btn-primary" : ""}`} onClick={() => setType(t)}>
            {L[`lib.${t}`]}
          </button>
        ))}
        <button role="tab" aria-selected={type === "memory"} className={`btn px-3 py-1 text-sm ${type === "memory" ? "btn-primary" : ""}`} onClick={() => setType("memory")}>
          🧠 {L["lib.memory"]}
        </button>
      </div>
      {type === "memory" ? <MemoryList L={L} /> : <>
      {err ? <div role="alert" className="rounded-lg bg-danger/10 p-2 text-sm text-danger">{err}</div> : null}

      <section className="card grid gap-2 p-3 sm:grid-cols-[1fr_1fr_auto]">
        <input className="input text-sm" placeholder={L["lib.name"]} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className="input text-sm" placeholder={L["lib.description"]} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <button className="btn btn-primary px-3 py-1 text-sm" onClick={create} disabled={!form.name.trim()}>＋ {L["lib.new"]}</button>
        {type === "character" ? (
          <>
            <input className="input text-sm" placeholder={L["lib.outfit"]} value={form.outfit} onChange={(e) => setForm({ ...form, outfit: e.target.value })} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.personBased} onChange={(e) => setForm({ ...form, personBased: e.target.checked })} /> {L["lib.realPerson"]}
            </label>
          </>
        ) : null}
      </section>

      {!list ? <div className="skeleton h-40 rounded-xl" /> : !list.length ? <p className="text-muted">{L["lib.empty"]}</p> : null}
      <ul className="grid gap-3 md:grid-cols-2">
        {list?.map((e) => (
          <li key={e.id} className="card space-y-2 p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold">{e.name}</div>
                <div className="text-xs text-muted">{e.description}{e.meta.outfit ? ` · 👕 ${e.meta.outfit}` : ""}</div>
              </div>
              {e.personBased ? (
                <span className={`rounded px-2 py-0.5 text-xs ${e.consentId ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}>{e.consentId ? `✓ ${L["lib.consentOk"]}` : `⚠ ${L["lib.consentMissing"]}`}</span>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {e.refs.map((r) => (
                <figure key={r.path} className="relative w-24 text-center text-[10px]">
                  {r.mime.startsWith("image/") ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/library/${r.path}`} alt={r.view} className="aspect-square w-24 rounded object-cover" />
                  ) : r.mime.startsWith("audio/") ? (
                    <audio src={`/api/library/${r.path}`} controls className="w-24" />
                  ) : (
                    <video src={`/api/library/${r.path}`} className="aspect-square w-24 rounded object-cover" muted />
                  )}
                  <figcaption>{r.view}</figcaption>
                  <button className="absolute right-0 top-0 rounded bg-black/60 px-1 text-white" aria-label={L["lib.delete"]} onClick={() => run(() => api(`/api/entities/${e.id}`, { method: "PATCH", json: { removeRef: r.path } }))}>✕</button>
                </figure>
              ))}
            </div>
            <RefUpload entity={e} L={L} onDone={load} onError={setErr} />
            {e.personBased && statement ? <Consent entity={e} statement={statement} L={L} onDone={load} onError={setErr} /> : null}
            <button className="text-xs text-danger underline" onClick={() => confirm(`${L["lib.delete"]} “${e.name}”?`) && run(() => api(`/api/entities/${e.id}`, { method: "DELETE" }))}>
              {L["lib.delete"]}
            </button>
          </li>
        ))}
      </ul>
      </>}
    </div>
  );
}

function RefUpload({ entity, L, onDone, onError }: { entity: Entity; L: Dict; onDone: () => void; onError: (s: string) => void }) {
  const views = VIEWS[entity.type] ?? ["other"];
  const [view, setView] = useState(views[0]!);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex items-center gap-2 text-xs">
      <select className="input text-xs" value={view} onChange={(e) => setView(e.target.value)}>
        {views.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
      <label className={`btn cursor-pointer px-2 py-1 ${busy ? "opacity-50" : ""}`}>
        ＋ {L["lib.addRef"]}
        <input
          type="file"
          className="sr-only"
          accept={entity.type === "voice" ? "audio/*" : "image/*"}
          disabled={busy}
          onChange={async (ev) => {
            const f = ev.target.files?.[0];
            ev.target.value = "";
            if (!f) return;
            setBusy(true);
            const fd = new FormData();
            fd.set("file", f);
            fd.set("view", view);
            const r = await fetch(`/api/entities/${entity.id}`, { method: "POST", body: fd });
            setBusy(false);
            if (!r.ok) onError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Upload failed");
            onDone();
          }}
        />
      </label>
    </div>
  );
}

function Consent({ entity, statement, L, onDone, onError }: { entity: Entity; statement: { km: string; en: string }; L: Dict; onDone: () => void; onError: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [ok, setOk] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  if (entity.consentId)
    return (
      <div className="flex flex-wrap gap-2 text-xs">
        {entity.type === "voice" && entity.meta.cloneStatus !== "ready" ? (
          <span className="text-muted">{L["lib.cloneVoice"]}…</span>
        ) : null}
        <button className="btn px-2 py-0.5" onClick={async () => { await fetch(`/api/entities/${entity.id}/consent`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ consentId: entity.consentId }) }); onDone(); }}>
          {L["lib.revoke"]}
        </button>
      </div>
    );
  return (
    <div className="rounded-lg bg-surface-2 p-2 text-xs">
      <button className="font-semibold underline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>🔒 {L["lib.recordConsent"]}</button>
      {open ? (
        <div className="mt-2 space-y-2">
          <blockquote className="rounded bg-bg p-2">
            <p>{statement.km}</p>
            <p className="mt-1 text-muted">{statement.en}</p>
          </blockquote>
          <input className="input w-full text-xs" placeholder={L["lib.subject"]} value={name} onChange={(e) => setName(e.target.value)} />
          <label className="block">
            {L["lib.recording"]}
            <input type="file" accept="audio/*,video/*" className="mt-1 block text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> {L["lib.statementCheck"]}
          </label>
          <button
            className="btn btn-primary w-full py-1"
            disabled={busy || !file || !name.trim()}
            onClick={async () => {
              setBusy(true);
              const fd = new FormData();
              fd.set("recording", file!);
              fd.set("subjectName", name);
              fd.set("statementAccepted", String(ok));
              if (entity.type === "voice") fd.set("clone", "true");
              const r = await fetch(`/api/entities/${entity.id}/consent`, { method: "POST", body: fd });
              setBusy(false);
              if (!r.ok) onError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Failed");
              else setOpen(false);
              onDone();
            }}
          >
            {entity.type === "voice" ? `${L["lib.recordConsent"]} + ${L["lib.cloneVoice"]}` : L["lib.recordConsent"]}
          </button>
        </div>
      ) : null}
    </div>
  );
}
