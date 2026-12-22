"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

type N = { id: string; kind: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };

/** In-app notifications: refreshes every 20 s; opening the list marks them read. */
export function NotificationBell({ label, empty }: { label: string; empty: string }) {
  const [list, setList] = useState<N[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/notifications", { cache: "no-store" });
    if (!r.ok) return;
    const j = (await r.json()) as { notifications: N[]; unread: number };
    setList(j.notifications);
    setUnread(j.unread);
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 20_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const toggle = async () => {
    setOpen((o) => !o);
    if (!open && unread) {
      await fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "read" }) });
      setUnread(0);
    }
  };
  return (
    <div className="relative" ref={box}>
      <button className="btn relative px-2 py-1 text-sm" aria-label={`${label}${unread ? ` (${unread})` : ""}`} aria-expanded={open} onClick={() => void toggle()}>
        🔔{unread ? <span className="absolute -right-1 -top-1 rounded-full bg-danger px-1 text-[10px] text-white">{unread}</span> : null}
      </button>
      {open ? (
        <div className="card absolute right-0 z-50 mt-1 max-h-[70vh] w-80 overflow-auto p-2 text-sm shadow-lg" role="region" aria-label={label}>
          {list.length === 0 ? <p className="p-2 text-muted">{empty}</p> : null}
          <ul className="space-y-1">
            {list.map((n) => (
              <li key={n.id} className={`rounded-lg p-2 ${n.readAt ? "" : "bg-surface-2"}`}>
                {n.link ? <Link href={n.link} className="font-medium hover:underline" onClick={() => setOpen(false)}>{n.title}</Link> : <span className="font-medium">{n.title}</span>}
                {n.body ? <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-xs text-muted">{n.body}</p> : null}
                <time className="text-[11px] text-muted">{new Date(n.createdAt).toLocaleString()}</time>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
