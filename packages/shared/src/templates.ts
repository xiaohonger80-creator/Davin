import type { CompositionDoc, Layer } from "./composition";

/**
 * Free starter templates (gallery, onboarding, "Use this template"). Each is a plain composition built from the
 * built-in layer types (gradient, shape, text, caption, code:GradientTitle/GlassCard/BarChart), so it renders
 * with no paid generation: a first video costs only render credits (draft tier is free on every plan).
 */
export type TemplateCategory = "business" | "education" | "food" | "event" | "social" | "agriculture";

export type TemplateSpec = {
  id: string;
  category: TemplateCategory;
  aspect: "9:16" | "16:9" | "1:1";
  durationSec: number;
  title: { km: string; en: string };
  description: { km: string; en: string };
  /** Brand colours used by the preview card. */
  palette: [string, string, string];
  build: (o: { id: string; title?: string; brand?: string; color?: string }) => CompositionDoc;
};

const SIZE = { "9:16": [1080, 1920], "16:9": [1920, 1080], "1:1": [1080, 1080] } as const;

const base = (o: { id: string; title: string; aspect: keyof typeof SIZE; durationSec: number; colors: string[] }, layers: Layer[], captions?: Array<{ startSec: number; endSec: number; text: string }>): CompositionDoc => {
  const [width, height] = SIZE[o.aspect];
  const tracks: CompositionDoc["tracks"] = [
    { id: "bg", name: "Background", layers: [{ id: "L01_bg", name: "Background", type: "gradient", startSec: 0, durationSec: o.durationSec, props: { colors: o.colors, angle: 150, drift: true } }] },
    { id: "graphics", name: "Graphics", layers },
  ];
  if (captions?.length) {
    const capH = 120;
    tracks.push({
      id: "captions",
      name: "Captions",
      layers: [{ id: "L90_captions", name: "Captions", type: "caption", startSec: 0, durationSec: o.durationSec, box: { x: Math.round(width * 0.06), y: height - capH - Math.round(height * 0.08), width: Math.round(width * 0.88), height: capH }, props: { lines: captions, fontSize: width < 1200 ? 44 : 40 } }],
    });
  }
  return { id: o.id, version: 1, title: o.title, width, height, fps: 30, durationSec: o.durationSec, background: o.colors[0]!, fonts: ["Kantumruy Pro", "Inter"], tracks, audio: [] };
};

const text = (id: string, t: string, startSec: number, durationSec: number, box: Layer["box"], props: Record<string, unknown> = {}, enter: Layer["enter"] = { type: "slideUp", durationSec: 0.5 }): Layer => ({
  id,
  name: t.slice(0, 30),
  type: "text",
  startSec,
  durationSec,
  box,
  enter,
  exit: { type: "fade", durationSec: 0.3 },
  props: { text: t, fontSize: 72, ...props },
});

export const TEMPLATES: TemplateSpec[] = [
  {
    id: "shop-promo",
    category: "business",
    aspect: "9:16",
    durationSec: 12,
    title: { km: "ផ្សព្វផ្សាយហាង", en: "Shop promo" },
    description: { km: "វីដេអូបញ្ឈរសម្រាប់ TikTok/Reels៖ ឈ្មោះហាង ការបញ្ចុះតម្លៃ និងអាសយដ្ឋាន។", en: "Vertical TikTok/Reels promo: shop name, offer and address." },
    palette: ["#0F172A", "#7C3AED", "#F59E0B"],
    build: ({ id, title, brand, color }) => {
      const shop = brand || "ហាងរបស់ខ្ញុំ";
      return base({ id, title: title || `${shop} — Promo`, aspect: "9:16", durationSec: 12, colors: ["#0F172A", color || "#4C1D95", "#7C2D12"] }, [
        { id: "L02_title", name: "Shop name", type: "code", component: "builtin:GradientTitle", startSec: 0.2, durationSec: 11.6, box: { x: 60, y: 260, width: 960, height: 260 }, enter: { type: "slideUp", durationSec: 0.6 }, props: { text: shop, subtitle: "ថ្មី • New arrivals", fontSize: 110 } },
        { id: "L03_badge", name: "Offer badge", type: "shape", startSec: 2, durationSec: 9.8, box: { x: 240, y: 700, width: 600, height: 600 }, enter: { type: "pop", durationSec: 0.5 }, props: { shape: "circle", fill: "rgba(245,158,11,0.92)" } },
        text("L04_offer", "បញ្ចុះ ៣០%", 2.2, 9.6, { x: 200, y: 850, width: 680, height: 300 }, { fontSize: 104, color: "#1F1300" }, { type: "pop", durationSec: 0.5 }),
        text("L05_where", "📍 ផ្សារថ្មី ភ្នំពេញ", 6, 5.8, { x: 60, y: 1400, width: 960, height: 140 }, { fontSize: 64 }),
      ], [
        { startSec: 0.5, endSec: 5.5, text: `${shop} មានទំនិញថ្មីៗរាល់សប្ដាហ៍` },
        { startSec: 5.5, endSec: 11.8, text: "មកទិញថ្ងៃនេះ ទទួលបានការបញ្ចុះតម្លៃពិសេស!" },
      ]);
    },
  },
  {
    id: "lesson-explainer",
    category: "education",
    aspect: "16:9",
    durationSec: 14,
    title: { km: "មេរៀនពន្យល់", en: "Lesson explainer" },
    description: { km: "ចំណងជើង ចំណុចសំខាន់ៗ៣ និងក្រាហ្វសាមញ្ញ សម្រាប់គ្រូ និងសិស្ស។", en: "Title, three key points and a simple chart for teachers." },
    palette: ["#0B1026", "#1D4ED8", "#22D3EE"],
    build: ({ id, title, color }) =>
      base({ id, title: title || "មេរៀនថ្ងៃនេះ", aspect: "16:9", durationSec: 14, colors: ["#0B1026", color || "#1E3A8A", "#0E7490"] }, [
        { id: "L02_title", name: "Lesson title", type: "code", component: "builtin:GradientTitle", startSec: 0.2, durationSec: 13.6, box: { x: 120, y: 70, width: 1680, height: 200 }, enter: { type: "slideUp", durationSec: 0.6 }, props: { text: title || "មេរៀនថ្ងៃនេះ", subtitle: "Today's lesson", fontSize: 96 } },
        { id: "L03_card", name: "Points card", type: "code", component: "builtin:GlassCard", startSec: 1.2, durationSec: 12.6, box: { x: 120, y: 320, width: 860, height: 600 }, enter: { type: "pop", durationSec: 0.5 }, props: { label: "ចំណុចសំខាន់ • Key points" } },
        text("L04_p1", "① ស្វែងយល់ពីបញ្ហា", 2, 11.8, { x: 180, y: 440, width: 760, height: 120 }, { fontSize: 52, align: "left" }, { type: "slideRight", durationSec: 0.4 }),
        text("L05_p2", "② សាកល្បងដំណោះស្រាយ", 3.5, 10.3, { x: 180, y: 590, width: 760, height: 120 }, { fontSize: 52, align: "left" }, { type: "slideRight", durationSec: 0.4 }),
        text("L06_p3", "③ ពិនិត្យលទ្ធផល", 5, 8.8, { x: 180, y: 740, width: 760, height: 120 }, { fontSize: 52, align: "left" }, { type: "slideRight", durationSec: 0.4 }),
        { id: "L07_chart", name: "Chart", type: "code", component: "builtin:BarChart", startSec: 6, durationSec: 7.8, box: { x: 1060, y: 380, width: 740, height: 480 }, props: { values: [40, 65, 80, 95], labels: ["ស.១", "ស.២", "ស.៣", "ស.៤"] } },
      ]),
  },
  {
    id: "food-menu",
    category: "food",
    aspect: "1:1",
    durationSec: 10,
    title: { km: "ម៉ឺនុយអាហារ", en: "Food menu" },
    description: { km: "ម៉ឺនុយការ៉េសម្រាប់ Facebook៖ មុខម្ហូប តម្លៃ និងលេខទូរស័ព្ទ។", en: "Square Facebook menu: dishes, prices and phone number." },
    palette: ["#1C1917", "#B45309", "#FDE68A"],
    build: ({ id, title, brand, color }) =>
      base({ id, title: title || "ម៉ឺនុយថ្ងៃនេះ", aspect: "1:1", durationSec: 10, colors: ["#1C1917", color || "#78350F", "#451A03"] }, [
        text("L02_name", brand || "ហាងបាយខ្មែរ", 0.2, 9.6, { x: 60, y: 60, width: 960, height: 160 }, { fontSize: 88, color: "#FDE68A" }),
        { id: "L03_card", name: "Menu card", type: "code", component: "builtin:GlassCard", startSec: 0.8, durationSec: 9, box: { x: 80, y: 260, width: 920, height: 640 }, enter: { type: "pop", durationSec: 0.5 }, props: { label: "ម៉ឺនុយ • Menu" } },
        text("L04_d1", "បាយសាច់ជ្រូក ........ ៥០០០៛", 1.6, 8.2, { x: 130, y: 380, width: 820, height: 110 }, { fontSize: 50, align: "left" }, { type: "slideRight", durationSec: 0.4 }),
        text("L05_d2", "គុយទាវ ................ ៦០០០៛", 2.4, 7.4, { x: 130, y: 520, width: 820, height: 110 }, { fontSize: 50, align: "left" }, { type: "slideRight", durationSec: 0.4 }),
        text("L06_d3", "នំបញ្ចុក ............... ៤០០០៛", 3.2, 6.6, { x: 130, y: 660, width: 820, height: 110 }, { fontSize: 50, align: "left" }, { type: "slideRight", durationSec: 0.4 }),
        text("L07_tel", "☎ 012 345 678", 4.5, 5.3, { x: 60, y: 930, width: 960, height: 110 }, { fontSize: 56, color: "#FDE68A" }),
      ]),
  },
  {
    id: "event-invite",
    category: "event",
    aspect: "9:16",
    durationSec: 10,
    title: { km: "លិខិតអញ្ជើញកម្មវិធី", en: "Event invitation" },
    description: { km: "អញ្ជើញភ្ញៀវមកកម្មវិធី៖ ឈ្មោះកម្មវិធី កាលបរិច្ឆេទ និងទីកន្លែង។", en: "Invite guests: event name, date and place." },
    palette: ["#1E1B4B", "#BE185D", "#FBCFE8"],
    build: ({ id, title, color }) =>
      base({ id, title: title || "សូមគោរពអញ្ជើញ", aspect: "9:16", durationSec: 10, colors: ["#1E1B4B", color || "#831843", "#312E81"] }, [
        text("L02_kicker", "សូមគោរពអញ្ជើញ", 0.3, 9.5, { x: 60, y: 300, width: 960, height: 140 }, { fontSize: 64, color: "#FBCFE8" }),
        { id: "L03_title", name: "Event name", type: "code", component: "builtin:GradientTitle", startSec: 0.8, durationSec: 9, box: { x: 60, y: 520, width: 960, height: 300 }, enter: { type: "pop", durationSec: 0.6 }, props: { text: title || "ពិធីបើកហាងថ្មី", fontSize: 100 } },
        { id: "L04_line", name: "Divider", type: "shape", startSec: 1.5, durationSec: 8.3, box: { x: 340, y: 900, width: 400, height: 6 }, enter: { type: "wipe", durationSec: 0.6 }, props: { fill: "#FBCFE8", radius: 3 } },
        text("L05_date", "📅 ថ្ងៃសៅរ៍ ទី១៥ ខែមករា", 2.2, 7.6, { x: 60, y: 980, width: 960, height: 130 }, { fontSize: 60 }),
        text("L06_place", "📍 សណ្ឋាគារ​ ភ្នំពេញ", 3, 6.8, { x: 60, y: 1140, width: 960, height: 130 }, { fontSize: 60 }),
      ]),
  },
  {
    id: "social-tips",
    category: "social",
    aspect: "9:16",
    durationSec: 15,
    title: { km: "គន្លឹះ ៣ យ៉ាង", en: "3 quick tips" },
    description: { km: "ទម្រង់វីដេអូខ្លីពេញនិយម៖ ចំណាប់អារម្មណ៍ក្នុង ៣ វិនាទីដំបូង + គន្លឹះ៣។", en: "Popular short format: a 3-second hook plus three tips." },
    palette: ["#020617", "#0EA5E9", "#A3E635"],
    build: ({ id, title, color }) =>
      base({ id, title: title || "គន្លឹះ ៣ យ៉ាង", aspect: "9:16", durationSec: 15, colors: ["#020617", color || "#075985", "#14532D"] }, [
        text("L02_hook", "កុំធ្វើខុសដូចខ្ញុំ! 😮", 0, 3, { x: 60, y: 700, width: 960, height: 300 }, { fontSize: 100, color: "#A3E635" }, { type: "pop", durationSec: 0.3 }),
        text("L03_t1", "១. ចាប់ផ្ដើមតូចៗ", 3, 4, { x: 60, y: 760, width: 960, height: 200 }, { fontSize: 84 }),
        text("L04_t2", "២. ធ្វើរាល់ថ្ងៃ", 7, 4, { x: 60, y: 760, width: 960, height: 200 }, { fontSize: 84 }),
        text("L05_t3", "៣. វាស់លទ្ធផល", 11, 4, { x: 60, y: 760, width: 960, height: 200 }, { fontSize: 84 }),
      ], [
        { startSec: 0, endSec: 3, text: "មុននឹងចាប់ផ្ដើម ស្ដាប់គន្លឹះទាំងនេះសិន" },
        { startSec: 3, endSec: 7, text: "កុំព្យាយាមធ្វើច្រើនពេកក្នុងពេលតែមួយ" },
        { startSec: 7, endSec: 11, text: "ការធ្វើបន្តិចៗរាល់ថ្ងៃ ល្អជាងធ្វើច្រើនម្ដង" },
        { startSec: 11, endSec: 15, text: "កត់ត្រាលទ្ធផល ដើម្បីដឹងថាអ្វីដំណើរការ" },
      ]),
  },
  {
    id: "farm-report",
    category: "agriculture",
    aspect: "16:9",
    durationSec: 12,
    title: { km: "របាយការណ៍កសិកម្ម", en: "Farm report" },
    description: { km: "បង្ហាញទិន្នផលដំណាំជាក្រាហ្វ សម្រាប់សហគមន៍កសិករ ឬ NGO។", en: "Crop yields as a chart, for farmer groups and NGOs." },
    palette: ["#052E16", "#15803D", "#FDE047"],
    build: ({ id, title, color }) =>
      base({ id, title: title || "ទិន្នផលស្រូវ", aspect: "16:9", durationSec: 12, colors: ["#052E16", color || "#166534", "#3F6212"] }, [
        { id: "L02_title", name: "Title", type: "code", component: "builtin:GradientTitle", startSec: 0.2, durationSec: 11.6, box: { x: 120, y: 70, width: 1680, height: 200 }, enter: { type: "slideUp", durationSec: 0.6 }, props: { text: title || "ទិន្នផលស្រូវ", subtitle: "តោន/ហិកតា • t/ha", fontSize: 100 } },
        { id: "L03_card", name: "Chart card", type: "code", component: "builtin:GlassCard", startSec: 1, durationSec: 10.8, box: { x: 360, y: 300, width: 1200, height: 640 }, enter: { type: "pop", durationSec: 0.5 }, props: { label: "២០២២ – ២០២៦" } },
        { id: "L04_chart", name: "Chart", type: "code", component: "builtin:BarChart", startSec: 1.6, durationSec: 10.2, box: { x: 440, y: 400, width: 1040, height: 500 }, props: { values: [2.8, 3.1, 3.3, 3.8, 4.2], labels: ["២០២២", "២០២៣", "២០២៤", "២០២៥", "២០២៦"] } },
      ], [{ startSec: 1, endSec: 11.8, text: "ទិន្នផលកើនឡើងជារៀងរាល់ឆ្នាំ ដោយសារជីធម្មជាតិ" }]),
  },
];

export const templateById = (id: string) => TEMPLATES.find((t) => t.id === id);
