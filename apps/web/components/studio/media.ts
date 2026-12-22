"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type AssetMeta = {
  durationSec?: number;
  video?: { width: number; height: number; fps: number };
  proxy?: string;
  peaks?: string;
  filmstrip?: { path: string; everySec: number; count: number; cols: number; w: number; h: number };
  tts?: { text?: string; provider?: string };
  docType?: string;
  pages?: number;
  charCount?: number;
  lineCount?: number;
  preview?: string;
};
export type Asset = { id: string; kind: string; path: string; originalName: string; sizeBytes: number; thumbPath: string | null; meta: AssetMeta };

/**
 * Lazy waveform peaks and filmstrip thumbnails for the timeline. A derivative that does not exist yet is made on
 * first view (POST /assets/:id/peaks|filmstrip) and fetched once; `tick` changes when something new has loaded.
 */
export function useMediaCache(projectId: string, assets: Asset[], onMeta: (id: string, meta: AssetMeta) => void) {
  const base = `/api/files/${projectId}`;
  const peaks = useRef(new Map<string, { perSec: number; data: Uint8Array } | "loading" | "failed">());
  const strips = useRef(new Map<string, { img: HTMLImageElement; fs: NonNullable<AssetMeta["filmstrip"]> } | "loading" | "failed">());
  const [tick, setTick] = useState(0);
  const byRef = useRef(new Map<string, Asset>());
  useEffect(() => {
    byRef.current = new Map(assets.map((a) => [`asset:${a.path}`, a]));
  }, [assets]);

  const derive = useCallback(
    async (a: Asset, what: "peaks" | "filmstrip") => {
      const r = await fetch(`/api/projects/${projectId}/assets/${a.id}/${what}`, { method: "POST" });
      if (!r.ok) return null;
      const meta = (await r.json()).meta as AssetMeta;
      onMeta(a.id, meta);
      return meta;
    },
    [projectId, onMeta],
  );

  const getPeaks = useCallback(
    (src: string) => {
      const a = byRef.current.get(src);
      if (!a || a.kind === "image") return null;
      const cur = peaks.current.get(a.id);
      if (cur && cur !== "loading" && cur !== "failed") return cur;
      if (!cur) {
        peaks.current.set(a.id, "loading");
        void (async () => {
          try {
            const meta = a.meta.peaks ? a.meta : await derive(a, "peaks");
            if (!meta?.peaks) throw new Error("no peaks");
            const j = await (await fetch(`${base}/${meta.peaks}`)).json();
            const bin = atob(j.data);
            const data = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
            peaks.current.set(a.id, { perSec: j.perSec, data });
          } catch {
            peaks.current.set(a.id, "failed");
          }
          setTick((n) => n + 1);
        })();
      }
      return null;
    },
    [base, derive],
  );

  const getStrip = useCallback(
    (src: string) => {
      const a = byRef.current.get(src);
      if (!a || a.kind !== "video") return null;
      const cur = strips.current.get(a.id);
      if (cur && cur !== "loading" && cur !== "failed") return cur;
      if (!cur) {
        strips.current.set(a.id, "loading");
        void (async () => {
          try {
            const meta = a.meta.filmstrip ? a.meta : await derive(a, "filmstrip");
            if (!meta?.filmstrip) throw new Error("no filmstrip");
            const img = new Image();
            img.src = `${base}/${meta.filmstrip.path}`;
            await img.decode();
            strips.current.set(a.id, { img, fs: meta.filmstrip });
          } catch {
            strips.current.set(a.id, "failed");
          }
          setTick((n) => n + 1);
        })();
      }
      return null;
    },
    [base, derive],
  );

  return { getPeaks, getStrip, tick };
}
