/** Public-site copy in Khmer and English. Product names stay in Latin script. */
export type L = "km" | "en";
export type Bi = { km: string; en: string };
export const pick = (b: Bi, l: L) => b[l];

export const SITE = {
  name: "Davin",
  url: () => (process.env.KVAOS_APP_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  supportEmail: () => process.env.SUPPORT_EMAIL ?? "support@example.com",
};

/** Link to the same page in the given language. */
export const hrefFor = (path: string, l: L) => (l === "en" ? `/en${path === "/" ? "" : path}` : path);

export const NAV: Array<{ path: string; label: Bi }> = [
  { path: "/features/davin-agent", label: { km: "មុខងារ", en: "Features" } },
  { path: "/gallery", label: { km: "គំរូវីដេអូ", en: "Templates" } },
  { path: "/pricing", label: { km: "តម្លៃ", en: "Pricing" } },
  { path: "/blog", label: { km: "ប្លុក", en: "Blog" } },
  { path: "/docs", label: { km: "ឯកសារ", en: "Docs" } },
];

export const HOME = {
  eyebrow: { km: "Davin · ជំនួយការ AI ផលិតវីដេអូខ្មែរ", en: "Davin · your AI video producer for Khmer" },
  title: { km: "Davin បង្កើតវីដេអូខ្មែរឲ្យអ្នក ក្នុងរយៈពេលប៉ុន្មាននាទី", en: "Davin makes your Khmer videos in minutes" },
  lead: {
    km: "ប្រាប់ Davin ជាភាសាខ្មែរ។ Davin រៀបចំគម្រោង សរសេរស្គ្រីប ដាក់សំឡេងខ្មែរធម្មជាតិ អក្សររត់ និងបញ្ចេញវីដេអូរហូតដល់ 4K — អ្នកសម្រេចចិត្តរាល់ការចំណាយ។",
    en: "Tell Davin in Khmer. Davin plans, scripts, adds natural Khmer voice and captions, and renders up to 4K — and you approve every credit it spends.",
  },
  ctaPrimary: { km: "ចាប់ផ្ដើមជាមួយ Davin ឥតគិតថ្លៃ", en: "Start free with Davin" },
  meet: {
    title: { km: "ជួប Davin", en: "Meet Davin" },
    lead: {
      km: "Davin ធ្វើការដូចអ្នកផលិតវីដេអូម្នាក់ក្នុងក្រុមរបស់អ្នក៖ ស្ដាប់គំនិត ស្នើផែនការ ហើយធ្វើការលុះត្រាតែអ្នកយល់ព្រម។",
      en: "Davin works like a video producer on your team: it listens, proposes a plan, and only starts once you approve.",
    },
    points: [
      { km: "និយាយភាសាខ្មែរ — មិនចាំបាច់ចេះកម្មវិធីកែវីដេអូ", en: "Speaks Khmer — no editing skills needed" },
      { km: "បង្ហាញផែនការ និងតម្លៃក្រេឌីត មុនចាប់ផ្ដើម", en: "Shows the plan and the credit cost before it starts" },
      { km: "កែ ពណ៌ អក្សររត់ សំឡេង និងបញ្ចេញ MP4 ឲ្យអ្នក", en: "Edits colours, captions, voice and renders the MP4 for you" },
    ],
    demoUser: { km: "ធ្វើវីដេអូ ៣០ វិនាទី ផ្សព្វផ្សាយហាងកាហ្វេរបស់ខ្ញុំ សម្រាប់ TikTok", en: "Make a 30-second TikTok video promoting my coffee shop" },
    demoDavin: {
      km: "បាទ! ផែនការ៖ ៩:១៦ · ៣០ វិនាទី · សំឡេងខ្មែរ · អក្សររត់ · តន្ត្រីស្រាល។ ប្រហែល ៤០ ក្រេឌីត។ យល់ព្រមទេ?",
      en: "Sure! Plan: 9:16 · 30 s · Khmer voice · captions · soft music. About 40 credits. Approve?",
    },
    demoApprove: { km: "យល់ព្រមលើផែនការ", en: "Approve plan" },
    more: { km: "ស្វែងយល់បន្ថែមអំពី Davin", en: "More about Davin" },
  },
  ctaSecondary: { km: "មើលគំរូវីដេអូ", en: "See templates" },
  trust: { km: "ឥតគិតថ្លៃ • មិនត្រូវការកាតឥណទាន • ៣០០ ក្រេឌីតដំបូង", en: "Free • no credit card • 300 starter credits" },
  stepsTitle: { km: "វីដេអូដំបូងក្នុង ៣ ជំហាន", en: "Your first video in 3 steps" },
  steps: [
    { t: { km: "ជ្រើសគំរូ ឬប្រាប់ Davin", en: "Pick a template or tell Davin" }, d: { km: "ហាង មេរៀន ម៉ឺនុយ កម្មវិធី… ឬសរសេរគំនិតរបស់អ្នក។", en: "Shop, lesson, menu, event… or describe your own idea." } },
    { t: { km: "កែតាមចិត្ត", en: "Make it yours" }, d: { km: "ប្ដូរអក្សរ ពណ៌ រូបភាព សំឡេងខ្មែរ និងអក្សររត់ ក្នុងស្ទូឌីយោ។", en: "Change text, colours, images, Khmer voice and captions in the studio." } },
    { t: { km: "បញ្ចេញ និងចែករំលែក", en: "Render and share" }, d: { km: "ទាញយក MP4 ឬផ្ញើតំណឲ្យអតិថិជនពិនិត្យ និងយល់ព្រម។", en: "Download the MP4 or send a review link for client approval." } },
  ],
  galleryTitle: { km: "ចាប់ផ្ដើមពីគំរូឥតគិតថ្លៃ", en: "Start from a free template" },
  pricingTitle: { km: "តម្លៃសាមញ្ញ បង់តាមការប្រើ", en: "Simple pricing, pay for what you use" },
  faqTitle: { km: "សំណួរញឹកញាប់", en: "Frequently asked questions" },
  finalCta: { km: "សាកល្បងឥឡូវនេះ — វីដេអូដំបូងរបស់អ្នកក្នុងរយៈពេលតិចជាង ១០ នាទី", en: "Try it now — your first video in under 10 minutes" },
};

export const FEATURES: Array<{ slug: string; icon: string; title: Bi; summary: Bi; points: Bi[] }> = [
  {
    slug: "davin-agent",
    icon: "🤖",
    title: { km: "Davin — ជំនួយការផលិតវីដេអូ AI", en: "Davin — your AI video producer" },
    summary: { km: "ប្រាប់ពីអ្វីដែលអ្នកចង់បាន Davin រៀបចំផែនការ ស្នើតម្លៃ ហើយរង់ចាំការយល់ព្រមរបស់អ្នកមុនចំណាយក្រេឌីត។", en: "Say what you want; Davin drafts a plan with a credit estimate and waits for your approval before spending." },
    points: [
      { km: "ផែនការជាជំហាន ជាមួយតម្លៃប៉ាន់ស្មាន", en: "Step-by-step plans with cost estimates" },
      { km: "កម្រិតស្វ័យប្រវត្តិ L1–L3 ដែលអ្នកកំណត់", en: "Autonomy levels L1–L3 that you control" },
      { km: "ចងចាំម៉ាក សំឡេង និងរចនាប័ទ្មរបស់អ្នក", en: "Remembers your brand, voice and style" },
    ],
  },
  {
    slug: "khmer-voice",
    icon: "🎙️",
    title: { km: "សំឡេងខ្មែរធម្មជាតិ", en: "Natural Khmer voice" },
    summary: { km: "បញ្ចូលការនិទានជាភាសាខ្មែរ ពីម៉ូដែលឥតគិតថ្លៃ ឬម៉ូដែលគុណភាពខ្ពស់ ព្រមទាំងពេលវេលាពាក្យសម្រាប់អក្សររត់។", en: "Khmer narration from free or premium voice models, with word timings for captions." },
    points: [
      { km: "សំឡេងស្ត្រី និងបុរស", en: "Female and male voices" },
      { km: "ពិនិត្យសំឡេងមុនដាក់ក្នុងវីដេអូ", en: "Preview before it goes into the video" },
      { km: "បន្ថយតន្ត្រីដោយស្វ័យប្រវត្តិពេលនិយាយ", en: "Music ducks automatically under speech" },
    ],
  },
  {
    slug: "khmer-captions",
    icon: "💬",
    title: { km: "អក្សររត់ខ្មែរត្រឹមត្រូវ", en: "Correct Khmer captions" },
    summary: { km: "បំបែកឃ្លាខ្មែរតាមព្យាង្គ មិនកាត់ជើងអក្សរ ហើយអានបានល្អលើទូរស័ព្ទ។", en: "Khmer-aware line breaking that never splits a cluster, readable on phones." },
    points: [
      { km: "ពិនិត្យអក្ខរាវិរុទ្ធ និងការបំបែកបន្ទាត់", en: "Spelling and line-break checks" },
      { km: "នាំចេញ SRT/VTT", en: "SRT/VTT export" },
      { km: "រចនាប័ទ្មអក្សររត់សម្រាប់ TikTok/Reels", en: "Caption styles for TikTok/Reels" },
    ],
  },
  {
    slug: "studio-editor",
    icon: "🎬",
    title: { km: "ស្ទូឌីយោកែវីដេអូលើបណ្ដាញ", en: "Browser video studio" },
    summary: { km: "ខ្សែពេល ស្រទាប់ ចលនា និងការត្រឡប់ក្រោយគ្រប់ជំហាន — ធ្វើការជាមួយក្រុម និងអ្នកពិនិត្យ។", en: "Timeline, layers, motion and full undo history — with teammates and reviewers." },
    points: [
      { km: "តួនាទី៖ ម្ចាស់ អ្នកគ្រប់គ្រង អ្នកកែ អ្នកពិនិត្យ អ្នកមើល", en: "Roles: owner, admin, editor, reviewer, viewer" },
      { km: "មតិយោបល់តាមពេលវេលា និងការយល់ព្រមពីអតិថិជន", en: "Time-coded comments and client approval" },
      { km: "ប្រវត្តិកំណែ និងប្រៀបធៀប", en: "Version history and compare" },
    ],
  },
  {
    slug: "4k-render",
    icon: "📺",
    title: { km: "បញ្ចេញរហូតដល់ 4K 120fps", en: "Render up to 4K 120 fps" },
    summary: { km: "ពីសេចក្ដីព្រាងឥតគិតថ្លៃ ដល់ 4K សម្រាប់ទូរទស្សន៍ និងការផ្សាយពាណិជ្ជកម្ម ជាមួយការត្រួតពិនិត្យគុណភាពដោយស្វ័យប្រវត្តិ។", en: "From free drafts to 4K for TV and ads, with automatic quality checks." },
    points: [
      { km: "ទម្រង់ 9:16, 1:1, 16:9", en: "9:16, 1:1 and 16:9 formats" },
      { km: "ពិនិត្យកម្រិតសំឡេង (LUFS) និងសមកាលកម្ម", en: "Loudness (LUFS) and sync checks" },
      { km: "កញ្ចប់ផ្ញើអតិថិជន", en: "Client delivery package" },
    ],
  },
];

export const FAQ: Array<{ q: Bi; a: Bi }> = [
  { q: { km: "តើប្រើឥតគិតថ្លៃបានទេ?", en: "Is it free to use?" }, a: { km: "បាទ/ចាស។ គម្រោង Free មាន ៣០០ ក្រេឌីតក្នុងមួយខែ ការបញ្ចេញសេចក្ដីព្រាងឥតគិតថ្លៃ និងគម្រោង ៣ ។ វីដេអូមានស្លាកសញ្ញាតូចមួយ។", en: "Yes. The Free plan has 300 credits a month, free draft renders and 3 projects. Videos carry a small watermark." } },
  { q: { km: "ក្រេឌីតជាអ្វី?", en: "What are credits?" }, a: { km: "ក្រេឌីតបង់សម្រាប់ការបង្កើតរូបភាព វីដេអូ សំឡេង និងការបញ្ចេញគុណភាពខ្ពស់។ មុនចំណាយ អ្នកឃើញតម្លៃជានិច្ច ហើយក្រេឌីតដែលបរាជ័យត្រូវបានប្រគល់វិញ។", en: "Credits pay for generating images, video, voice and high-quality renders. You always see the price first, and failed jobs are refunded." } },
  { q: { km: "តើអាចបង់ប្រាក់តាម ABA ឬ Bakong បានទេ?", en: "Can I pay with ABA or Bakong?" }, a: { km: "ពេលនេះទទួលកាតតាម Stripe។ ABA PayWay និង Bakong KHQR កំពុងរៀបចំ។", en: "Cards via Stripe today. ABA PayWay and Bakong KHQR are being prepared." } },
  { q: { km: "តើវីដេអូជាកម្មសិទ្ធិរបស់ខ្ញុំទេ?", en: "Do I own my videos?" }, a: { km: "បាទ/ចាស អ្នកជាម្ចាស់មាតិកាដែលអ្នកបង្កើត តាមលក្ខខណ្ឌប្រើប្រាស់ និងអាជ្ញាប័ណ្ណម៉ូដែល។", en: "Yes, you own what you create, subject to the Terms and model licences." } },
  { q: { km: "តើអាចប្រើរូបមនុស្សពិតបានទេ?", en: "Can I use real people's faces?" }, a: { km: "តែនៅពេលមានការយល់ព្រមជាលាយលក្ខណ៍អក្សរពីបុគ្គលនោះប៉ុណ្ណោះ។ ការក្លែងបន្លំត្រូវបានហាមឃាត់។", en: "Only with that person's recorded consent. Impersonation is not allowed." } },
  { q: { km: "តើទិន្នន័យរបស់ខ្ញុំមានសុវត្ថិភាពទេ?", en: "Is my data safe?" }, a: { km: "ទិន្នន័យត្រូវបានបំបែកតាមកន្លែងធ្វើការ គន្លឹះត្រូវបានអ៊ិនគ្រីប ហើយអ្នកអាចនាំចេញ ឬលុបគណនីបានគ្រប់ពេល។", en: "Data is isolated per workspace, keys are encrypted, and you can export or delete your account at any time." } },
];
