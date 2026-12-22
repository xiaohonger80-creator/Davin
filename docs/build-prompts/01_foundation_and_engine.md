# PHASE 1 / 7 — Foundation + Remotion Layer Engine

> **ខ្មែរ**៖ ដំណាក់កាលទី ១ សាងសង់គ្រឹះនៃប្រព័ន្ធទាំងមូល៖ រចនាសម្ព័ន្ធកូដ, មូលដ្ឋានទិន្នន័យ, ការចូលគណនី, កន្លែងផ្ទុកឯកសារ, ប្រព័ន្ធរចនា និងម៉ាស៊ីន Remotion ដែលបម្លែង `composition.json` ទៅជាវីដេអូ MP4 ដែលមានទាំងរូបភាព និងសំឡេង។ ដំណាក់កាលនេះមិនទាន់មាន AI Agent នៅឡើយទេ។

---

**Copy everything below into Claude Code.**

You are building Phase 1 of 7 of **Khmer AI Video Agent OS**. The full specification is in `docs/VIDEO_AGENT_OS_MASTER_PROMPT.md`. Read sections 2, 6, 8, 15, 16, 17.1, 20.1, 20.8, 20.11 and 20.12 before writing code.

## Goal
A working monorepo where a signed-in user can create a project, upload media, edit a `composition.json` by hand (JSON editor is fine for now), preview it live in the browser, and render it to an MP4 with picture and sound at the `draft` and `social` tiers.

## In scope
1. **Monorepo** exactly as in section 20.1 (pnpm + Turborepo): `apps/web`, `apps/agent` (empty API skeleton with a health route), `apps/worker`, `packages/{engine,db,shared,ui,adapters,config}`, `infra/`, `docs/`.
2. **Local environment**: `infra/docker-compose.yml` with Postgres (+ pgvector), Redis, MinIO (S3-compatible), and Mailpit. `pnpm dev` starts everything. `.env.example` lists every variable.
3. **Database** (`packages/db`, Drizzle): tables `users`, `workspaces`, `workspace_members`, `projects`, `assets`, `compositions` (versioned JSON), `layers`, `renders`, `credits_ledger` (table only). Seed script with a demo user and a demo project.
4. **Auth** (`apps/web`): email + password and magic link (Auth.js or Supabase Auth), email verification through Mailpit locally, protected `/app/*` routes.
5. **Storage**: upload API with signed URLs, type/size checks, and ffprobe metadata (duration, size, fps, codec, audio) saved on the asset. Images and video get thumbnails.
6. **Shared schemas** (`packages/shared`): Zod versions of `CompositionDoc`, `Track`, `Layer`, `AudioTrack` from section 16.2, with times in **seconds**.
7. **Design system** (`packages/ui`): tokens and components from section 20.8, Kantumruy Pro + Inter + JetBrains Mono, dark theme default, Khmer/English with next-intl (`/km`, `/en`).
8. **App shell**: sidebar (Home, Projects, Library, Settings), top bar with workspace switcher and language toggle, plus loading/empty/error states.
9. **Remotion Layer Engine** (`packages/engine`), section 16:
   - `Main.tsx` that renders any `CompositionDoc`, using `calculateMetadata` for width/height/fps/duration.
   - `LayerView` with transform, keyframes (seconds-based), enter/exit presets (`fade`, `slideUp`, `pop`, `wipe`), opacity, blend mode.
   - Built-in layers: `video` (`<OffthreadVideo>`), `image`, `text`, `caption`, `shape`, `gradient`, `audio` clips with volume automation, fades, and `duckUnder`.
   - Code-layer loading from `layers/<id>.tsx` with a zod `schema` export, and the `<KhmerText>` component (NFC, `Intl.Segmenter('km')` line breaking, line-height ≥ 1.6).
   - Fonts loaded inside `delayRender` / `continueRender`.
   - 3 sample code layers: `GradientTitle`, `BarChart` (section 16.5), `GlassCard`.
10. **Layer Code Rules lint** (`packages/config`): ESLint rules that fail on `Math.random`, `Date.now`, `new Date()`, `setTimeout`, `fetch`, `eval`, CSS `animation`/`transition`, and non-allowed imports (section 16.6).
11. **Preview**: `/app/p/[id]` page with `@remotion/player` playing the live composition and a JSON editor (Monaco) for `composition.json` with schema validation errors shown inline.
12. **Render worker** (`apps/worker`): BullMQ job → `bundle()` (cached by code hash) → `selectComposition` → `renderMedia` for tiers `draft` (960×540, 30 fps, CRF 28) and `social` (1920×1080 or 1080×1920, 30/60 fps, H.264 CRF 18, AAC 320k) → upload to storage → ffprobe verification → `renders` row updated. Progress streams to the browser over SSE.
13. **CI** (GitHub Actions): install → lint → typecheck → unit tests → build.

## Out of scope (later phases)
AI agents, LLM calls, TTS, research, the timeline UI, billing, 4K/120 fps, publishing, the public website.

## Done when
- [ ] `pnpm dev` starts the stack from a clean clone using only `.env.example` values.
- [ ] A new user can sign up, verify their email in Mailpit, sign in, and create a project.
- [ ] Uploading an MP4, a PNG, and an MP3 stores them and shows correct ffprobe metadata.
- [ ] The demo composition (a background gradient, a video clip, a Khmer title "សួស្តី ពិភពលោក", a bar chart, music ducked under a voice clip) plays in the Player.
- [ ] Rendering it at `social` 1080p30 gives an MP4 with picture and sound. ffprobe shows 1920×1080, 30 fps, AAC audio, and the correct duration.
- [ ] Changing `fps` from 30 to 60 in the JSON keeps the same duration and animation timing (unit test on `sec()` + a golden-frame test at 3 timestamps).
- [ ] Khmer text renders correctly, with no broken subscripts, in a golden-frame test of `<KhmerText>`.
- [ ] A code layer that uses `Math.random()` fails the lint.
- [ ] CI passes. `docs/PROGRESS.md` explains how to run everything.
