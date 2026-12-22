"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type Dict } from "./common";

type Mem = { id: string; scope: string; projectId: string | null; kind: string; key: string; value: string; uses: number; updatedAt: string };

/** Library → Memory tab: list, search and forget what Davin remembers. */
export function MemoryList({ L }: { L: Dict }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Mem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async (query: string) => {
    try {
      setList((await api<{ memories: Mem[] }>(`/api/memory${query ? `?q=${encodeURIComponent(query)}` : ""}`)).memories);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q, load]);
  const forget = async (id: string) => {
    setErr(null);
    try {
      await api(`/api/memory?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      setList((l) => l?.filter((m) => m.id !== id) ?? null);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{L["lib.memoryHint"]}</p>
      <input className="input w-full text-sm sm:w-80" type="search" placeholder={L["lib.search"]} aria-label={L["lib.search"]} value={q} onChange={(e) => setQ(e.target.value)} />
      {err ? <div role="alert" className="rounded-lg bg-danger/10 p-2 text-sm text-danger">{err}</div> : null}
      {list === null ? <div className="text-sm text-muted">…</div> : list.length === 0 ? <div className="text-sm text-muted">{L["lib.memoryEmpty"]}</div> : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {list.map((m) => (
            <li key={m.id} className="flex items-start gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span className="rounded bg-surface-2 px-1.5 py-0.5">{m.kind}</span>
                  <span>{m.scope === "project" ? "project" : m.scope}</span>
                  <span>· {m.uses}×</span>
                </div>
                <div className="mt-1 font-medium">{m.key}</div>
                <div className="break-words text-sm">{m.value}</div>
              </div>
              <button className="btn px-2 py-1 text-xs" onClick={() => void forget(m.id)} aria-label={`${L["lib.forget"]}: ${m.key}`}>{L["lib.forget"]}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}