"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type Dict } from "./gen/common";

type Settings = { email: boolean; telegramChatId: string | null; kinds: Record<string, boolean>; telegramAvailable: boolean };
type Key = { id: string; name: string; prefix: string; lastUsedAt: string | null; revokedAt: string | null; createdAt: string };
const KINDS = ["plan_ready", "render_done", "render_failed", "budget_80", "comment", "review", "published", "publish_failed"];

/** Notification settings and workspace API keys for the Davin MCP server. */
export function AccountSettings({ L, origin }: { L: Dict; origin: string }) {
  const [s, setS] = useState<Settings | null>(null);
  const [keys, setKeys] = useState<Key[]>([]);
  const [chat, setChat] = useState("");
  const [name, setName] = useState("Claude Code");
  const [fresh, setFresh] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    const n = await api<{ settings: Settings }>("/api/notifications");
    setS(n.settings);
    setChat(n.settings.telegramChatId ?? "");
    setKeys((await api<{ keys: Key[] }>("/api/keys")).keys);
  }, []);
  useEffect(() => void load().catch((e) => setMsg({ ok: false, text: (e as Error).message })), [load]);
  const save = async (v: Record<string, unknown>) => {
    setMsg(null);
    try {
      const r = await api<{ settings: Settings }>("/api/notifications", { method: "POST", json: { action: "settings", ...v } });
      setS((x) => (x ? { ...x, ...r.settings } : x));
      setMsg({ ok: true, text: L["acct.saved"]! });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  const keyAct = async (json: Record<string, unknown>) => {
    setMsg(null);
    try {
      const r = await api<{ key?: string }>("/api/keys", { method: "POST", json });
      if (r.key) setFresh(r.key);
      setKeys((await api<{ keys: Key[] }>("/api/keys")).keys);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  if (!s) return <div className="text-sm text-muted">{msg?.text ?? "…"}</div>;
  const cmd = `claude mcp add --transport http davin ${origin}/mcp --header "Authorization: Bearer ${fresh ?? "kvaos_…"}"`;
  return (
    <div className="space-y-6">
      {msg ? <div role={msg.ok ? "status" : "alert"} className={`rounded-lg p-2 text-sm ${msg.ok ? "bg-success/10 text-success" : "bg-danger/10 text-danger"}`}>{msg.text}</div> : null}
      <section className="card space-y-3 p-4 text-sm" aria-labelledby="acct-n">
        <h2 id="acct-n" className="text-lg font-semibold">{L["acct.notifications"]}</h2>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={s.email} onChange={(e) => void save({ email: e.target.checked })} /> {L["acct.email"]}
        </label>
        <fieldset className="grid gap-1 sm:grid-cols-2">
          <legend className="mb-1 text-muted">{L["acct.kinds"]}</legend>
          {KINDS.map((k) => (
            <label key={k} className="flex items-center gap-2">
              <input type="checkbox" checked={s.kinds[k] !== false} onChange={(e) => void save({ kinds: { [k]: e.target.checked } })} /> {L[`acct.k.${k}`] ?? k}
            </label>
          ))}
        </fieldset>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void save({ telegramChatId: chat.trim() || null }); }}>
          <label className="flex-1">Telegram chat id
            <input className="input mt-1 w-full" value={chat} inputMode="numeric" pattern="-?\d{3,20}" onChange={(e) => setChat(e.target.value)} placeholder="123456789" />
          </label>
          <button className="btn px-3 py-1">{L["acct.save"]}</button>
        </form>
        {!s.telegramAvailable ? <p className="text-xs text-muted">{L["acct.telegramOff"]}</p> : null}
      </section>

      <section className="card space-y-3 p-4 text-sm" aria-labelledby="acct-k">
        <h2 id="acct-k" className="text-lg font-semibold">{L["acct.apiKeys"]}</h2>
        <p className="text-muted">{L["acct.apiHint"]}</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void keyAct({ action: "create", name }); }}>
          <label className="flex-1">{L["acct.keyName"]}
            <input className="input mt-1 w-full" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required />
          </label>
          <button className="btn btn-primary px-3 py-1">{L["acct.newKey"]}</button>
        </form>
        {fresh ? (
          <div className="space-y-1 rounded-lg bg-warning/10 p-2">
            <p className="font-medium">{L["acct.copyOnce"]}</p>
            <code className="block select-all break-all rounded bg-bg p-2 text-xs">{fresh}</code>
          </div>
        ) : null}
        <div className="space-y-1">
          <p className="text-muted">{L["acct.connect"]}</p>
          <code className="block select-all break-all rounded bg-bg p-2 text-xs">{cmd}</code>
        </div>
        <ul className="space-y-1">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 p-2">
              <span><b>{k.name}</b> <code className="text-xs">{k.prefix}…</code> <span className="text-xs text-muted">{k.lastUsedAt ? `${L["acct.lastUsed"]} ${new Date(k.lastUsedAt).toLocaleString()}` : L["acct.neverUsed"]}</span></span>
              {k.revokedAt ? <span className="text-xs text-muted">{L["acct.revoked"]}</span> : <button className="btn px-2 py-0.5 text-xs" onClick={() => void keyAct({ action: "revoke", id: k.id })}>{L["acct.revoke"]}</button>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
