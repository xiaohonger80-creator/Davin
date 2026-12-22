"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CompositionDoc } from "@kvaos/shared";

const Editor = dynamic(() => import("@monaco-editor/react").then((m) => m.Editor), { ssr: false, loading: () => <div className="skeleton h-full w-full" /> });
const DiffEditor = dynamic(() => import("@monaco-editor/react").then((m) => m.DiffEditor), { ssr: false, loading: () => <div className="skeleton h-full w-full" /> });

type Issue = { line: number; column: number; message: string };
type MonacoLike = { editor: { setModelMarkers: (m: unknown, owner: string, markers: unknown[]) => void }; MarkerSeverity: { Error: number } };

/**
 * Code tab for the selected code layer (layers/<Name>.tsx). Save (Ctrl/⌘ S) runs the Layer Code Rules + compile
 * check and shows errors inline; the Player keeps the last version that compiled. When Davin changed the file since
 * the user last accepted it, the change is shown as a diff to accept or reject.
 */
export function CodeTab({ projectId, doc, selection, onCompiled, t }: { projectId: string; doc: CompositionDoc; selection: string[]; onCompiled: () => void; t: (k: string) => string }) {
  const layer = doc.tracks.flatMap((x) => x.layers).find((l) => l.id === selection[0]);
  const fromSel = layer?.type === "code" && layer.component?.startsWith("layers/") ? layer.component : null;
  const files = [...new Set(doc.tracks.flatMap((x) => x.layers.map((l) => l.component ?? "")).filter((c) => c.startsWith("layers/")))];
  const [path, setPath] = useState<string | null>(fromSel ?? files[0] ?? null);
  useEffect(() => {
    if (fromSel) setPath(fromSel);
  }, [fromSel]);

  const [code, setCode] = useState("");
  const [saved, setSaved] = useState("");
  const [prev, setPrev] = useState<string | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [status, setStatus] = useState<string>("");
  const monacoRef = useRef<MonacoLike | null>(null);
  const modelRef = useRef<unknown>(null);

  const load = useCallback(async () => {
    if (!path) return;
    const r = await fetch(`/api/projects/${projectId}/layers?path=${encodeURIComponent(path)}`, { cache: "no-store" });
    if (!r.ok) return setStatus((await r.json()).error);
    const j = await r.json();
    setCode(j.content);
    setSaved(j.content);
    setPrev(j.prev);
    setIssues([]);
    setStatus("");
  }, [projectId, path]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const m = monacoRef.current;
    if (!m || !modelRef.current) return;
    m.editor.setModelMarkers(modelRef.current, "code_check", issues.map((i) => ({ startLineNumber: Math.max(1, i.line), startColumn: Math.max(1, i.column), endLineNumber: Math.max(1, i.line), endColumn: Math.max(1, i.column) + 200, message: i.message, severity: m.MarkerSeverity.Error })));
  }, [issues]);

  const save = useCallback(
    async (content: string) => {
      if (!path) return;
      setStatus("…");
      const r = await fetch(`/api/projects/${projectId}/layers?path=${encodeURIComponent(path)}`, { method: "PUT", body: content });
      const j = await r.json();
      if (!r.ok) return setStatus(j.error);
      setSaved(content);
      setPrev(null);
      setIssues(j.errors);
      setStatus(j.ok ? "✔ code_check" : `✖ ${j.errors.length} · ${t("ed.lastGood")}`);
      onCompiled();
    },
    [projectId, path, onCompiled, t],
  );

  if (!path) return <p className="p-3 text-sm text-muted">No code layers (layers/*.tsx) in this composition.</p>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line p-2 text-xs">
        <select className="rounded bg-surface-2 px-1 py-0.5" value={path} onChange={(e) => setPath(e.target.value)} aria-label="Code layer file">
          {files.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        {prev !== null ? (
          <>
            <span className="text-warning">🤖 {t("ed.davinChanged")}</span>
            <button className="btn btn-primary px-2 py-0.5 text-xs" onClick={async () => { await fetch(`/api/projects/${projectId}/layers?path=${encodeURIComponent(path)}&prev`, { method: "DELETE" }); setPrev(null); }}>✓ {t("ed.accept")}</button>
            <button className="btn px-2 py-0.5 text-xs" onClick={() => save(prev)}>✗ {t("ed.reject")}</button>
          </>
        ) : (
          <button className="btn px-2 py-0.5 text-xs" disabled={code === saved} onClick={() => save(code)}>💾 {t("studio.save")}</button>
        )}
        <span className={`truncate ${status.startsWith("✖") ? "text-danger" : "text-success"}`}>{status}</span>
      </div>
      <div className="min-h-0 flex-1">
        {prev !== null ? (
          <DiffEditor language="typescript" theme="vs-dark" original={prev} modified={code} options={{ readOnly: true, renderSideBySide: false, minimap: { enabled: false }, fontSize: 12 }} />
        ) : (
          <Editor
            language="typescript"
            path={`file:///${path}`}
            theme="vs-dark"
            value={code}
            onChange={(v) => setCode(v ?? "")}
            onMount={(ed, monaco) => {
              monacoRef.current = monaco as unknown as MonacoLike;
              modelRef.current = ed.getModel();
              // eslint-disable-next-line no-bitwise
              ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void save(ed.getValue()));
              (monaco.languages.typescript as unknown as { typescriptDefaults: { setDiagnosticsOptions: (o: unknown) => void } }).typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
            }}
            options={{ minimap: { enabled: false }, fontSize: 12, tabSize: 2 }}
          />
        )}
      </div>
      {issues.length ? (
        <ul role="alert" className="max-h-28 overflow-auto border-t border-line p-2 text-xs text-danger">
          {issues.map((i, k) => <li key={k}>{i.line}:{i.column} {i.message}</li>)}
        </ul>
      ) : null}
    </div>
  );
}
