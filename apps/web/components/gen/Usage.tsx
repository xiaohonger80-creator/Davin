"use client";
import { useEffect, useState } from "react";
import { api, type Dict } from "./common";

type Row = { key: string | null; credits: number; jobs?: number; title?: string };
type Entry = { id: string; kind: string; amount: number; reason: string | null; modelId: string | null; agent: string | null; projectId: string | null; jobId: string | null; createdAt: string };
type Data = { balance: number; today: number; dailyCap: number; days: number; usage: { byProject: Row[]; byModel: Row[]; byAgent: Row[]; total?: number }; entries: Entry[] };
type Model = { id: string; name: string; kind: string; modes: string[]; pricing: { unit: string; credits: number }; free: boolean; status: string; reason?: string; latencyP50Sec: number };

export function Usage({ L }: { L: Dict }) {
  const [d, setD] = useState<Data | null>(null);
  const [models, setModels] = useState<Model[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<Data>("/api/usage").then(setD).catch((e) => setErr(e.message));
    api<{ models: Model[] }>("/api/models").then((r) => setModels(r.models)).catch(() => {});
  }, []);
  if (err) return <div role="alert" className="text-danger">{err}</div>;
  if (!d) return <div className="skeleton h-64 rounded-xl" />;
  const pct = d.dailyCap ? Math.min(100, Math.round((d.today / d.dailyCap) * 100)) : 0;
  const Table = ({ title, rows }: { title: string; rows: Row[] }) => {
    const max = Math.max(1, ...rows.map((r) => r.credits));
    return (
      <section className="card p-3">
        <h2 className="mb-2 font-semibold">{title}</h2>
        {!rows.length ? <p className="text-sm text-muted">—</p> : null}
        <ul className="space-y-1 text-sm">
          {rows.map((r) => (
            <li key={r.key ?? "none"} className="grid grid-cols-[1fr_auto] items-center gap-2">
              <span className="truncate">{r.title ?? r.key ?? "—"}</span>
              <b className="tabular-nums">{r.credits}</b>
              <span className="col-span-2 h-1.5 rounded bg-surface-2">
                <span className="block h-full rounded bg-accent" style={{ width: `${(r.credits / max) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      </section>
    );
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <div className="text-sm text-muted">{L["usage.balance"]}</div>
          <div className="text-3xl font-bold tabular-nums">{d.balance}</div>
          <div className="text-xs text-muted">{L["gen.credits"]}</div>
        </div>
        <div className="card p-4">
          <div className="text-sm text-muted">{L["usage.today"]}</div>
          <div className="text-3xl font-bold tabular-nums">{d.today}</div>
          <div className="mt-1 h-2 rounded bg-surface-2" role="meter" aria-valuenow={d.today} aria-valuemin={0} aria-valuemax={d.dailyCap} aria-label={L["usage.dailyCap"]}>
            <div className={`h-full rounded ${pct > 85 ? "bg-danger" : "bg-accent"}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="text-xs text-muted">{L["usage.dailyCap"]}: {d.dailyCap}</div>
        </div>
        <div className="card p-4 text-xs text-muted">{L["usage.note"]}</div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Table title={L["usage.byProject"]} rows={d.usage.byProject} />
        <Table title={L["usage.byModel"]} rows={d.usage.byModel} />
        <Table title={L["usage.byAgent"]} rows={d.usage.byAgent} />
      </div>
      {models ? (
        <section className="card overflow-x-auto p-3">
          <h2 className="mb-2 font-semibold">{L["usage.models"]}</h2>
          <table className="w-full text-sm">
            <tbody>
              {models.map((m) => (
                <tr key={m.id} className="border-t border-line">
                  <td className="py-1">{m.status === "up" ? "🟢" : m.status === "degraded" ? "🟡" : "🔴"} {m.name}</td>
                  <td className="text-muted">{m.kind} · {m.modes.join(", ")}</td>
                  <td className="tabular-nums">{m.pricing.credits}/{m.pricing.unit}</td>
                  <td className="text-xs text-muted">{m.free ? L["gen.free"] : ""} {m.reason ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
      <section className="card overflow-x-auto p-3">
        <h2 className="mb-2 font-semibold">{L["usage.entries"]}</h2>
        <table className="w-full text-xs">
          <tbody>
            {d.entries.map((e) => (
              <tr key={e.id} className="border-t border-line">
                <td className="py-1 text-muted">{new Date(e.createdAt).toLocaleString()}</td>
                <td>{e.kind}</td>
                <td className={`text-right tabular-nums ${e.amount < 0 ? "text-danger" : "text-success"}`}>{e.amount > 0 ? "+" : ""}{e.amount}</td>
                <td className="pl-2">{e.modelId ?? ""} {e.agent ? `· ${e.agent}` : ""}</td>
                <td className="text-muted">{e.reason ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
