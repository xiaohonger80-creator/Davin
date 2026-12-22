"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { applyOps, ensureClipIds, type CompositionDoc, type EditDiff, type EditOp } from "@kvaos/shared";

export type HistoryRow = { version: number; parentVersion: number | null; createdBy: string; summary: string; snapshotName: string | null; createdAt: string; isHead: boolean; onPath: boolean };
export type LastEdit = { version: number; diff: EditDiff; by: "user" | "davin" };

/**
 * Studio editor state. Every change goes through edit ops: applied locally first (instant feedback), then saved by
 * POST /edit as one version (one undo step). Edits are queued so each one is based on the version before it.
 */
export function useEditor(projectId: string, initialDoc: CompositionDoc, initialVersion: number) {
  const [doc, setDocRaw] = useState<CompositionDoc>(() => ensureClipIds(structuredClone(initialDoc)));
  const [version, setVersion] = useState(initialVersion);
  const [canUndo, setCanUndo] = useState(initialVersion > 1);
  const [canRedo, setCanRedo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastEdit, setLastEdit] = useState<LastEdit | null>(null);
  const [historyTick, setHistoryTick] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const state = useRef({ doc, version });
  state.current = { doc, version };

  const setDoc = useCallback((d: CompositionDoc) => setDocRaw(ensureClipIds(structuredClone(d))), []);

  const reload = useCallback(async () => {
    const [c, h] = await Promise.all([
      fetch(`/api/projects/${projectId}/composition`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/projects/${projectId}/history`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ]);
    if (c) {
      setDoc(c.doc);
      setVersion(c.version);
    }
    if (h) {
      setCanUndo(h.canUndo);
      setCanRedo(h.canRedo);
    }
    setHistoryTick((n) => n + 1);
    return c as { version: number; doc: CompositionDoc } | null;
  }, [projectId, setDoc]);

  /** Apply ops. Returns false (and shows the error) when an op is not valid; nothing is saved then. */
  const apply = useCallback(
    (ops: EditOp[] | Array<Record<string, unknown>>, summary?: string): Promise<boolean> => {
      let local: ReturnType<typeof applyOps>;
      try {
        local = applyOps(state.current.doc, ops as unknown[], summary);
      } catch (e) {
        setError((e as Error).message);
        return Promise.resolve(false);
      }
      setError(null);
      setDocRaw(local.doc);
      state.current = { doc: local.doc, version: state.current.version };
      const run = async () => {
        const r = await fetch(`/api/projects/${projectId}/edit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ops, summary, baseVersion: state.current.version }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          setError(j.error ?? `HTTP ${r.status}`);
          await reload();
          return false;
        }
        state.current = { doc: state.current.doc, version: j.version };
        setVersion(j.version);
        setCanUndo(true);
        setCanRedo(false);
        setLastEdit({ version: j.version, diff: j.diff, by: "user" });
        setHistoryTick((n) => n + 1);
        return true;
      };
      const p = queue.current.then(run, run);
      queue.current = p;
      return p;
    },
    [projectId, reload],
  );

  const step = useCallback(
    async (action: "undo" | "redo" | "restore", body?: unknown) => {
      await queue.current.catch(() => undefined);
      const r = await fetch(`/api/projects/${projectId}/history/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(j.error ?? `HTTP ${r.status}`);
        return false;
      }
      setError(null);
      setDoc(j.doc);
      setVersion(j.version);
      setCanUndo(j.canUndo);
      setCanRedo(j.canRedo);
      setLastEdit(null);
      setHistoryTick((n) => n + 1);
      return true;
    },
    [projectId, setDoc],
  );

  return useMemo(
    () => ({
      doc,
      version,
      canUndo,
      canRedo,
      error,
      setError,
      lastEdit,
      setLastEdit,
      historyTick,
      apply,
      undo: () => step("undo"),
      redo: () => step("redo"),
      restore: (v: number) => step("restore", { version: v }),
      reload,
      /** Replace the whole doc (JSON tab): saved as a version through PUT /composition. */
      saveWhole: async (d: CompositionDoc) => {
        await queue.current.catch(() => undefined);
        const r = await fetch(`/api/projects/${projectId}/composition`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return { ok: false as const, errors: (j.errors as string[]) ?? [j.error ?? `HTTP ${r.status}`] };
        setDoc(j.doc);
        setVersion(j.version);
        setCanUndo(true);
        setCanRedo(false);
        setHistoryTick((n) => n + 1);
        return { ok: true as const, version: j.version as number };
      },
    }),
    [doc, version, canUndo, canRedo, error, lastEdit, historyTick, apply, step, reload, projectId, setDoc],
  );
}

export type Editor = ReturnType<typeof useEditor>;
