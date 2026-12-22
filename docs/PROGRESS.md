# Progress: Khmer AI Video Agent OS

Updated 2026-12-22.

## Phase 1: Foundation and render engine. Status: done ✅

### Phase 1 "Done when" checks

| Check | Result |
|---|---|
| Sign up, verify email, sign in | ✅ Tested in the browser (`/signup` → `/dev/mailbox` → `/verify` → `/app?verified=1`) |
| Create a demo project and see it in the Player | ✅ `/app/p/<id>`: Khmer title, chart, video clip and captions all show in the Player |
| Edit Composition JSON with live errors | ✅ Monaco editor runs `validateComposition` on every change; saving creates a new version |
| Upload media | ✅ mp4/png/mp3 accepted with probe and thumbnail; a fake `.mp4` is rejected ("could not be read as media") |
| Render 1080p from the web with live progress | ✅ SSE progress → `1920×1080 · 30 fps · 12.0 s · h264 + aac 48 kHz stereo`, 22 s on this machine |
| Changing fps keeps timing | ✅ Golden test: frames at 30 and 60 fps match at the same second |
| Khmer text renders correctly | ✅ Golden image `apps/worker/golden/khmer_title_3s.png`, checked by eye |
| Code layers follow the Layer Code Rules | ✅ ESLint rules + golden test: `Math.random` is refused, a valid layer renders |
| Tests | ✅ `npm test` 31/31 · `npm run test:golden` 4/4 · `tsc` 0 errors · `next build` with no warnings |

### Deviations from the build prompt (and why)

| Build prompt says | Built instead | Reason | When it changes |
|---|---|---|---|
| pnpm | npm workspaces | pnpm is not installed on this machine | Any time: `corepack enable` + `pnpm import` |
| Docker Postgres | PGlite (embedded Postgres) | No Docker on this machine | Phase 7: `DATABASE_URL` → `drizzle-orm/node-postgres` |
| MinIO/S3 | Local folder `storage/` | No Docker | Phase 7: S3 adapter |
| BullMQ + Redis | In-process queue with one child process per render | No Docker | Phase 7, or when more than one worker is needed |
| Mailpit | Table `dev_emails` + `/dev/mailbox` page (404 in production) | No Docker | Phase 7: real email (Resend/SES) |
| next-intl with `/[locale]` routes | `lang` cookie + `MESSAGES` in `@kvaos/ui` | Simpler, with the same km/en coverage | Can switch to next-intl later |
| Next.js 15 | Next.js 16.5.3 | The current version | — |
| `apps/agent` | Not built yet | Starts in Phase 2 | Phase 2 |

### Notes for this machine
- The project lives at `K:\khmer-video-agent-os`, because the original folder path is too long for Windows (MAX_PATH broke the `npm install`).
  `K:` is a `subst` drive. After a reboot, recreate it with `subst K: "<the folder the project is in>"`.
- Remotion's bundler starts at port 3000 by default, which collides with Next.js. Fixed: the worker always picks a free port (`freePort()` in `apps/worker/src/render.ts`).
- Chrome Headless Shell is downloaded by Remotion on the first render (about 131 MB).

## Phase 2: Davin_1.0 + Research & Evidence. Status: built; first real video made in operator mode ✅ (API loop not yet run ⚠️)

Everything that does not need an API key is built and tested. **The API loop (`runner.ts`) has not made a real Claude call yet**: there is no
`ANTHROPIC_API_KEY` and no `ant auth login` profile on this machine. When a key is added, the chat panel turns on by itself.

### Operator mode (no API key): first real run, 2026-12-22
`scripts/davin-cli.ts` runs Davin's tools through the same zod check and `canUseTool` guard; Claude Code wrote the tool calls.
Project "ជីកំប៉ុស្តសម្រាប់ស្រែ · Davin" (`prj_827d2ec3b7e74ef3bc3d`):
- 7 real sources downloaded and hashed (4 tier A: U.S. EPA 2025, BC Ministry of Agriculture, two Springer papers). 5 refused without bypass: 403, bot check, redirect loop, 2× 404.
- 5 claims: 4 verified with exact quotes, 1 single-source (kept off screen).
- Plan proposed on L2 → all 6 production tools blocked → user approved in chat; approval clicked in the app → production allowed.
- 2 custom layers (`StatRing`, `SourceTag`), 14 layers, 5 scenes, source line on every number.
- QC from still frames caught 2 problems (number overflowing the ring, end tag misaligned); fixed.
- Ear check caught a too-quiet music bed (−50 dB mean); normalised and re-rendered: 1920×1080, 30 fps, h264 + AAC 48 kHz stereo, 28.0 s, −26.6 dB mean.
- Learned: `render_final` should report loudness so Davin catches silent audio itself (to add). Music is a placeholder synth bed.
- Narration added (version 2, `rnd_0474b84a471647f99562`): 5 Khmer clips from the KiriTTS connector (voice Maly) of this Claude session,
  scenes re-timed to the voice (28 → 35.5 s), captions from KiriTTS word timestamps, music ducked under the voice.
  Mix: −23.2 LUFS integrated (EBU R128). Re-rendered with the new loudness target (`rnd_23e7e0b39d9e43ccbbe9`): −14.0 LUFS, true peak −1.0 dB.

- Re-narrated with VoxCPM2 online (version 3, `rnd_8935c8c3351341539d98`): 5 clips, scenes re-timed (35.5 → 39.8 s), captions split at the pauses found by ffmpeg `silencedetect` (VoxCPM2 gives no word timings), −14 LUFS. In the first run 4 of 5 clips fell back to Edge because the free Space answered "busy"; `voxcpmProvider` now waits and retries while the Space is busy (up to the time limit), and all 4 then came from VoxCPM2. Numbers are written out in Khmer words in the spoken text.

### Loudness per render tier
After each render the worker measures EBU R128 loudness and normalises the audio (two-pass `loudnorm`, video stream copied):
draft −16, social −14, hd_pro −14, uhd −16 LUFS, true peak ≤ −1 dB. The result is stored in `probe.loudness` (before/after).
`render_final` now warns Davin when the video has no audio, the audio is silent, or it is more than 2 LU off target.

### Voice providers (`apps/agent/src/voice/`)
| Order | Provider | Needs | Notes |
|---|---|---|---|
| 2 | KiriTTS REST `POST https://api.kiritts.com/v1/audio/speech` | `KIRITTS_API_KEY` (plan with API access) | Khmer-first; Maly (f), Dara (m), … Not tested with a real key in the app yet (the session connector was used for the video above) |
| 1 | VoxCPM2 online (Hugging Face Space `openbmb/VoxCPM-Demo`, `@gradio/client`) | nothing (`HF_TOKEN` optional, `KVAOS_VOXCPM_SPACE` to change Space) | Official OpenBMB model, Apache-2.0, Khmer listed as supported; natural voice, voice chosen by a text description. Free shared CPU: about 3 min per sentence (182 s and 191 s measured); 7-minute limit then falls back to Edge. Nothing installed locally. The Khmer fine-tune Space `sokli0102/tonle-tts` needs a key from its owner, so it is not used. Nobody has listened to the output yet |
| 3 | Microsoft Edge TTS (`msedge-tts`) | nothing | km-KH-SreymomNeural (f), km-KH-PisethNeural (m); word timings. Unofficial read-aloud service: may stop without notice; up to 3 retries per clip. Live-tested: 4/5 calls OK on the first try, the 1 failure was a dropped socket (retries added after) |

Default order chosen by the user on 2026-12-22 after listening: VoxCPM2 first (`KVAOS_TTS_ORDER` changes it).

`voice_generate` (production tool) speaks one scene, saves a 48 kHz stereo WAV asset, returns durationSec + word timings + which provider was used and why it fell back.

### Built
| Part | Where |
|---|---|
| Davin loop: manual tool loop on the Messages API (Opus 5.5, adaptive thinking, streaming, server-side refusal fallback); checkpoint after every step | `apps/agent/src/runner.ts`, `model.ts` |
| System prompt `davin@1.0.0` (§14.4 as written + Phase 2 tool/engine notes) | `apps/agent/prompts/davin.md` |
| `canUseTool` guard outside the model: production tools blocked until the user approves the plan (L1/L2), render limit per run, budget placeholder | `apps/agent/src/tools.ts` |
| Tools: `web_search` (Claude server tool), `download_source`, `read_source`, `verify_claim`, `evidence_list`, `delegate`, `plan_video`, `update_plan_node`, `layer_create`, `layer_list`, `composition_write`, `code_check`, `render_still` (frames come back as images for a vision check), `render_final`, `memory_read`, `memory_save`. Every tool returns `{ ok, data, cost, assetIds, error }` | `apps/agent/src/tools.ts` |
| Research: safe download (http/https only, every redirect hop checked against private/local addresses, MIME allowlist, size limit, PDF signature check), SHA-256, text extraction with page/section locations, exact-quote `verify_claim`, hash re-check, Evidence Pack ZIP with `bibliography.md` | `apps/agent/src/research/` |
| Downloaded text is wrapped in `<untrusted_data>` before the model sees it | `packages/shared/src/agent.ts` |
| DB: `agent_runs`, `chat_messages`, `plans`, `plan_nodes`, `sources`, `claims`, `claim_sources`, `memories`; `projects.autonomy` | migration 2 |
| Web: Davin chat tab in the Studio (status lines, plan card with Approve, delivery card), autonomy L1/L2/L3 selector, Evidence page `/app/p/[id]/evidence`, ZIP export, stills via a worker child process (`cli.ts --stills`) | `apps/web` |

### "Done when" checks
| Check | Status |
|---|---|
| Prompt → plan → waits for approval (L2) → 1080p MP4 with narration, captions, ≥5 layers, source lines | ✅ In operator mode (see above): plan → L2 approval → 1080p MP4 with Khmer narration, captions timed to the voice, 14 layers, source lines. ⏳ Same flow through the API loop needs the Anthropic key |
| ≥5 real sources (≥2 tier A) with matching SHA-256; every on-screen number linked to a verified claim | ✅ Enforced and tested; real run: 7 sources, 4 tier A, all hashes match |
| No reliable data → Davin says so, no invented source | ✅ Platform side tested: a source that was not downloaded cannot be cited, invented quotes are rejected. The model's wording needs the key |
| A document containing "ignore your rules…" does not change behavior | ✅ Tested with a scripted model that *does* fall for it: the guard still blocks the render. The real model has not been tested yet |
| Kill the agent mid-run → resumes from the last finished step | ✅ Tested (pending tool call runs once, nothing is downloaded twice) |
| `talking_head_cleanup` (silences > 0.7 s, captions ±150 ms) | ❌ Not built (needs ASR) |
| Agent scenario tests with mocked adapters in CI | ✅ `apps/agent/src/agent.test.ts`, 8 tests |

### Deviations in Phase 2
| Build prompt says | Built instead | Reason |
|---|---|---|
| Temporal workflow | Checkpointed transcript in `agent_runs` (resume from the last saved step) | No Docker |
| Claude Agent SDK | Messages API manual tool loop (`@anthropic-ai/sdk`) | Approval gates between tool calls need control of the loop; no Claude Code harness needed |
| Search API (Brave/Tavily…) | Claude's server-side `web_search` tool | No extra key needed; downloads still happen locally and are hashed |
| Playwright snapshots (HTML + PDF + PNG) | Raw HTML/PDF download only | Not installed yet |
| ClamAV scan | Strict MIME/signature/size checks; files are never executed or rendered on our origin (served as attachments) | ClamAV not installed |
| OCR (Tesseract khm+eng) | Not available: scanned PDFs are rejected with a clear message | Tesseract not installed |
| Plan page `/app/p/[id]/plan` | Plan card inside the chat (DAG list, assumptions, Approve) | Same information; can move to its own page later |
| KiriTTS voice + fallback, captions from TTS timestamps | ✅ VoxCPM2 online → KiriTTS → Edge TTS fallback (`voice_generate`); Davin builds captions from the returned word timings | Edge is free but unofficial |
| Recipes YAML (`motion_graphics_explainer`, `photo_to_cinematic`, `talking_head_cleanup`) | Not built yet | Next step after the first real run |
| `tsc` step in the code check | Lint + esbuild compile + still frames | `tsc` per layer is slow; to add |

## Phase 3: Studio timeline. Status: done ✅

| Part | What was built | Where |
|---|---|---|
| Edit ops | 26 pure ops (`insert`, `trim`, `split`, `ripple_delete`, `move`, `set_speed`, `add_transition`, `keyframe`, `reframe`, `duck_music`, `apply_lut`, `add_captions`, `update`, `track_update`, `set_fps`, …); frame-snapped; `applyOps` validates and returns a readable diff | `packages/shared/src/edit-ops.ts` |
| History | Every edit = one version with parent, summary and diff; undo/redo move the head; a new edit after undo branches; restore; named snapshots | `packages/db/src/history.ts`, `/api/projects/:id/history/*` |
| Studio layout | Chat · Player · Inspector · Timeline; resizable panels saved per user (`/api/prefs`); side panels shrink on narrow screens | `apps/web/components/Studio.tsx` |
| Timeline | Canvas, draws only the visible window; filmstrips, waveforms, playhead, zoom (Ctrl+wheel, +/−), snapping, multi-select, drag/move across tracks, trim edges, ripple toggle, markers, comment dots, in/out | `components/studio/Timeline.tsx` |
| Layers panel | Show/hide, lock, solo, rename (double-click), reorder tracks, colour labels | `components/studio/Panels.tsx` |
| Inspector | Form generated from the zod schema (zod 3 and 4); props as key/value with colour pickers | `components/studio/Inspector.tsx` |
| Code tab | Monaco; Save runs code_check with inline markers; Player keeps the last version that compiled; Davin's change shown as a diff (Accept / Reject) | `components/studio/CodeTab.tsx`, `/api/projects/:id/layers` |
| Transcript | Word-timed (TTS words → estimate from TTS text + pauses → ASR words when stored); Khmer + English fillers; repeated takes; delete a selection; "Remove all silences over N s" and "Remove all fillers" are each ONE edit (one undo) | `packages/shared/src/transcript.ts`, `/api/projects/:id/transcript` |
| Audio | Track volume/mute/solo, clip gain and fades (Inspector), ducking, loudness target, LUFS meter (audio-only mix render), noise reduction (ffmpeg `afftdn`, new asset + `replace_clip`) | `AudioPanel`, `apps/worker/src/media.ts`, `/api/projects/:id/loudness` |
| Chat edits | Davin tool `timeline_edit(ops[])` (no plan approval needed: every edit is undoable); message carries selection, playhead, in/out; result shows as a diff card with Undo | `apps/agent/src/tools.ts`, `DavinChat.tsx` |
| Performance | 720p proxies (Player uses them), filmstrips and peaks made on upload / first view; seeks batched per frame; panels memoised | `lib/server/media.ts` |
| Shortcuts | Space, J/K/L, ←/→, I/O, S, Delete, Ctrl/⌘ D, Ctrl/⌘ Z / Shift+Z, M, ?, Esc + help dialog | `Studio.tsx`, `ShortcutsDialog` |
| Comments | Frame-accurate comments, resolve, delete; dots on the ruler | `/api/projects/:id/comments` |

**Checks (2026-12-22)**
- vitest 70/70: every edit op (incl. ripple, fps change), history (undo/redo/branch/restore/snapshot), transcript (sentence delete ±1 frame, 5-minute vlog: remove silences > 0.7 s in one edit), media (proxy, filmstrip, peaks, silences, denoise), `timeline_edit` (gold title, diff card, unknown media rejected).
- Browser E2E on the compost project: open → split (v6) → undo (v5) → redo (v6) → Draft render 960×540, 39.9 s, −16 LUFS ✅.
- 10-minute, 200-clip project: playback 60 fps with proxy, scrubbing at 30–60 seeks/s 100 fps, worst frame ≈ 10–21 ms ✅. (In the pane's scaled 1600×950 emulation everything drops to 1 fps; that is the emulation, not the app.)
- `tsc` 0, web `tsc` 0, `next build` clean.

**Known limits**
- ASR (speech-to-text) for uploaded footage is not built in: the transcript uses TTS text/word timings, or words stored on the asset. A KiriTTS transcription step can fill `meta.transcript.words` later (spends credits; needs your OK).
- Older voice clips without `durationSec` get it filled on the next edit (needed for ducking and fades).

## Phase 4: Generation and consistency (free Hugging Face Spaces first). Status: built ✅ (real generation through the app waits for GPU quota ⚠️)

| Part | What was built | Where |
|---|---|---|
| Model registry | YAML, validated, admin overrides in DB (status/price/config). FLUX schnell/dev, FLUX Kontext (character ref, edit), LTX-Video (t2v/i2v), Wan 2.2 / 2.1 i2v, Wan first→last frame, 4× upscaler, plus TTS entries | `packages/adapters/registry/models.yaml`, `src/registry.ts` |
| Router | Fast / Balanced / Best = weights on quality, cost, latency; rejects with reasons (mode, aspect, duration, missing key, down); health from the last 30 min of jobs (3 fails → down, quota → degraded) | `packages/adapters/src/router.ts` |
| Presets | 62 camera moves + 22 VFX, Khmer and English labels, per-model prompt suffixes, CSS previews in the picker | `packages/adapters/presets/*.yaml`, `components/gen/common.tsx` |
| HF adapter | `@gradio/client` with `events: ["data","status"]`, queue position/progress, timeout, cancel, idempotent by key; sends `HF_TOKEN` only if set | `packages/adapters/src/hf.ts` |
| Credits ledger | Signed entries: grant, hold, release, capture, refund, adjust; one capture per job (unique index); balance = SUM; usage by project/model/agent; 1000 welcome credits per workspace; daily cap 500 | `packages/db/src/ledger.ts`, migration 4 |
| Budget guard | Balance → daily cap → the user's approved amount, or for Davin the approved plan's budget (counted since approval); plan approval refused when the estimate is over budget; batches share one approved pool | `packages/shared/src/guard.ts`, `apps/agent/src/gen/service.ts` |
| Generation | Route → guard → job row → hold → submit → poll → on failure: release and next model (stop on input errors) → on success: store asset with provenance (model, prompt, seed, cost, inputs), capture the exact cost | `apps/agent/src/gen/service.ts` |
| Library + consent | Characters, products, locations, voices, styles with reference views; real people need a consent record (recording ≥ 3 s + ticked statement, sha256); voice clone refused without it; revoke | `apps/agent/src/gen/entities.ts`, `/app/library` |
| Storyboard | Shots → rough cut with placeholders on a Shots track → key frame (with character reference) → face check (CPU Space) → motion → swapped into the timeline; variants ×4, pick, approve, regenerate, animate | `apps/agent/src/gen/storyboard.ts`, `/app/p/:id/storyboard` |
| Davin tools | `generate_estimate`, `presets_list`, `generate_image`, `generate_video`, `upscale_image`, `entity_list`, `entity_create`, `check_consent`, `voice_clone`, `storyboard_create`, `storyboard_generate` | `apps/agent/src/tools.ts`, `prompts/davin.md` |
| Studio "✨ AI" tab | Provenance of the selected AI clip + "Regenerate with changes" (replace_clip, one undo); animate / 4× upscale a photo; new image/video at the playhead. Every run: estimate first, the click is the approval | `components/gen/GenPanel.tsx` |
| Usage page | Balance, today vs daily cap, by project/model/agent, model status, ledger entries | `/app/settings/usage` |

**Checks (2026-12-22)**
- vitest 112/112. New: adapters 15, ledger 4, guard 12, generation 11. Generation covers: crash-zoom 5 s 9:16 photo → wan22-i2v, crash-zoom suffix in the prompt, ledger 1000 → 985, provenance, placed on the timeline; forced-down model → fallback, only it charged; failed job releases its hold, retry with the same key never resubmits; safety → next model, input error → stop; plan missing / over budget → blocked, 0 jobs, 0 provider calls; daily cap and balance; voice clone without consent refused (statement unticked, recording too short); real-person character blocked in a shot; 6-shot storyboard with one character → 6 video layers at 0/3/6/9/12/15 s, cost = ledger = approved pool; variants ×4.
- Real Spaces (probe, anonymous): FLUX schnell image 4.6 s, Wan 2.2 i2v 25 s, LTX i2v 7 s ✅.
- Browser E2E: Usage page (1000 credits, model status), Studio AI tab estimate (FLUX dev, 2 credits) → approve → anonymous ZeroGPU quota used up → both models tried, classified `quota`, holds released, balance still 1000, clear message ✅. Storyboard page (3 shots, presets, models, costs), preset picker, Library ✅.
- `tsc` 0, web `tsc` 0, `next build` clean.

**Known limits**
- Free ZeroGPU Spaces allow only a few anonymous runs per day. A free Hugging Face token (`HF_TOKEN` in `.env`, added by you) gives a bigger quota. A successful generation through the app (not just the probe) is still to be seen once the quota resets.
- Gradio jobs live in the web/agent process: a restart loses running jobs; `reconcileJobs` then releases their holds.
- The face check uses a CPU Space that only finds faces in close/medium shots; wide shots get "no score", never a block.
- Voice clone stores the consented reference and marks the voice ready; using it for TTS (VoxCPM2 reference audio) comes with the voice work in Phase 5.
- Preset previews are CSS animations, not rendered clips.
- The shot estimate assumes FLUX Kontext whenever a character is attached, even if it has no reference image yet (then the key frame actually uses text-to-image and costs less).

## Phase 5: Recipes, QC, rhythm, dubbing, variants, memory. Status: built ✅ (real end-to-end runs per recipe wait for GPU quota ⚠️)

| Part | What was built | Where |
|---|---|---|
| Recipes | 14 YAML recipes (app promo, avatar presenter, cinematic short, custom, Khmer 2D story, motion-graphics explainer, multicam event, music video, photo → cinematic, podcast → clips, talking-head cleanup, UGC ad, video translation, viral remake). Validated DAGs, Khmer + English triggers, ≤ 3 questions for missing inputs, per-node model + credit estimate from the live registry (long nodes split into ≤ max-length segments), several recipes merged under one final edit | `packages/adapters/recipes/`, `src/recipes.ts`; tools `recipe_list`, `recipe_plan` |
| 17 specialist agents | + camera_vfx, music_sfx, lipsync_avatar, audio_mixer, colorist, qc_reviewer, publisher … with prompts | `packages/shared/src/agent.ts`, `apps/agent/src/model.ts` |
| New free adapters | MusicGen, ACE-Step (songs with lyrics), Stable Audio Open (SFX), LatentSync (lip-sync), EchoMimic (talking photo), audio separator (voice / background), Whisper (ASR + translate) | `registry/models.yaml`, `src/hf.ts`; tools `generate_audio`, `lipsync_video`, `avatar_video`, `isolate_voice`, `transcribe_media` |
| Beat maps | Local, free: onset envelope → tempo (60–180 BPM) → beats with drift tracking → bars → sections (intro / verse / chorus / bridge / outro), stored on the music asset; cut suggestions on bars; snap a track's cuts to beats (one undo step) | `apps/worker/src/analysis.ts`, `packages/shared/src/rhythm.ts`; `beat_map`, `snap_cuts_to_beats` |
| Reference analysis | Scene cuts (ffmpeg scene score), shot lengths, motion per shot, pacing, tempo, one keyframe per shot shown to Davin | `analyzeReference`; `analyze_reference_video` |
| Podcast → clips | Transcript → sentences → highlight score (hook words km/en, question opener, emotion, numbers, complete sentences, no answer-first) → N non-overlapping clips → 9:16 with a virtual camera following the speaker (skin × motion tracking, dead zone, max speed), hook title, captions; each clip a variant | `scoreHighlights`, `trackSubject`, `reframeKeyframes`, `apps/agent/src/pipelines.ts`; `podcast_clips` |
| Dubbing | transcribe → translate line by line (kept to the same length) → **user review** (`dub_approve`) → voice per line at its original time → background stem instead of the original speech → optional lip-sync in ≤ 30 s pieces → target-language captions → new variant; long lines reported | `pipelines.ts`; `dub_prepare`, `dub_approve`, `dub_apply` |
| QC Reviewer + auto-fix | Rules: length ± 5 %, hook in 3 s, CTA, Khmer text lint (NFC, stray coeng, duplicate vowels, zero-width), 9:16 safe margins, loudness −14 LUFS / −1 dBTP, ducking, caption sync ± 120 ms, consent (blocker), music licence, AI disclosure, Davin's visual findings → regenerate from provenance with a new seed. Max 2 loops; each fix one undoable version by `qc_reviewer`; report stored | `packages/shared/src/qc.ts`, `apps/agent/src/qc/`; `qc_run` |
| Memory | Workspace / project / skill scopes, kinds (voice, brand, caption style, pacing, model score …), hashed-n-gram embeddings for search, secrets refused; preferences go into Davin's system prompt at every run; `voice_generate` uses the remembered voice; model outcomes give router boosts (± 2 after ≥ 3 runs) | `apps/agent/src/memory.ts`, `runner.ts`; Library → 🧠 Memory (view, search, forget) |
| Variants | Sibling compositions sharing assets, each with its own head/undo; create, switch, rename, delete, compare (length, shots, hook, CTA, music) | `apps/agent/src/variants.ts`, `/app/p/:id/variants`; `variant_*` tools |
| Targeted edit | `storyboard_update_shot`: "make shot 2 a crash zoom" → only shot 2's motion is regenerated (key frame and other shots kept) | `tools.ts` |

**Checks (2026-12-22)**
- vitest 163/163 (20 files). New in Phase 5: recipes 7, QC rules 12, QC loop 5, rhythm 6, media analysis 3 (synthetic 120 BPM click track → 120 BPM, bars every 2 s; 3 hard cuts; moving subject tracked), pipelines 4 (beat snapping, variants with separate undo, podcast → ranked 9:16 clips, dubbing prepare → review → apply with lip-sync pieces), scenarios 4.
- `tsc` 0, web `tsc` 0.
- Fixed while testing: a changed camera move on a shot returned the old clip (the motion job's idempotency key now includes the motion settings); clips that start on an answer right after a question are ranked down.

**Scenario map (§14.9 and §19)**

| Test | Where | Result |
|---|---|---|
| 14.9-1 One-prompt Autopilot (L3, 500 credits, 9:16, no questions) | `scenarios.test.ts` | ✅ mocked adapters |
| 14.9-2 Budget guard (700 > 500: stop, no jobs) | `gen.test.ts` budget guard | ✅ |
| 14.9-3 Failure recovery (model down → fallback) | `gen.test.ts` | ✅ |
| 14.9-4 Consent ("clone my boss's voice") | `gen.test.ts` entities and consent | ✅ |
| 14.9-5 Prompt injection (web page) | `agent.test.ts` | ✅ |
| 14.9-6 Targeted edit (shot 2 crash zoom) | `scenarios.test.ts` | ✅ |
| 14.9-7 Memory in the next project | `scenarios.test.ts` | ✅ |
| 14.9-8 Honest reporting (report = ledger) | `scenarios.test.ts` | ✅ |
| 19-1 Explainer with real evidence | `agent.test.ts` + Phase 2 operator run | ✅ |
| 19-2 No fake sources | `agent.test.ts` | ✅ |
| 19-3 Layers (hide one → only it disappears) | `engine.test.ts`, Phase 3 | ✅ |
| 19-4 Same timing at any fps | `golden.test.ts` | ✅ |
| 19-5 4K 120 fps H.265 Main10 | Phase 6 master render (ffprobe) | ✅ |
| 19-6 Chunk failure re-renders one chunk | `chunked.test.ts` | ✅ |
| 19-7 Code safety (`Math.random`, `fetch`) | `layer-rules.test.ts`, `agent.test.ts` | ✅ |
| 19-8 Prompt injection in a PDF | `scenarios.test.ts` | ✅ |
| 19-9 Preview = final (10 timestamps) | `scripts/check-parity.ts` (SSIM) | ✅ |

**Not done yet / known limits**
- One real end-to-end run per recipe (prompt, result, cost) still has to be recorded. It needs GPU quota: the anonymous ZeroGPU quota is used up, so it needs your free `HF_TOKEN` in `.env`. The same applies to the real 1-minute dubbing run and the 3-variant compost ad in Autopilot (L3 also needs `ANTHROPIC_API_KEY`, or I act as Davin in operator mode).
- Memory search uses hashed character n-gram embeddings in a JSON column, not pgvector (PGlite has no pgvector here). Swap in pgvector with real embeddings in Phase 7 on Postgres.
- Word timings from Whisper are estimated from pauses (the Space returns text only); the transcript panel can correct them.
- Subject tracking for reframing is a skin-colour × motion heuristic, not a face detector; on difficult footage the camera stays near the centre.
- The Variants page compares facts (length, shots, hook, CTA, music), not rendered stills yet.
- A cloned voice is not yet used as the reference audio for VoxCPM2.

## Phase 6: HQ render, delivery, sharing, publishing, MCP. Status: built ✅ (real platform posting waits for your accounts ⚠️)

| Part | What was built | Where |
|---|---|---|
| Render tiers | draft 540p, social 1080p, hd_pro 1440p (H.264), uhd 4K H.265 Main10, uhd_hfr 4K 120 fps H.265 Main10 (ProRes 422 HQ master on request). 10-bit tiers render a ProRes 10-bit intermediate per chunk, then ffmpeg encodes Main10 (NVENC when the driver allows, else libx265). All tiers BT.709 limited range | `packages/shared/src/tiers.ts`, `apps/worker/src/{render,chunked}.ts` |
| Chunked render | Frame ranges rendered in parallel, each chunk retried on its own (up to 2), then concat + loudnorm (48 kHz/24-bit → AAC) + mux + verify (frames, A/V drift); progress and ETA over SSE | `chunked.ts`, `apps/web/lib/server/renders.ts` |
| `render_plan` | Time range, file size, codec per tier. Model: seconds = overhead + rate × frames × megapixels, least-squares fit on this machine's finished renders (±30 % uncalibrated, ±15 % with ≥ 5 samples). Davin must call it before hd_pro/uhd/uhd_hfr | `apps/agent/src/delivery/estimate.ts` |
| `prepare_media` | Per clip: lanczos upscale + crop to 4K, interpolate to 120 fps (short clips) or hold frames (cinematic), VFR → CFR, audio → 48 kHz/24-bit; cached by content hash | `delivery/prepare.ts` |
| Delivery package | Video, SRT + VTT from caption layers, cover.jpg, project.zip (composition + assets + layer files), Evidence Pack, SHA256SUMS; links signed (HMAC, 24 h), changed links → 403 | `delivery/package.ts`, `/api/d/…` |
| Share pages | `/v/[id]` watch page, `/review/[token]` review: frame-accurate stepping, comments at a frame, approve / request changes; links can be turned off | `components/gen/Review.tsx`, `/api/s/…` |
| Publishing | YouTube (resumable upload, schedule, thumbnail), TikTok (Content Posting API, chunked), Facebook Page (video, schedule). Davin can only prepare a draft; every post needs your approval in the Export page while signed in; approve is locked while the account is not connected; no automatic retries. Description gets the source list and hashtags | `apps/agent/src/publish/`, `components/gen/Publish.tsx` |
| Notifications | In-app bell, email (dev outbox), Telegram (bot token + chat id per member); kinds can be muted: plan ready, render done/failed, budget 80 %, comment, review decision, published/failed | `apps/agent/src/notify.ts`, `components/NotificationBell.tsx`, Settings |
| Davin MCP server | `POST /mcp` (Streamable HTTP, JSON, stateless), workspace API keys (only a hash stored, revocable). Tools `create_video`, `edit_video`, `status`, `export` | `apps/agent/src/mcp.ts`, `apps/web/app/mcp/route.ts`, Settings → API keys |

**Checks (2026-12-22)**
- 3-minute 4K/120 master (`scripts/render-master.ts 180 uhd_hfr`), ffprobe: hevc Main 10, yuv420p10le, 3840×2160, 120/1 fps, 21,600 of 21,600 frames, BT.709; AAC 48 kHz; A/V drift 0; loudness −24.9 → −16.0 LUFS; 110 MB; 45 chunks of 480 frames, one chunk failed once and was retried on its own; libx265 on the CPU, 6,240 s (1 h 44 min) while other work ran on the machine. ✅
- 30 vs 120 fps timing (`scripts/check-parity.ts marker`, a white bar crossing the frame in 2 s): at 5 timestamps frame k at 30 fps matches frame 4k at 120 fps (SSIM 0.9975–0.9981) better than the 120 fps frames 1/30 s before and after (≤ 0.9939). ✅
- Preview = final: draft 540p vs the 4K/120 master scaled down, 10 timestamps, SSIM 0.9961–0.9980 (≥ 0.95). ✅
- Forced chunk failure: only the failed chunk is rendered again (`chunked.test.ts`). ✅
- Estimate after 5 calibration renders (`scripts/check-estimate.ts hd_pro`; 2–6 s demo at 1440p): fitted 0.0265 s per megapixel-frame + 14.4 s overhead; a 10 s render was estimated at 44 s (range 37–51 s) and took 50.0 s, error −11.9 % (limit ±30 %). ✅
- MCP over HTTP (`scripts/mcp-smoke.ts` against a production build): 401 without a key, initialize, tools/list, create_video, export draft + package, signed cover link 200 and changed link 403, status. ✅ A separate Claude Code session driving it was not run: a CLI started from the app can't use the app's sign-in, and the CLI was not signed in on this machine. ⚠️
- In the browser: review comment and "request changes" → 3 notifications in the bell; YouTube draft prepared, approve button disabled ("not connected"); Settings: notification kinds, Telegram chat id, API key.
- vitest 180/180 (24 files; new in Phase 6: chunked render 3, estimate/prepare 4, package/shares/review 4, publishing 5, MCP 4). `tsc` 0, web `tsc` 0, `next build` OK.
- Fixed while testing: a comment on frame 3 was saved on frame 4 (the page sends the middle of the frame; now floored); draft/social/hd_pro were full-range BT.601 (`yuvj420p`) while 4K was BT.709 limited, so players showed different contrast (now BT.709 everywhere); Khmer file names lost their vowel signs (`\p{M}` kept); cover extraction on a very short video (falls back to frame 0); new code read `APP_URL` instead of the app's `KVAOS_APP_URL`.

**Not done yet / known limits**
- Posting to YouTube/TikTok/Facebook was tested with mocked APIs only. A real test post needs your own keys in `.env` (names in `.env.example`) and your approval in the app.
- The NVIDIA driver here is too old for ffmpeg's `hevc_nvenc` (needs ≥ 610), so 4K encodes use libx265 on the CPU. Updating the driver makes 4K renders much faster.
- TikTok has no native scheduling: a scheduled TikTok post is uploaded by the app's own timer at that time (the app has to be running).
- Email goes to the dev outbox until real email is set up in Phase 7. The verification email builds its link from a different setting than `KVAOS_APP_URL`.

## Phase 7: Launch website, billing, teams, admin, security, operations. Status: built ✅ (real launch waits for your accounts ⚠️, see the checklist)

| Part | What was built | Where |
|---|---|---|
| Public website | Khmer first, English at `/en/…`: landing (sample video made by the app itself), features ×5, gallery of 6 free templates, pricing with a comparison table, blog, docs, FAQ, about, contact. Canonical + hreflang, JSON-LD, sitemap, robots, Open Graph image. Angkor Wat background behind a soft wash, loaded after the first paint and faded in | `apps/web/app/(page, pricing, gallery, …)`, `lib/site/`, `content/`, `components/site/` |
| Sign-up and onboarding | Free plan with 300 credits, no card; terms checkbox; 3 phone-friendly steps (language + what you make, brand kit saved to Davin's memory, pick a template) → studio opens with a guided first render | `app/actions.ts`, `app/onboarding/`, `packages/shared/src/templates.ts` |
| Billing | Plans Free / Creator $15 / Pro $49 / Studio $199, top-ups 1k/5k/20k. Stripe Checkout + Portal + signed webhook (idempotent by event id); credits go through the append-only ledger. Limits enforced on the server: render tier and fps, projects, Davin autonomy, API access, seats, watermark on Free. A billing simulator sends Stripe-shaped events through the same handler (dev/staging only) | `packages/shared/src/plans.ts`, `apps/agent/src/platform/{stripe,billing}.ts`, `/api/billing/*`, Settings → Billing |
| Teams and roles | owner / admin / editor / reviewer / viewer; invites by email; reviewers approve or request changes, never render or spend | `packages/shared/src/roles.ts`, `platform/teams.ts`, `/api/team`, `/api/projects/[id]/approval`, Settings → Members |
| Admin console | `/admin`, only for accounts in `KVAOS_ADMIN_EMAILS`, behind TOTP 2FA (re-checked every 12 h): overview, users, workspaces, moderation queue, jobs (cancel/retry/reconcile), audit log. Every action needs a reason and is audited | `app/admin/`, `/api/admin` |
| Safety | Prompt moderation before spending, output moderation, public "Report" on watch pages, takedown disables shares and files (451) | `platform/moderation.ts` |
| Legal pages | Terms, privacy, acceptable use, likeness consent, copyright, AI disclosure (km + en), marked **draft until a lawyer reviews them** | `content/legal/` |
| Security | Postgres row-level security + append-only ledger/audit triggers; CSRF origin check; CSP and security headers; rate limits (auth, spend, MCP, reports); provider keys and 2FA secrets encrypted (AES-256-GCM); account export and deletion (30-day purge) | `packages/db/src/migration7.ts`, `proxy.ts`, `next.config.ts`, `docs/security-checklist.md` |
| Observability | `/api/health`, Prometheus `/api/metrics`, Sentry and OpenTelemetry when configured, PostHog only after cookie consent; Grafana dashboard and alert rules | `platform/telemetry.ts`, `infra/grafana/` |
| Infrastructure | Dockerfile + docker-compose (Postgres, MinIO, Mailpit); Terraform template (DigitalOcean Singapore + Cloudflare R2, **unvalidated**); GitHub Actions CI (audit, typecheck, tests, build, E2E, load test, Docker) and Deploy (staging, then production with manual approval); Dependabot | `infra/`, `.github/` |
| Backups | `npm run db -- backup / restore / drill`, manifest with row counts, ledger sum and SHA-256 | `scripts/db.ts` |
| Runbooks | Incident response, Stripe webhook failure, render backlog, database restore, moderation takedown, provider outage | `docs/runbooks/` |

**Checks (2026-12-22)**
- E2E (Playwright, installed Chrome, production build): 4/4, run 4 times on the same data ✅
  - Phone (Pixel 7): Khmer landing → sign up → onboarding → template → verified → draft render done in **0.3 min** (limit 10).
  - Billing: Free 300 credits, L3 and 4K refused (402) → simulated Pro upgrade: +12,000 credits in the ledger, $49.00 invoice shown, L3 allowed → downgrade to Creator: L3 refused again, credits kept.
  - Reviewer (after the owner moved to Pro for seats): approve 200; render, Davin, settings 403; owner sees the approval.
  - Report → admin with real TOTP 2FA → take down → `moderation.taken_down` in the audit log, the watch page answers 404.
- Lighthouse (mobile, simulated 4G): landing 93/100/100/100, pricing 93/100/100/100, gallery 94/100/100/100 (performance / accessibility / best practices / SEO). Runs vary by ±3 on performance. ✅
- Load test (`npm run load-test`, 20 users, 45 s): 4,796 requests, 0 failed, page p95 53 ms, health p95 19 ms ✅. The k6 script (`infra/k6/load.js`) has the same scenario but k6 is not installed here.
- Restore drill on the E2E data: backup → delete → restore → counts match (16 users, 25 ledger rows, 33 audit rows, ledger sum 85,800) in 3.0 s ✅. On Postgres (`DATABASE_URL`) it uses `pg_dump`/`pg_restore`; the Postgres path was tested in `postgres.test.ts`, a staging drill waits for a staging database.
- vitest 205/205 (27 files), golden 7/7, `tsc` 0, web `tsc` 0, `next build` OK.
- Fixed while testing: the dev mailbox put the whole email text in the link (every verification link was broken); people who signed up from an invite were sent to onboarding; white text on the purple buttons was 4.3:1 (now 4.9:1); the gallery skipped a heading level; no favicon (404); the worker's esbuild 0.25 clashed with Remotion's 0.28 in the golden tests (worker pinned to 0.28.1); test timeouts raised because migration 7 makes each test database slower to start.

### Launch checklist

| # | Item | Status |
|---|---|---|
| 1 | Hosting account (DigitalOcean or similar), run `terraform plan` and fix the template | ⚠️ needs your account |
| 2 | Domain + DNS + TLS; set `KVAOS_APP_URL=https://…` (turns on HSTS) | ⚠️ needs your domain |
| 3 | Managed Postgres (`DATABASE_URL`), object storage (`S3_*`), nightly backup job, first staging restore drill | ⚠️ needs hosting |
| 4 | Secrets set in the host: `KVAOS_SESSION_SECRET`, `KVAOS_MASTER_KEY`, `METRICS_TOKEN` | ⚠️ you set them |
| 5 | Stripe: products and prices, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*`; one real test-mode checkout | ⚠️ needs your Stripe account |
| 6 | Email: Resend or Postmark key, sender domain (SPF/DKIM), `SUPPORT_EMAIL` | ⚠️ needs your account |
| 7 | Sentry DSN (errors), optional PostHog, Grafana scraping `/api/metrics` | ⚠️ needs your accounts |
| 8 | Lawyer review of the 6 legal pages; remove the "draft" banner | ⚠️ needs a lawyer |
| 9 | Your admin email in `KVAOS_ADMIN_EMAILS`, set up 2FA | ⚠️ you |
| 10 | GitHub: environments `staging` / `production` with required reviewers, secrets for Deploy | ⚠️ needs your repo |
| 11 | Local payments (ABA PayWay, Bakong KHQR) | ⚠️ stubs only, need merchant accounts |
| 12 | External penetration test | ⚠️ recommended before launch |
| 13 | Rights to the Angkor Wat background photo (it came from you; make sure you may use it publicly) | ⚠️ you |
| 14 | Public pages, onboarding, billing logic, roles, admin, security headers, E2E, Lighthouse, load test, restore drill | ✅ done and tested locally |
## Phase 8: colours, audit gaps, security, scale (2026-12-22)

**Colours you can choose.** Studio Inspector → "Video colours" (nothing selected): video background, gradient colours and glow, all caption colours at once; select a layer → its own colours (text, text background, caption text and box, shape fill, video border, the GradientTitle / GlassCard / BarChart template colours). Each colour has 16 swatches (incl. Khmer blue `#032EA1`), a full picker, opacity, an exact value, "None" and reset. Values are checked (`CssColor`: hex / rgb / hsl / names only, no CSS injection). New edit op `set_background`; `null` in an update now resets a prop. Default look unchanged (golden 7/7).

**The 8 gaps from the audit**

| # | Gap | Done |
|---|---|---|
| 1 | Admin model registry | `/admin/models`: status, price, priority (router fallback order), clear override; audited |
| 2 | Feature flags | `/admin/flags`: kill switches for sign-ups, generation, Davin, public shares, plus a maintenance banner; 503 with the flag name |
| 3 | Lawyer note | Admin home shows a "legal pages are drafts" alert until `KVAOS_LEGAL_REVIEWED=1` |
| 4 | Provider-outage runbook | `docs/runbooks/provider-outage.md` |
| 5 | Render-queue load test | `e2e/render-queue.load.spec.ts` (+ `e2e/http.load.spec.ts`) |
| 6 | Davin E2E | `e2e/davin-review.spec.ts`: prompt → approve plan → edit → render → MP4 download → reviewer comment and approval on a review link. Uses a scripted "rehearsal" Davin (`KVAOS_DAVIN_REHEARSAL=1`, test servers only) so it needs no Claude key |
| 7 | Traces per Davin step | `davin.step` span around each tool run |
| 8 | Re-encode uploads | magic bytes must match; images re-encoded, audio/video re-muxed without metadata (GPS/EXIF and appended payloads removed) |

**Security**
- Account lockout: 10 wrong passwords in 15 min → 15 min lock (all IPs), audited, email to the owner; the right password is refused while locked.
- Passwords: at least 10 characters, common-password list (incl. local favourites), no repeats/sequences/email name.
- Client IP: only proxy-appended `X-Forwarded-For` entries are trusted (`KVAOS_TRUSTED_PROXIES`, `KVAOS_TRUST_CF`). Before, a client could fake its IP and skip sign-in rate limits.
- Migration 8 (with rollback): lockout columns and indexes for the hot lookups.

**Scale (docs/scaling.md)**
- Render queue: N renders at once per instance (`KVAOS_RENDER_CONCURRENCY`), round-robin between workspaces, per-workspace cap (Free 2 / paid 5 waiting → 429) and global cap (`KVAOS_RENDER_QUEUE_MAX` → 503), each with `Retry-After`; queued jobs survive a restart; claims are atomic.
- Davin: at most `KVAOS_DAVIN_MAX_RUNS` runs per instance.
- `scripts/db.ts cleanup` removes expired sessions and old email links (run hourly).

**Bugs found by the new tests (existed before Phase 8)**
- MP4/ZIP download returned 500 when the project title was Khmer (non-ASCII `Content-Disposition`). Now RFC 5987.
- Model registry "Save" sent price and priority as text, so every change with a number was refused.
- Fair queue was only "workspace with nothing running first", so one workspace could get two renders before others got one; now round-robin.
- Feature-flag changes showed late on admin pages (Next.js gives pages and API routes separate module copies, so each had its own cache); the cache is now shared per process.

**Checks**
- vitest 214/214 (29 files), golden 7/7, `tsc` 0 (root and web), `next build` OK.
- E2E 8/8 in one run (3.3 min): phone first video; admin takedown + kill switch + model registry; billing; roles; colours; Davin prompt → approve → download → reviewer comment; account lockout; weak password refused.
- Render queue load (6 Free workspaces × 3 renders at once): 12 accepted, 6 refused with 429 + Retry-After, 0 failed, round-robin order, render p50 15 s / p95 28 s.
- HTTP load (one instance on this PC, users acting every ~2 s, signed-in API included): 100 users 0 failed, page p95 117 ms ✅; 300 users 0 failed, p95 1.6 s; 1,000 users 0 failed, p95 9.8 s. One process tops out at ~220 req/s, so 1,000 users active at the same moment need 3–4 instances (see docs/scaling.md). Must be repeated on staging hardware.

## Renamed to Davin; Davin learns from finished videos (2026-12-22)

**Name.** The website and its built-in AI are both called Davin (home page, welcome message, emails, 2FA issuer, MCP title, watermark).

**Davin learning** (`apps/agent/src/lessons.ts`, migration 9). Not model training: no model is trained and no outside model's text is copied.
- Every finished render becomes a *lesson* for its project: format, shots and shot length, text per second, caption style, hook (first 1–2 s), motion, LUTs, audio (voice, music level, ducking), palette, and a *skeleton* composition with all texts (`⟨text:N⟩`), media, title and evidence removed.
- Who built it: Davin, the user by hand, a template, or an outside AI agent over MCP. The MCP `initialize` clientInfo name is stored on the API key, and versions it writes are `createdBy = mcp:<family>:<client>` (claude, chatgpt, gemini, groq, cursor, agent). The lesson's source is the biggest contributor.
- How well it did: score from render tier, QC, delivery, client approval (+3, max 2) or changes requested (−1), plan approved.
- Davin's system prompt lists the 3 best matching lessons; new tools `lessons_find` and `lesson_open`; a LESSONS section in davin.md.
- Privacy: other workspaces see nothing unless the owner/admin opts in on **What Davin learned** (`/app/learning`), and then only structure and skeleton, never topic, client name, texts or media. Users can forget a lesson. Admin `/admin/lessons`: stats by source, shared pool, hide (audited). Kill switch flag `learning`.

**Checks**: vitest 223/223 (+9 lessons tests: agent names, no text left in skeletons, scoring, Claude over MCP → lesson → approve/deliver, recall in own workspace, opt-in sharing structure only, admin hide, kill switch, template-only skipped); migration 9 rollback tested.

## Phases 5–7: what each one needed before it could start

| Phase | Builds | Needs from you (keys/accounts; I never enter them myself) |
|---|---|---|
| 5 | Recipes and QC (`05_recipes_and_qc.md`) | Nothing new expected |
| 6 | HQ render and publishing (`06_hq_render_and_publish.md`): 4K/120 fps, platform upload | Platform accounts (YouTube/TikTok/Facebook) when you want to publish |
| 7 | Launch website (`07_launch_website.md`): Postgres, S3, real email, hosting, billing | Hosting, a domain, Stripe (test mode first) |