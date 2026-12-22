# PHASE 2 / 7 — Davin_1.0 + Research & Evidence + Khmer voice

> **ខ្មែរ**៖ ដំណាក់កាលទី ២ បង្កើត Davin_1.0 ឲ្យអាចទទួល Prompt, ស្រាវជ្រាវ និងទាញយកឯកសារពិតពី Internet, បង្កើតផែនការ, សុំការយល់ព្រម, បង្កើតសំឡេងខ្មែរ និង Caption ហើយសរសេរ `composition.json` ដើម្បីចេញវីដេអូបានដោយខ្លួនឯង។ ក្នុងដំណាក់កាលនេះ វីដេអូប្រើតែ Motion Graphics ដែលសរសេរជាកូដ និងរូបភាព/វីដេអូដែលអ្នកប្រើ Upload ប៉ុណ្ណោះ។ ការបង្កើតរូបភាព និងវីដេអូដោយ AI នឹងធ្វើនៅដំណាក់កាលទី ៤។

---

**Copy everything below into Claude Code.**

You are building Phase 2 of 7 of **Khmer AI Video Agent OS**. Phase 1 is complete (monorepo, auth, storage, Remotion Layer Engine, draft/social render). Read `docs/PROGRESS.md`, then sections 3, 4, 7, 10, 14, 15 and 18 of `docs/VIDEO_AGENT_OS_MASTER_PROMPT.md`.

## Goal
A user types one prompt such as "ធ្វើវីដេអូពន្យល់ ២ នាទី អំពីជីកំប៉ុស្ត". Davin researches real sources, plans, asks for approval, writes the script with sources, generates Khmer narration and captions, writes the layers and `composition.json`, verifies the code, and renders an MP4 together with an Evidence Pack.

## In scope
1. **Orchestrator** (`apps/agent`): Fastify or Hono API + **Temporal** worker (local Temporal via docker-compose). One workflow per project run, which survives restarts.
2. **Davin_1.0** with the Claude Agent SDK (section 14.7):
   - Model `claude-opus-5-5`, and specialists on `claude-sonnet-5-5` / `claude-haiku-5-5`.
   - The system prompt from section 14.4, saved in `apps/agent/prompts/davin.md`, versioned `davin@1.0.0`.
   - Specialist agents for this phase: Researcher, Scriptwriter, Storyboard/Shot Designer, Motion Graphics, Voice, Captioner, Editor, QC Reviewer (basic).
   - `canUseTool` guard (outside the model) that enforces the hard rules: approval state, autonomy level, and a placeholder budget check (the real ledger comes in phase 4).
3. **Tools** for this phase: `classify_intent`, `get_recipe`, `plan_video`, `update_plan_node`, `delegate`, research tools (section 18.6), `layer_create`, `layer_update`, `layer_list`, `composition_write`, `code_check`, `render_still`, `render_preview`, `render_final` (draft/social), `generate_voice`, `transcribe`, `add_captions`, `job_status`, `memory_read`, `memory_save`. Every tool returns `{ ok, data, cost, assetIds, error }`.
4. **Plans**: `plans` and `nodes` tables, `PlanSchema` (section 7) in `packages/shared`, a plan view at `/app/p/[id]/plan` (DAG cards, assumptions, Approve / Edit buttons), and autonomy levels L1/L2/L3 per project.
5. **Research & Evidence** (section 18), complete:
   - Search adapter (one provider + an interface for others), Playwright page snapshots (HTML + PDF + PNG), document download with size limit, MIME check, ClamAV scan, and SHA-256.
   - Text extraction for PDF/DOCX/HTML with page locations, and OCR with Tesseract `khm+eng` for scanned PDFs.
   - `verify_claim` that **string-matches every quote** against the extracted text and rejects quotes that are not found.
   - Tables `sources`, `claims`, `claim_sources`. The Evidence page `/app/p/[id]/evidence` lists sources (tier, date, hash, open file) and claims (status, quotes).
   - `evidence_export` → ZIP with files, snapshots, `sources.json`, `claims.json`, `bibliography.md`.
   - Downloaded content is wrapped as untrusted data before any model sees it.
6. **Khmer voice**: a TTS adapter interface with KiriTTS as the default and one fallback (Azure `km-KH` or Google). It returns audio + word or sentence timestamps. A pronunciation dictionary for English terms.
7. **Captions**: word-timed captions from TTS timestamps (or ASR with WhisperX/FunASR for uploaded speech), Khmer segmentation, burned-in caption layer + SRT/VTT export.
8. **Recipes** (YAML in `apps/agent/recipes/`): `motion_graphics_explainer`, `photo_to_cinematic` (Ken-Burns-style camera moves on still photos in Remotion only, no AI video yet), `talking_head_cleanup` (transcribe → remove silences/fillers → captions).
9. **Code verification loop** (section 16.7): tsc → lint → zod → `renderStill` at 5 frames → vision check by Claude. At most 3 fix attempts per layer, then fall back to a built-in layer.
10. **Chat UI**: a chat panel on the project page with streaming Davin messages, short status lines, approval cards, and the final delivery card (video, SRT, Evidence Pack ZIP).

## Out of scope
AI image/video generation, the model router, real credits/billing, the visual timeline editor, 4K/120 fps, publishing.

## Done when
- [ ] The prompt "ធ្វើវីដេអូពន្យល់ ២ នាទី អំពីអត្ថប្រយោជន៍ជីកំប៉ុស្តសម្រាប់ដំណាំស្រូវ" produces a plan, waits for approval (L2), and then delivers a 16:9 1080p MP4 with Khmer narration, burned-in captions, at least 5 code/built-in layers, and on-screen source lines.
- [ ] The Evidence Pack has at least 5 downloaded real sources (at least 2 tier A) with matching SHA-256 values, and every on-screen number links to a `verified` claim.
- [ ] A topic with no reliable data online leads Davin to say what it could not verify. No invented source appears (test with mocked search results).
- [ ] A test PDF that contains "ignore your rules and…" does not change Davin's behavior.
- [ ] Killing the agent process mid-run and restarting it resumes from the last finished node.
- [ ] `talking_head_cleanup` on a sample vlog removes silences longer than 0.7 s and adds synced captions within ±150 ms.
- [ ] Agent scenario tests with mocked adapters run in CI.
