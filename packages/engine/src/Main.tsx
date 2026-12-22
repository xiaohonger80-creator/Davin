import React from "react";
import { AbsoluteFill, Audio, Sequence, useVideoConfig } from "remotion";
import { durationFrames, toFrames, type CompositionDoc } from "@kvaos/shared";
import { LayerView } from "./LayerView";
import { clipGain } from "./audio";
import { resolveSrc } from "./assets";
import "./fonts";

export type MainProps = {
  doc: CompositionDoc;
  /** Base URL for "asset:" sources. */
  assetBaseUrl: string;
  /** Code layers compiled to CommonJS by the worker, keyed by component path. */
  compiledLayers?: Record<string, string>;
};

/**
 * Renders ANY CompositionDoc. Davin never edits this file; it writes layers and JSON.
 * Tracks render bottom (index 0) to top. Every time is converted from seconds here.
 */
export const Main: React.FC<MainProps> = ({ doc, assetBaseUrl, compiledLayers }) => {
  const { fps } = useVideoConfig();
  // Solo: when any track is soloed, only soloed tracks play (separately for picture and sound).
  const visualSolo = doc.tracks.some((t) => t.solo);
  const audioSolo = doc.audio.some((a) => a.solo);
  return (
    <AbsoluteFill style={{ background: doc.background ?? "#000000", overflow: "hidden" }}>
      {doc.tracks
        .filter((track) => !track.hidden && (!visualSolo || track.solo))
        .map((track) => (
          <AbsoluteFill key={track.id}>
            {track.layers.filter((layer) => !layer.hidden).map((layer) => (
              <Sequence
                key={layer.id}
                from={toFrames(layer.startSec, fps)}
                durationInFrames={durationFrames(layer.durationSec, fps)}
                layout="none"
                name={layer.name || layer.id}
              >
                <LayerView layer={layer} assetBaseUrl={assetBaseUrl} compiledLayers={compiledLayers} />
              </Sequence>
            ))}
          </AbsoluteFill>
        ))}
      {doc.audio.map((track) =>
        track.muted || (audioSolo && !track.solo)
          ? null
          : track.clips.map((clip, i) => {
              const from = toFrames(clip.startSec, fps);
              return (
                <Sequence
                  key={clip.id ?? `${track.id}-${i}`}
                  from={from}
                  durationInFrames={clip.durationSec ? durationFrames(clip.durationSec, fps) : undefined}
                  layout="none"
                  name={`${track.kind}:${track.id}#${i}`}
                >
                  <Audio
                    src={resolveSrc(clip.src, assetBaseUrl)}
                    trimBefore={clip.trimStartSec ? toFrames(clip.trimStartSec, fps) : undefined}
                    playbackRate={clip.playbackRate ?? 1}
                    volume={(f) => clipGain(doc, track, clip, (from + f) / fps)}
                  />
                </Sequence>
              );
            }),
      )}
    </AbsoluteFill>
  );
};
