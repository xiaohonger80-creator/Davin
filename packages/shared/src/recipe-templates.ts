import type { CompositionDoc, Layer, Track } from "./composition";

/**
 * 14 ready-made FULL Layer-based video templates — one for every recipe Davin supports.
 * Built solely from built-in engine layers (gradient, shape, text, caption, image, video, and the
 * 10 animated builtin:* Remotion components), so every template previews & renders immediately with $0 paid generation.
 */

export const RECIPE_TEMPLATE_IDS = [
  "motion_graphics_explainer",
  "khmer_story_2d",
  "cinematic_short_film",
  "ugc_product_ad",
  "app_promo",
  "avatar_presenter",
  "photo_to_cinematic",
  "music_video",
  "podcast_to_clips",
  "talking_head_cleanup",
  "video_translation",
  "multicam_event",
  "viral_remake",
  "custom",
] as const;

export type RecipeTemplateId = (typeof RECIPE_TEMPLATE_IDS)[number];

export type RecipeTemplatePalette = { bg: string; colors: string[]; accent: string };

export type RecipeTemplateInput = {
  id?: string;
  title?: string;
  subtitle?: string;
  brand?: string;
  aspect?: "9:16" | "16:9" | "1:1";
  durationSec?: number;
  fps?: number;
  palette?: RecipeTemplatePalette;
  segments?: Array<{ heading?: string; text: string }>;
  chartData?: { values: number[]; labels: string[] } | null;
  mediaAssets?: Array<{ path: string; kind: "image" | "video"; durationSec?: number }>;
  audioAsset?: { path: string; durationSec?: number } | null;
  customLayerComponent?: string;
  ctaText?: string;
};

export type RecipeTemplateSpec = {
  id: RecipeTemplateId;
  title: { km: string; en: string };
  description: { km: string; en: string };
  defaultAspect: "9:16" | "16:9" | "1:1";
  defaultDurationSec: number;
  palette: RecipeTemplatePalette;
  keywords: RegExp;
  defaultSegments: Array<{ heading: string; text: string }>;
  badgeValue: string;
  badgeLabel: string;
  lowerThirdSubtitle: string;
  ctaText: string;
  style:
    | "explainer"
    | "storybook"
    | "cinema"
    | "ugc"
    | "app"
    | "presenter"
    | "kenburns"
    | "music"
    | "podcast"
    | "vlog"
    | "translate"
    | "multicam"
    | "viral"
    | "custom";
};

const SIZES = { "9:16": [1080, 1920], "16:9": [1920, 1080], "1:1": [1080, 1080] } as const;

export const RECIPE_TEMPLATES: RecipeTemplateSpec[] = [
  {
    id: "motion_graphics_explainer",
    title: { km: "វីដេអូពន្យល់ Motion Graphics", en: "Motion-graphics explainer" },
    description: { km: "ចំណងជើង, ជំពូក, កាតពន្យល់, តួលេខ, ក្រាហ្វ, ប្រភព និង captions។", en: "Title, chapters, glass cards, KPI badge, chart, source lower-third & captions." },
    defaultAspect: "16:9",
    defaultDurationSec: 30,
    palette: { bg: "#0B1026", colors: ["#0B1026", "#1E3A8A", "#0E7490"], accent: "#38BDF8" },
    keywords: /explainer|explain|tutorial|lesson|data|chart|ពន្យល់|មេរៀន|ក្រាហ្វ|ទិន្នន័យ/i,
    defaultSegments: [
      { heading: "បញ្ហា", text: "ស្វែងយល់ពីចំណុចសំខាន់ៗដែលមនុស្សភាគច្រើនមិនទាន់ដឹង។" },
      { heading: "ដំណោះស្រាយ", text: "អនុវត្តតាមជំហានងាយៗ ដោយផ្អែកលើទិន្នន័យពិត។" },
      { heading: "សរុប", text: "ចាប់ផ្ដើមអនុវត្តថ្ងៃនេះ ដើម្បីទទួលបានលទ្ធផលល្អប្រសើរ។" },
    ],
    badgeValue: "3x",
    badgeLabel: "ប្រសិទ្ធភាព",
    lowerThirdSubtitle: "Davin Explainer • Verified layout",
    ctaText: "ចុច Follow ដើម្បីមើលបន្ថែម",
    style: "explainer",
  },
  {
    id: "khmer_story_2d",
    title: { km: "រឿងនិទានខ្មែរ 2D", en: "Khmer 2D story" },
    description: { km: "ឆាករឿងនិទានខ្មែរ 2D, ប្រអប់សន្ទនា, ឈ្មោះអ្នកនិទាន, captions និងមេរៀនចុងក្រោយ។", en: "2D storybook stage, dialogue quote cards, narrator tag, story captions & moral outro." },
    defaultAspect: "9:16",
    defaultDurationSec: 45,
    palette: { bg: "#1C1404", colors: ["#2E1065", "#78350F", "#B45309"], accent: "#FBBF24" },
    keywords: /khmer\s*story|2d|cartoon|fable|funny\s*story|រឿងនិទាន|តុក្កតា|កំប្លែង|រឿងខ្មែរ/i,
    defaultSegments: [
      { heading: "ឈុតទី ១", text: "កាលពីព្រេងនាយ នៅក្នុងភូមិមួយដ៏ស្រស់ស្អាត មានអ្នកភូមិម្នាក់ឈ្លាសវៃ។" },
      { heading: "ឈុតទី ២", text: "ថ្ងៃមួយ មានបញ្ហាកើតឡើង ធ្វើឱ្យគ្រប់គ្នាភ្ញាក់ផ្អើល និងជួយគិតគូរ។" },
      { heading: "មេរៀន", text: "សាមគ្គីភាព និងប្រាជ្ញា តែងតែនាំមកនូវជោគជ័យជានិច្ច។" },
    ],
    badgeValue: "EP.01",
    badgeLabel: "រឿងនិទានខ្មែរ",
    lowerThirdSubtitle: "អ្នកនិទានរឿង • Khmer 2D",
    ctaText: "ចែករំលែករឿងនេះទៅមិត្តភក្ដិ!",
    style: "storybook",
  },
  {
    id: "cinematic_short_film",
    title: { km: "ខ្សែភាពយន្តខ្លីបែបភាពយន្ត", en: "Cinematic short film" },
    description: { km: "របារ letterbox, Act I/II/III, ឆាកភាពយន្ត, credits lower-third និងអេក្រង់បញ្ចប់។", en: "Letterbox bars, Act I/II/III banners, film frames, credits & cinematic outro." },
    defaultAspect: "16:9",
    defaultDurationSec: 60,
    palette: { bg: "#07090F", colors: ["#07090F", "#1E1B4B", "#3B0764"], accent: "#F59E0B" },
    keywords: /cinematic|short\s*film|movie|trailer|drama|film|ភាពយន្ត|រឿងខ្លី|ស៊ីនេម៉ា/i,
    defaultSegments: [
      { heading: "ACT I · ការចាប់ផ្ដើម", text: "ព្រឹកព្រលឹមលើទឹកដីកម្ពុជា — ដំណើរមួយចាប់ផ្ដើម។" },
      { heading: "ACT II · ឧបសគ្គ", text: "រាល់ជំហានសុទ្ធតែជាការសាកល្បងចិត្ត និងក្តីសង្ឃឹម។" },
      { heading: "ACT III · លទ្ធផល", text: "នៅទីបំផុត ពន្លឺថ្មីក៏បើកទ្វារចូលមក។" },
    ],
    badgeValue: "4K",
    badgeLabel: "CINEMA",
    lowerThirdSubtitle: "Directed by Davin Studio",
    ctaText: "THE END • សូមអរគុណ",
    style: "cinema",
  },
  {
    id: "ugc_product_ad",
    title: { km: "ពាណិជ្ជកម្មផលិតផលបែប UGC", en: "UGC product ad" },
    description: { km: "Hook 3 វិនាទី, ផលិតផល, បញ្ចុះតម្លៃ, មតិអតិថិជន និងប៊ូតុងទិញឥឡូវ។", en: "3-second hook, product card, discount badge, review quote & CTA button." },
    defaultAspect: "9:16",
    defaultDurationSec: 20,
    palette: { bg: "#180A2E", colors: ["#0F172A", "#581C87", "#9A3412"], accent: "#F59E0B" },
    keywords: /ugc|product\s*ad|promo|sale|discount|shop|buy|ផ្សាយពាណិជ្ជកម្ម|លក់|ផលិតផល|បញ្ចុះតម្លៃ|ហាង/i,
    defaultSegments: [
      { heading: "Hook", text: "កុំទាន់ទិញ មុនពេលអ្នកបានឃើញផលិតផលនេះ!" },
      { heading: "អត្ថប្រយោជន៍", text: "គុណភាពល្អ ប្រើបានយូរ និងសន្សំសំចៃពេលវេលា។" },
      { heading: "ការផ្ដល់ជូន", text: "កម្ម៉ង់ថ្ងៃនេះ ទទួលបានតម្លៃពិសេសភ្លាមៗ!" },
    ],
    badgeValue: "-30%",
    badgeLabel: "ថ្ងៃនេះប៉ុណ្ណោះ",
    lowerThirdSubtitle: "Verified Customer Review",
    ctaText: "ទិញឥឡូវនេះ!",
    style: "ugc",
  },
  {
    id: "app_promo",
    title: { km: "វីដេអូផ្សព្វផ្សាយកម្មវិធី/គេហទំព័រ", en: "App or website promo" },
    description: { km: "Hero title, ផ្ទាំង UI, មុខងារសំខាន់ៗ, ក្រាហ្វកំណើន និង CTA ទាញយក។", en: "Hero title, UI showcase card, feature badges, growth chart & CTA." },
    defaultAspect: "16:9",
    defaultDurationSec: 30,
    palette: { bg: "#020617", colors: ["#020617", "#1D4ED8", "#4F46E5"], accent: "#22D3EE" },
    keywords: /app|website|saas|software|platform|startup|កម្មវិធី|គេហទំព័រ|វេបសាយ|អែប/i,
    defaultSegments: [
      { heading: "ណែនាំ", text: "កម្មវិធីថ្មីដែលជួយឱ្យការងាររបស់អ្នកលឿនជាងមុន ១០ ដង។" },
      { heading: "មុខងារ", text: "ងាយប្រើ រចនាស្អាត និងដំណើរការបានគ្រប់ឧបករណ៍។" },
      { heading: "សាកល្បង", text: "ចុះឈ្មោះដោយឥតគិតថ្លៃថ្ងៃនេះ!" },
    ],
    badgeValue: "10x",
    badgeLabel: "លឿនជាងមុន",
    lowerThirdSubtitle: "Available on Web & Mobile",
    ctaText: "សាកល្បងឥតគិតថ្លៃ!",
    style: "app",
  },
  {
    id: "avatar_presenter",
    title: { km: "រូបថតនិយាយ (Avatar)", en: "Avatar presenter" },
    description: { km: "ស៊ុមអ្នកបង្ហាញ, ឈ្មោះ/តួនាទី, ចំណុចសង្ខេប, progress bar និង captions។", en: "Presenter stage, name lower-third, key points, progress bar & captions." },
    defaultAspect: "9:16",
    defaultDurationSec: 30,
    palette: { bg: "#0F172A", colors: ["#0F172A", "#1E293B", "#312E81"], accent: "#A78BFA" },
    keywords: /avatar|presenter|talking\s*photo|spokesperson|រូបថតនិយាយ|អ្នកនិយាយ|ពិធីករ/i,
    defaultSegments: [
      { heading: "សួស្តី", text: "សួស្តីអ្នកទាំងអស់គ្នា ថ្ងៃនេះខ្ញុំនឹងចែករំលែកព័ត៌មានសំខាន់មួយ។" },
      { heading: "ចំណុចសំខាន់", text: "ដំណោះស្រាយងាយស្រួលដែលអ្នកអាចចាប់ផ្ដើមភ្លាមៗ។" },
      { heading: "បញ្ចប់", text: "សូមអរគុណសម្រាប់ការទស្សនា កុំភ្លេច Subscribe!" },
    ],
    badgeValue: "LIVE",
    badgeLabel: "AI Presenter",
    lowerThirdSubtitle: "Host • Davin Studio",
    ctaText: "ទាក់ទងមកយើងថ្ងៃនេះ",
    style: "presenter",
  },
  {
    id: "photo_to_cinematic",
    title: { km: "ធ្វើចលនារូបថតបែបភាពយន្ត", en: "Photo to cinematic" },
    description: { km: "រូបថតពេញអេក្រង់មាន Ken Burns zoom/pan, ស៊ុមភាពយន្ត និងអត្ថបទអារម្មណ៍។", en: "Full-bleed photo with Ken Burns motion keyframes, letterbox & poetic overlay." },
    defaultAspect: "9:16",
    defaultDurationSec: 20,
    palette: { bg: "#090D16", colors: ["#090D16", "#334155", "#7C2D12"], accent: "#FDBA74" },
    keywords: /photo\s*to\s*cinematic|animate\s*photo|ken\s*burns|slideshow|រូបថត|ធ្វើចលនា|ស្លាយ/i,
    defaultSegments: [
      { heading: "ការចងចាំ", text: "រាល់រូបថតនីមួយៗ សុទ្ធតែមានរឿងរ៉ាវដ៏មានតម្លៃ។" },
      { heading: "ពេលវេលា", text: "រក្សាទុកអនុស្សាវរីយ៍ល្អៗឱ្យនៅជាមួយអ្នកជានិច្ច។" },
    ],
    badgeValue: "HD",
    badgeLabel: "MOTION",
    lowerThirdSubtitle: "Cinematic Photo Reel",
    ctaText: "រក្សាទុកអនុស្សាវរីយ៍",
    style: "kenburns",
  },
  {
    id: "music_video",
    title: { km: "វីដេអូចម្រៀង (MV)", en: "Music video" },
    description: { km: "Waveform equalizer, ចំណងជើងបទ/សិល្បករ, lyric captions និងចង្វាក់ភ្លើង neon។", en: "Animated waveform equalizer, song/artist lower-third, lyric captions & neon backdrop." },
    defaultAspect: "16:9",
    defaultDurationSec: 45,
    palette: { bg: "#0B0418", colors: ["#0B0418", "#581C87", "#BE185D"], accent: "#38BDF8" },
    keywords: /music\s*video|\bmv\b|song|lyrics|beat|បទចម្រៀង|ចម្រៀង|ភ្លេង|អត្ថបទចម្រៀង/i,
    defaultSegments: [
      { heading: "INTRO", text: "♪ តន្ត្រីចាប់ផ្ដើមបន្លឺឡើង..." },
      { heading: "VERSE", text: "♪ រាត្រីដ៏ស្រស់ស្អាត ពន្លឺផ្កាយរះពេញមេឃា ♪" },
      { heading: "CHORUS", text: "♪ រត់ទៅតាមក្តីស្រមៃ កុំបោះបង់ឡើយ ♪" },
    ],
    badgeValue: "♫",
    badgeLabel: "ORIGINAL",
    lowerThirdSubtitle: "Official Music Visual",
    ctaText: "Subscribe ដើម្បីស្ដាប់បទថ្មី",
    style: "music",
  },
  {
    id: "podcast_to_clips",
    title: { km: "កាត់ Podcast ជាវីដេអូខ្លី", en: "Podcast to clips" },
    description: { km: "Hook ខាងលើ, ឆាកអ្នកនិយាយ, waveform bars, ឈ្មោះភ្ញៀវ, captions និង progress bar។", en: "Top hook banner, speaker stage, waveform bars, guest tag, bold captions & progress bar." },
    defaultAspect: "9:16",
    defaultDurationSec: 45,
    palette: { bg: "#09090B", colors: ["#09090B", "#1E1B4B", "#0F766E"], accent: "#2DD4BF" },
    keywords: /podcast|clip|interview|ផតខាស|សម្ភាសន៍|ឃ្លីប/i,
    defaultSegments: [
      { heading: "CLIP #1", text: "«អ្វីដែលសំខាន់បំផុត មិនមែនដើមទុនទេ ប៉ុន្តែជាភាពតស៊ូ!»" },
      { heading: "KEY IDEA", text: "ចាប់ផ្ដើមពីអ្វីដែលអ្នកមាន ហើយរៀនកែលម្អរាល់ថ្ងៃ។" },
    ],
    badgeValue: "CLIP",
    badgeLabel: "HIGHLIGHT",
    lowerThirdSubtitle: "Podcast Guest • Episode",
    ctaText: "មើលភាគពេញលើ YouTube",
    style: "podcast",
  },
  {
    id: "talking_head_cleanup",
    title: { km: "សម្អាតវីដេអូនិយាយ (Vlog)", en: "Talking-head cleanup" },
    description: { km: "ស៊ុមវីដេអូស្អាត, ស្លាកប្រធានបទ, កាតសង្ខេប, progress bar និង captions ច្បាស់។", en: "Clean speaker frame, topic pill, speaker tag, takeaway card & crisp captions." },
    defaultAspect: "9:16",
    defaultDurationSec: 30,
    palette: { bg: "#0F172A", colors: ["#0F172A", "#0369A1", "#1E293B"], accent: "#38BDF8" },
    keywords: /talking\s*head|vlog|cleanup|remove\s*silence|វីដេអូនិយាយ|សម្អាត|កាត់ភាពស្ងាត់/i,
    defaultSegments: [
      { heading: "ប្រធានបទ", text: "ចែករំលែកបទពិសោធន៍ផ្ទាល់ខ្លួន និងគន្លឹះអនុវត្តជាក់ស្ដែង។" },
      { heading: "សរុប", text: "សង្ឃឹមថាវីដេអូនេះមានប្រយោជន៍សម្រាប់អ្នកទាំងអស់គ្នា!" },
    ],
    badgeValue: "TIP",
    badgeLabel: "CLEAN CUT",
    lowerThirdSubtitle: "Creator Vlog",
    ctaText: "Like & Follow!",
    style: "vlog",
  },
  {
    id: "video_translation",
    title: { km: "បកប្រែ និងបញ្ចូលសំឡេងវីដេអូ", en: "Video translation (dubbing)" },
    description: { km: "ស្លាកភាសា KM ⇄ EN, ឆាកវីដេអូ, កាតពាក្យសំខាន់, progress bar និង captions ពីរភាសា។", en: "KM ⇄ EN language badge, video frame, key-term quote card & caption zone." },
    defaultAspect: "16:9",
    defaultDurationSec: 30,
    palette: { bg: "#061523", colors: ["#061523", "#0C4A6E", "#1E3A8A"], accent: "#34D399" },
    keywords: /translat|dub|subtitle|bilingual|បកប្រែ|បញ្ចូលសំឡេង|អក្សររត់/i,
    defaultSegments: [
      { heading: "KM ⇄ EN", text: "បកប្រែ និងបញ្ចូលសំឡេងដោយរក្សាអត្ថន័យ និងពេលវេលាដើម។" },
      { heading: "SUBTITLES", text: "Synced Khmer & English captions ready for export." },
    ],
    badgeValue: "KM⇄EN",
    badgeLabel: "DUBBED",
    lowerThirdSubtitle: "Translated & Subtitled",
    ctaText: "Export SRT / VTT / MP4",
    style: "translate",
  },
  {
    id: "multicam_event",
    title: { km: "កាត់វីដេអូពីកាមេរ៉ាច្រើន", en: "Multicam event" },
    description: { km: "Opening event, angle badge Cam A/B, របៀបវារៈ, តួលេខអ្នកចូលរួម និង recap card។", en: "Event opener, Cam A/B tags, agenda banners, stat badge & recap outro." },
    defaultAspect: "16:9",
    defaultDurationSec: 45,
    palette: { bg: "#110B29", colors: ["#110B29", "#4C1D95", "#831843"], accent: "#F472B6" },
    keywords: /multicam|event|wedding|conference|ceremony|កម្មវិធី|មង្គលការ|សន្និសីទ|ព្រឹត្តិការណ៍/i,
    defaultSegments: [
      { heading: "CAM A · បើកកម្មវិធី", text: "សូមស្វាគមន៍ភ្ញៀវកិត្តិយសទាំងអស់មកកាន់កម្មវិធីពិសេសនេះ។" },
      { heading: "CAM B · ឈុតពិសេស", text: "ពេលវេលាដ៏រំភើប និងស្នាមញញឹមរបស់អ្នកចូលរួមគ្រប់រូប។" },
      { heading: "RECAP", text: "សូមអរគុណដល់អ្នកឧបត្ថម្ភ និងក្រុមការងារទាំងអស់!" },
    ],
    badgeValue: "2 CAM",
    badgeLabel: "EVENT",
    lowerThirdSubtitle: "Event Highlights • Live Mix",
    ctaText: "ជួបគ្នានៅកម្មវិធីបន្ទាប់!",
    style: "multicam",
  },
  {
    id: "viral_remake",
    title: { km: "ថតតាមវីដេអូល្បី (Remake)", en: "Viral remake" },
    description: { km: "Hook ក្តៅ 3 វិនាទី, លេខរៀង 01/02/03 លឿនៗ, twist quote និង CTA ខ្លាំង។", en: "3-second viral hook, rapid 01/02/03 beat banners, twist card & bold CTA." },
    defaultAspect: "9:16",
    defaultDurationSec: 18,
    palette: { bg: "#020617", colors: ["#020617", "#7F1D1D", "#9A3412"], accent: "#FDE047" },
    keywords: /viral|remake|trend|hook|reels|shorts|tiktok|ល្បី|ថតតាម|ត្រេន/i,
    defaultSegments: [
      { heading: "01 · HOOK", text: "ឈប់សិន! អ្នកប្រហែលមិនធ្លាប់ឃើញវិធីនេះទេ!" },
      { heading: "02 · BUILD", text: "ធ្វើតាម ៣ ជំហានងាយៗនេះ ក្នុងរយៈពេលមិនដល់ ១ នាទី។" },
      { heading: "03 · TWIST", text: "លទ្ធផលពិតគឺអស្ចារ្យជាងអ្វីដែលអ្នករំពឹងទុក!" },
    ],
    badgeValue: "🔥",
    badgeLabel: "VIRAL",
    lowerThirdSubtitle: "Trending Remake Format",
    ctaText: "Comment ពាក្យថា «ចង់»!",
    style: "viral",
  },
  {
    id: "custom",
    title: { km: "ទម្រង់ផ្ទាល់ខ្លួន", en: "Custom" },
    description: { km: "គ្រោង Layer ពេញលេញ អាចកែបន្ថែម ឬគូរ Custom Layer ថ្មីបានតាមចិត្ត។", en: "Flexible full-layer scaffold ready for editing or new custom TSX layers." },
    defaultAspect: "9:16",
    defaultDurationSec: 20,
    palette: { bg: "#0B1020", colors: ["#0F172A", "#1E1B4B", "#312E81"], accent: "#8B5CF6" },
    keywords: /custom|ផ្ទាល់ខ្លួន/i,
    defaultSegments: [
      { heading: "ផ្នែកទី ១", text: "ចាប់ផ្ដើមបង្កើតវីដេអូរបស់អ្នកតាមការស្រមៃ។" },
      { heading: "ផ្នែកទី ២", text: "កែពណ៌ អក្សរ រូបភាព និងគូរ Layer ថ្មីបានភ្លាមៗ។" },
    ],
    badgeValue: "NEW",
    badgeLabel: "CUSTOM",
    lowerThirdSubtitle: "Davin Custom Studio",
    ctaText: "សូមអរគុណ!",
    style: "custom",
  },
];

export const recipeTemplateById = (id: string): RecipeTemplateSpec =>
  RECIPE_TEMPLATES.find((t) => t.id === id) ?? RECIPE_TEMPLATES[RECIPE_TEMPLATES.length - 1]!;

export const matchRecipeTemplate = (text: string, hintIds?: string[]): RecipeTemplateSpec => {
  for (const id of hintIds ?? []) {
    const hit = RECIPE_TEMPLATES.find((t) => t.id === id);
    if (hit && hit.id !== "custom") return hit;
  }
  let best: RecipeTemplateSpec | null = null;
  let bestScore = 0;
  for (const t of RECIPE_TEMPLATES) {
    if (t.id === "custom") continue;
    const globalRe = new RegExp(t.keywords.source, "gi");
    const hits = text.match(globalRe);
    if (!hits?.length) continue;
    const score = hits.reduce((s, h) => s + 1 + h.length / 10, 0);
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best ?? recipeTemplateById("motion_graphics_explainer");
};

/** Build a complete, schema-valid, pre-drawn multi-track CompositionDoc for ANY of the 14 video types. */
export const buildRecipeTemplate = (
  recipeId: RecipeTemplateId | string,
  input: RecipeTemplateInput = {},
): { doc: CompositionDoc; template: RecipeTemplateSpec; scenes: number; chapters: number; mediaUsed: number } => {
  const tpl = recipeTemplateById(recipeId);
  const durationSec = Math.max(5, Math.min(1800, Math.round(input.durationSec ?? tpl.defaultDurationSec)));
  const isLong = durationSec >= 300;
  const aspect = input.aspect ?? (isLong ? "16:9" : tpl.defaultAspect);
  const [width, height] = SIZES[aspect];
  const portrait = height > width;
  const fps = input.fps ?? 30;
  const palette = input.palette ?? tpl.palette;
  const title = (input.title?.trim() || tpl.title.km).slice(0, 80);
  const subtitle = input.subtitle?.trim() || (isLong ? `${Math.round(durationSec / 60)} min · ${tpl.title.en}` : tpl.title.en);
  const brand = input.brand?.trim() || tpl.lowerThirdSubtitle;
  const cta = input.ctaText?.trim() || tpl.ctaText;
  const segs = input.segments?.length ? input.segments : tpl.defaultSegments;

  const padX = Math.round(width * 0.07);
  const innerW = width - padX * 2;
  const introDur = Math.min(isLong ? 6 : 4, Math.max(2, durationSec * 0.16));
  const outroDur = Math.min(isLong ? 6 : 3.5, Math.max(1.5, durationSec * 0.14));
  const bodyStart = introDur;
  const bodyDur = Math.max(1.5, durationSec - introDur - outroDur);

  // Group very long scripts cleanly so timelines stay snappy while captions carry every line.
  const maxVisualScenes = isLong ? Math.min(segs.length, Math.max(6, Math.min(36, Math.ceil(durationSec / 45)))) : Math.min(segs.length, 16);
  const grouped: Array<{ heading?: string; body: string }> = [];
  const perGroup = Math.max(1, Math.ceil(segs.length / maxVisualScenes));
  for (let i = 0; i < segs.length; i += perGroup) {
    const slice = segs.slice(i, i + perGroup);
    grouped.push({
      heading: slice.find((s) => s.heading)?.heading,
      body: slice.map((s) => s.text).join(" "),
    });
  }
  const sceneDur = bodyDur / Math.max(1, grouped.length);
  const chapters = new Set(grouped.map((g) => g.heading).filter(Boolean)).size || (isLong ? Math.max(1, Math.round(durationSec / 180)) : 1);

  const bgLayers: Layer[] = [
    { id: "L01_bg", name: "Background", type: "gradient", startSec: 0, durationSec, props: { colors: palette.colors, angle: tpl.style === "music" ? 125 : 150, drift: true, glow: `${palette.accent}44` } },
  ];

  // Subtle decorative shapes per style
  if (tpl.style === "cinema" || tpl.style === "kenburns") {
    const barH = Math.round(height * 0.09);
    bgLayers.push(
      { id: "L01_bar_top", name: "Letterbox top", type: "shape", startSec: 0, durationSec, box: { x: 0, y: 0, width, height: barH }, props: { fill: "rgba(0,0,0,0.88)" } },
      { id: "L01_bar_bot", name: "Letterbox bottom", type: "shape", startSec: 0, durationSec, box: { x: 0, y: height - barH, width, height: barH }, props: { fill: "rgba(0,0,0,0.88)" } },
    );
  } else {
    bgLayers.push({
      id: "L01_glow_orb",
      name: "Accent orb",
      type: "shape",
      startSec: 0,
      durationSec,
      box: { x: Math.round(width * 0.62), y: Math.round(height * 0.06), width: Math.round(width * 0.42), height: Math.round(width * 0.42) },
      transform: { opacity: 0.14 },
      props: { shape: "circle", fill: palette.accent },
    });
  }

  const mediaLayers: Layer[] = [];
  const visuals = (input.mediaAssets ?? []).filter((a) => a.kind === "image" || a.kind === "video");
  let mediaUsed = 0;

  const sceneLayers: Layer[] = [];
  // Intro hero title + badge
  sceneLayers.push({
    id: "L02_intro",
    name: "Hero title",
    type: "code",
    component: "builtin:GradientTitle",
    startSec: 0,
    durationSec: introDur,
    box: { x: padX, y: Math.round(height * (portrait ? 0.34 : 0.28)), width: innerW, height: Math.round(height * 0.3) },
    enter: { type: "slideUp", durationSec: 0.55 },
    exit: { type: "fade", durationSec: 0.35 },
    props: { text: title, subtitle, fontSize: portrait ? 78 : 88, colors: ["#FFFFFF", palette.accent] },
  });

  if (tpl.style === "ugc" || tpl.style === "viral" || tpl.style === "app" || tpl.style === "multicam") {
    sceneLayers.push({
      id: "L02_badge",
      name: "Hook badge",
      type: "code",
      component: "builtin:StatBadge",
      startSec: 0.25,
      durationSec: Math.max(1.2, introDur - 0.35),
      box: { x: Math.round(width * (portrait ? 0.3 : 0.4)), y: Math.round(height * (portrait ? 0.16 : 0.1)), width: Math.round(width * (portrait ? 0.4 : 0.2)), height: Math.round(height * 0.14) },
      props: { value: tpl.badgeValue, label: tpl.badgeLabel, accent: palette.accent, fill: "rgba(10,14,34,0.72)" },
    });
  }

  // Body scenes using style-appropriate built-in layer components
  for (let i = 0; i < grouped.length; i++) {
    const g = grouped[i]!;
    const st = bodyStart + i * sceneDur;
    const dur = Math.max(0.5, sceneDur);
    const num = String(i + 1).padStart(2, "0");

    // Place user media across scenes (with Ken Burns keyframes for photo_to_cinematic!)
    if (visuals.length > 0) {
      const m = visuals[i % visuals.length]!;
      mediaUsed++;
      mediaLayers.push({
        id: `M_${num}`,
        name: `Media ${i + 1}`,
        type: m.kind,
        src: `asset:${m.path}`,
        startSec: st,
        durationSec: dur,
        fit: "cover",
        volume: m.kind === "video" ? 0.8 : undefined,
        transform: { opacity: 0.9 },
        keyframes:
          tpl.style === "kenburns" && m.kind === "image"
            ? { scale: [{ t: 0, v: 1 }, { t: dur, v: 1.12 }] }
            : undefined,
        enter: { type: "fade", durationSec: 0.35 },
        exit: { type: "fade", durationSec: 0.3 },
      } as Layer);
    }

    // Chapter / section pill at top
    sceneLayers.push({
      id: `CH_${num}`,
      name: `Chapter ${i + 1}`,
      type: "code",
      component: "builtin:ChapterBanner",
      startSec: st,
      durationSec: dur,
      box: { x: padX, y: Math.round(height * (tpl.style === "cinema" || tpl.style === "kenburns" ? 0.12 : 0.08)), width: innerW, height: Math.round(height * 0.09) },
      props: { number: num, title: g.heading || `${tpl.title.km} · ${i + 1}`, accent: palette.accent },
    });

    const snippet = g.body.length > 175 ? `${g.body.slice(0, 172)}...` : g.body;

    if (tpl.style === "storybook" || tpl.style === "cinema" || tpl.style === "podcast" || tpl.style === "translate" || tpl.style === "kenburns" || tpl.style === "ugc") {
      // Stylized Quote/Dialogue Card
      sceneLayers.push({
        id: `Q_${num}`,
        name: `Quote ${i + 1}`,
        type: "code",
        component: "builtin:QuoteCard",
        startSec: st + 0.1,
        durationSec: Math.max(0.4, dur - 0.15),
        box: { x: padX, y: Math.round(height * (portrait ? 0.32 : 0.28)), width: innerW, height: Math.round(height * (portrait ? 0.32 : 0.36)) },
        props: {
          quote: snippet,
          author: g.heading || (tpl.style === "storybook" ? "អ្នកនិទានរឿង" : brand),
          accent: palette.accent,
          fill: visuals.length ? "rgba(10,14,34,0.78)" : "rgba(15,23,42,0.68)",
        },
      });
    } else {
      // GlassCard + Khmer body text
      const cardY = Math.round(height * (portrait ? 0.22 : 0.21));
      const cardH = Math.round(height * (portrait ? 0.38 : 0.44));
      sceneLayers.push(
        {
          id: `C_${num}`,
          name: `Card ${i + 1}`,
          type: "code",
          component: "builtin:GlassCard",
          startSec: st,
          durationSec: dur,
          box: { x: padX, y: cardY, width: innerW, height: cardH },
          enter: { type: "pop", durationSec: 0.4 },
          exit: { type: "fade", durationSec: 0.25 },
          props: { label: g.heading || `${i + 1} / ${grouped.length}`, accent: palette.accent, radius: 26, fill: visuals.length ? "rgba(10,14,34,0.76)" : "rgba(30,36,70,0.58)" },
        },
        {
          id: `T_${num}`,
          name: `Text ${i + 1}`,
          type: "text",
          startSec: st + 0.15,
          durationSec: Math.max(0.35, dur - 0.25),
          box: { x: padX + 42, y: cardY + 86, width: innerW - 84, height: cardH - 118 },
          enter: { type: "slideUp", durationSec: 0.4 },
          exit: { type: "fade", durationSec: 0.2 },
          props: { text: snippet, fontSize: portrait ? 44 : 42, color: "#FFFFFF", fontWeight: 600, align: "left" },
        },
      );
    }

    // Add chart for explainer / app_promo / custom when numbers exist (or sample visual chart on explainer middle scene)
    const chartData = input.chartData ?? (tpl.style === "explainer" || tpl.style === "app" ? { values: [35, 58, 76, 94], labels: ["Q1", "Q2", "Q3", "Q4"] } : null);
    if (chartData && i === Math.floor(grouped.length / 2) && (tpl.style === "explainer" || tpl.style === "app" || Boolean(input.chartData))) {
      sceneLayers.push({
        id: "L_chart",
        name: "Data chart",
        type: "code",
        component: "builtin:BarChart",
        startSec: st,
        durationSec: Math.min(dur, 12),
        box: { x: padX + 20, y: Math.round(height * (portrait ? 0.62 : 0.67)), width: innerW - 40, height: Math.round(height * 0.19) },
        props: { values: chartData.values, labels: chartData.labels, colors: [palette.accent, "#38BDF8"] },
      });
    }
  }

  // Persistent overlays (LowerThird, WaveformBars, ProgressBar)
  const overlayLayers: Layer[] = [
    {
      id: "L_lower_third",
      name: "Lower third",
      type: "code",
      component: "builtin:LowerThird",
      startSec: bodyStart,
      durationSec: Math.min(6, bodyDur),
      box: { x: padX, y: Math.round(height * (portrait ? 0.72 : 0.7)), width: Math.round(innerW * (portrait ? 0.96 : 0.56)), height: Math.round(height * 0.12) },
      props: { title: input.brand || title.slice(0, 32), subtitle: brand, accent: palette.accent },
    },
    {
      id: "L_progress",
      name: "Progress bar",
      type: "code",
      component: "builtin:ProgressBar",
      startSec: 0,
      durationSec,
      box: { x: 0, y: height - 10, width, height: 10 },
      props: { color: palette.accent },
    },
  ];

  if (tpl.style === "music" || tpl.style === "podcast") {
    overlayLayers.push({
      id: "L_waveform",
      name: "Waveform bars",
      type: "code",
      component: "builtin:WaveformBars",
      startSec: bodyStart,
      durationSec: bodyDur,
      box: { x: padX, y: Math.round(height * (portrait ? 0.66 : 0.68)), width: innerW, height: Math.round(height * 0.1) },
      props: { bars: portrait ? 20 : 32, color: palette.accent, secondaryColor: "#FFFFFF" },
    });
  }

  // Outro CTA button
  sceneLayers.push({
    id: "L98_outro_title",
    name: "Outro title",
    type: "code",
    component: "builtin:GradientTitle",
    startSec: durationSec - outroDur,
    durationSec: outroDur,
    box: { x: padX, y: Math.round(height * 0.28), width: innerW, height: Math.round(height * 0.2) },
    enter: { type: "pop", durationSec: 0.45 },
    props: { text: title.slice(0, 44), subtitle: tpl.title.en, fontSize: portrait ? 68 : 76, colors: ["#FFFFFF", palette.accent] },
  });
  sceneLayers.push({
    id: "L99_cta",
    name: "CTA button",
    type: "code",
    component: "builtin:CtaButton",
    startSec: durationSec - outroDur + 0.2,
    durationSec: Math.max(1, outroDur - 0.2),
    box: { x: padX, y: Math.round(height * 0.52), width: innerW, height: Math.round(height * 0.18) },
    props: { text: cta, subtext: input.brand || undefined, accent: palette.accent },
  });

  // Timed captions across body
  const capDur = bodyDur / Math.max(1, segs.length);
  const captionLines = segs.map((s, i) => ({
    startSec: Number((i * capDur).toFixed(2)),
    endSec: Number(((i + 1) * capDur).toFixed(2)),
    text: s.text.length > 96 ? `${s.text.slice(0, 93)}...` : s.text,
  }));
  const capH = Math.round(height * (portrait ? 0.12 : 0.13));
  const captionLayers: Layer[] = [
    {
      id: "L90_captions",
      name: "Captions",
      type: "caption",
      startSec: bodyStart,
      durationSec: bodyDur,
      box: { x: padX, y: height - capH - Math.round(height * (tpl.style === "cinema" || tpl.style === "kenburns" ? 0.11 : 0.05)), width: innerW, height: capH },
      props: { lines: captionLines, fontSize: portrait ? 38 : 34 },
    },
  ];

  // Optional custom TSX layer freshly drawn by Davin!
  if (input.customLayerComponent) {
    overlayLayers.push({
      id: "L_custom_drawn",
      name: "Custom drawn layer",
      type: "code",
      component: input.customLayerComponent,
      startSec: 0,
      durationSec,
      box: { x: width - Math.round(width * 0.24) - 48, y: 48, width: Math.round(width * 0.24), height: Math.round(width * 0.12) },
      props: { label: tpl.badgeValue, sublabel: input.brand || title.slice(0, 18), accent: palette.accent },
    });
  }

  const audioTracks: CompositionDoc["audio"] = [];
  if (input.audioAsset) {
    mediaUsed++;
    audioTracks.push({
      id: "music",
      kind: "music",
      gainDb: -10,
      clips: [
        {
          id: "aud_1",
          src: `asset:${input.audioAsset.path}`,
          startSec: 0,
          durationSec: Math.min(durationSec, input.audioAsset.durationSec || durationSec),
          fadeInSec: 0.5,
          fadeOutSec: 1.5,
        },
      ],
    });
  }

  const tracks: Track[] = [
    { id: "bg", name: "Background", layers: bgLayers },
    ...(mediaLayers.length ? [{ id: "media", name: "Media", layers: mediaLayers }] : []),
    { id: "scenes", name: "Scenes", layers: sceneLayers },
    { id: "overlays", name: "Overlays", layers: overlayLayers },
    { id: "captions", name: "Captions", layers: captionLayers },
  ];

  const doc: CompositionDoc = {
    id: input.id ?? `tpl_${tpl.id}`,
    version: 1,
    title,
    width,
    height,
    fps,
    durationSec,
    background: palette.bg,
    fonts: ["Kantumruy Pro", "Inter"],
    tracks,
    audio: audioTracks,
  };

  return { doc, template: tpl, scenes: grouped.length, chapters, mediaUsed };
};
