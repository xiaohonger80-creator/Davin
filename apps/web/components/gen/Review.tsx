"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Dict } from "./common";

type C = { id: string; author: string; atSec: number; frame: number | null; text: string; resolved: boolean };
type Dec = { id: string; decision: "approve" | "changes"; name: string; note: string; createdAt: string };
type State = { title: string; tier: string; fps: number; durationSec: number; comments: C[]; decisions: Dec[] };

const tc = (frame: number, fps: number) => {
  const f = Math.round(fps);
  const s = Math.floor(frame / fps);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}:${String(frame % f).padStart(2, "0")}`;
};

/** Frame-accurate review: the comment is pinned to the frame on screen; clicking a comment seeks to the middle of that frame. */
export function Review({ sid, L }: { sid: string; L: Dict }) {
  const video = useRef<HTMLVideoElement>(null);
  const [st, setSt] = useState<State | null>(null);
  const [frame, setFrame] = useState(0);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => setSt(await api<State>(`/api/s/${sid}`)), [sid]);
  useEffect(() => {
    void load().catch((e) => setMsg({ ok: false, text: (e as Error).message }));
    setName(localStorage.getItem("kvaos.reviewer") ?? "");
  }, [load]);
  const fps = st?.fps ?? 30;

  // Track the exact frame on screen (requestVideoFrameCallback where available).
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let handle = 0;
    const rv = v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, m: { mediaTime: number }) => void) => number; cancelVideoFrameCallback?: (h: number) => void };
    const tick = (_: number, m: { mediaTime: number }) => {
      setFrame(Math.floor(m.mediaTime * fps + 1e-3));
      handle = rv.requestVideoFrameCallback!(tick);
    };
    const onTime = () => setFrame(Math.floor(v.currentTime * fps + 1e-3));
    if (rv.requestVideoFrameCallback) handle = rv.requestVideoFrameCallback(tick);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("seeked", onTime);
    return () => {
      if (handle && rv.cancelVideoFrameCallback) rv.cancelVideoFrameCallback(handle);
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("seeked", onTime);
    };
  }, [fps, st]);

  const seekFrame = (f: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = (Math.max(0, f) + 0.5) / fps;
  };
  const send = async (json: Record<string, unknown>) => {
    setMsg(null);
    localStorage.setItem("kvaos.reviewer", name);
    try {
      await api(`/api/s/${sid}`, { method: "POST", json: { name, ...json } });
      await load();
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return false;
    }
  };

  if (!st) return <div className="text-sm text-muted">{msg?.text ?? "…"}</div>;
  const last = st.decisions[0];
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <div className="space-y-2">
        <video ref={video} className="max-h-[70vh] w-full rounded-xl bg-black" src={`/api/s/${sid}/video`} controls playsInline preload="auto" />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button className="btn px-2 py-1" aria-label={L["review.prevFrame"]} onClick={() => seekFrame(frame - 1)}>◀︎ 1f</button>
          <span className="font-mono tabular-nums" aria-live="polite">{tc(frame, fps)} · {L["review.frame"]} {frame}</span>
          <button className="btn px-2 py-1" aria-label={L["review.nextFrame"]} onClick={() => seekFrame(frame + 1)}>1f ▶︎</button>
          <span className="text-xs text-muted">{st.tier} · {fps} fps</span>
        </div>
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            video.current?.pause();
            if (await send({ type: "comment", atSec: (frame + 0.5) / fps, text })) setText("");
          }}
        >
          <label className="block text-sm">
            {L["review.yourName"]}
            <input className="input mt-1 w-full" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </label>
          <label className="block text-sm">
            {L["review.commentAt"]} {tc(frame, fps)}
            <textarea className="input mt-1 w-full" rows={2} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} onFocus={() => video.current?.pause()} required />
          </label>
          <button className="btn btn-primary px-3 py-1 text-sm" disabled={!text.trim()}>{L["review.addComment"]}</button>
        </form>
      </div>
      <aside className="space-y-3">
        <section className="card space-y-2 p-3 text-sm" aria-labelledby="rv-decide">
          <h2 id="rv-decide" className="font-semibold">{L["review.decision"]}</h2>
          {last ? <p className={last.decision === "approve" ? "text-success" : "text-accent"}>{last.decision === "approve" ? "✅" : "✏️"} {last.name}: {last.decision === "approve" ? L["review.approved"] : L["review.changes"]}{last.note ? ` — ${last.note}` : ""}</p> : null}
          <textarea className="input w-full" rows={2} placeholder={L["review.note"]} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} aria-label={L["review.note"]} />
          <div className="flex gap-2">
            <button className="btn btn-primary flex-1 px-2 py-1" onClick={() => void send({ type: "decision", decision: "approve", note }).then((ok) => ok && setNote(""))}>✅ {L["review.approve"]}</button>
            <button className="btn flex-1 px-2 py-1" onClick={() => void send({ type: "decision", decision: "changes", note }).then((ok) => ok && setNote(""))}>✏️ {L["review.requestChanges"]}</button>
          </div>
        </section>
        {msg ? <div role="alert" className={`rounded-lg p-2 text-sm ${msg.ok ? "bg-success/10" : "bg-danger/10 text-danger"}`}>{msg.text}</div> : null}
        <section className="space-y-2" aria-labelledby="rv-comments">
          <h2 id="rv-comments" className="font-semibold">{L["review.comments"]} ({st.comments.length})</h2>
          <ul className="max-h-[50vh] space-y-2 overflow-auto text-sm">
            {st.comments.map((c) => {
              const f = c.frame ?? Math.round(c.atSec * fps);
              return (
                <li key={c.id}>
                  <button className={`w-full rounded-lg bg-surface-2 p-2 text-left ${f === frame ? "ring-2 ring-accent" : ""}`} onClick={() => seekFrame(f)}>
                    <span className="font-mono text-xs text-accent">{tc(f, fps)}</span> <b>{c.author}</b>
                    <span className="block whitespace-pre-wrap">{c.text}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </aside>
    </div>
  );
}
