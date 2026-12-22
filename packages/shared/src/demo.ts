import type { CompositionDoc } from "./composition";

/**
 * Demo composition used by the seed script, the render CLI and the golden-frame tests.
 * Media sources use the "asset:" scheme; the engine resolves them against assetBaseUrl.
 */
export const makeDemoComposition = (overrides: Partial<CompositionDoc> = {}): CompositionDoc => ({
  id: "demo",
  version: 1,
  title: "Demo — សួស្តី ពិភពលោក",
  width: 1920,
  height: 1080,
  fps: 30,
  durationSec: 12,
  background: "#0B1026",
  fonts: ["Kantumruy Pro", "Inter"],
  tracks: [
    {
      id: "bg",
      name: "Background",
      layers: [
        {
          id: "L01_bg",
          name: "Gradient background",
          type: "gradient",
          startSec: 0,
          durationSec: 12,
          props: { colors: ["#0B1026", "#1A1446", "#3A1650"], angle: 135, drift: true },
        },
      ],
    },
    {
      id: "media",
      name: "Media",
      layers: [
        {
          id: "L02_clip",
          name: "Video clip",
          type: "video",
          src: "asset:demo/clip.mp4",
          startSec: 5.5,
          durationSec: 6,
          volume: 0,
          fit: "cover",
          box: { x: 1060, y: 300, width: 720, height: 405 },
          enter: { type: "slideLeft", durationSec: 0.6 },
          exit: { type: "fade", durationSec: 0.4 },
          props: { radius: 18, border: "rgba(120,140,255,0.35)" },
        },
      ],
    },
    {
      id: "graphics",
      name: "Graphics",
      layers: [
        {
          id: "L03_title",
          name: "Khmer title",
          type: "code",
          component: "builtin:GradientTitle",
          startSec: 0.3,
          durationSec: 11.5,
          box: { x: 160, y: 80, width: 1600, height: 200 },
          enter: { type: "slideUp", durationSec: 0.6 },
          exit: { type: "fade", durationSec: 0.4 },
          props: { text: "សួស្តី ពិភពលោក", subtitle: "Davin", fontSize: 110 },
        },
        {
          id: "L04_card",
          name: "Chart card",
          type: "code",
          component: "builtin:GlassCard",
          startSec: 1.5,
          durationSec: 10.3,
          box: { x: 140, y: 300, width: 840, height: 560 },
          enter: { type: "pop", durationSec: 0.5 },
          exit: { type: "fade", durationSec: 0.4 },
          props: { label: "ទិន្នផលស្រូវ (តោន/ហិកតា)" },
        },
        {
          id: "L05_chart",
          name: "Bar chart",
          type: "code",
          component: "builtin:BarChart",
          startSec: 2,
          durationSec: 9.8,
          box: { x: 200, y: 400, width: 720, height: 420 },
          exit: { type: "fade", durationSec: 0.4 },
          props: {
            values: [2.1, 2.6, 3.0, 3.4, 3.9],
            labels: ["២០២០", "២០២១", "២០២២", "២០២៣", "២០២៤"],
          },
        },
        {
          id: "L06_caption",
          name: "Caption",
          type: "caption",
          startSec: 1,
          durationSec: 10.8,
          box: { x: 260, y: 930, width: 1400, height: 100 },
          props: {
            lines: [
              { startSec: 0, endSec: 4.5, text: "សួស្តី! នេះជាវីដេអូសាកល្បងដំបូងរបស់យើង។" },
              { startSec: 4.5, endSec: 10.8, text: "រូបភាព អក្សរ ក្រាហ្វ និងសំឡេង ទាំងអស់ធ្វើពីកូដ។" },
            ],
          },
        },
      ],
    },
  ],
  audio: [
    {
      id: "voice",
      kind: "voice",
      clips: [{ src: "asset:demo/voice.wav", startSec: 1, fadeInSec: 0.05, fadeOutSec: 0.2 }],
    },
    {
      id: "music",
      kind: "music",
      gainDb: -8,
      duckUnder: "voice",
      duckDb: -12,
      clips: [{ src: "asset:demo/music.wav", startSec: 0, durationSec: 12, fadeInSec: 1, fadeOutSec: 1.5 }],
    },
  ],
  ...overrides,
});
