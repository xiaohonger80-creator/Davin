# PHASE 4 / 7 — AI generation, model router, credits, consistency, camera presets

> **ខ្មែរ**៖ ដំណាក់កាលទី ៤ ភ្ជាប់ម៉ូដែល AI សម្រាប់បង្កើតរូបភាព និងវីដេអូ (ផ្នែក Higgsfield)៖ ប្រព័ន្ធជ្រើសម៉ូដែល, ការគិតថ្លៃ Credits ពិត និងការការពារថវិកា, តួអង្គ/ផលិតផល/ទីកន្លែងដដែលគ្រប់ឈុត, បណ្ណាល័យចលនាកាមេរ៉ា និងទំព័រ Storyboard។

---

**Copy everything below into Claude Code.**

You are building Phase 4 of 7 of **Khmer AI Video Agent OS**. Phases 1–3 are complete. Read `docs/PROGRESS.md`, then sections 1, 5, 6, 10, 14.2 and 20.5 (ledger part only) of `docs/VIDEO_AGENT_OS_MASTER_PROMPT.md`.

## Goal
Davin can generate images and video clips with the best available model for each shot, keep characters and products consistent, apply camera-motion presets, and never spend more than the approved budget.

## In scope
1. **Model registry** (`packages/adapters/registry/*.yaml`): `ModelEntry` from section 5, loaded as data, with an admin-editable override table in the database.
2. **Adapters** (`ToolAdapter` contract, section 10) for at least: 2 image models, 3 video models (text-to-video, image-to-video, first/last frame), 1 upscaler, plus the existing TTS/ASR. Use only official APIs/SDKs. Each adapter supports `estimate`, `submit` (with an idempotency key), `status`, and webhooks where the provider offers them. Users can bring their own encrypted API keys.
3. **Capability router**: scoring from section 5 with Fast / Balanced / Best preferences, a fallback chain, and health status per model (up/degraded/down from recent errors).
4. **Credits ledger** (append-only): `grant`, `hold`, `capture`, `release`, `refund`, `adjust`. A balance is always computed from the ledger. Hold on submit, capture on success, release on failure.
5. **Budget & safety guard**: the real `canUseTool` guard. It blocks any paid call that would exceed the approved plan budget, the workspace daily cap, or the balance, and it blocks publishing without approval and cloning without consent. Unit tests cover every rule.
6. **Job tracking**: never resubmit a paid job without confirming it failed (`status` first). Stuck-job timeouts and safe retries.
7. **Entity packs** (section 6 `entities`): Library pages for Characters, Products, Locations, Voices, and Styles. A character pack = reference images (front/side/3/4), outfit, and style lock. A product pack = clean product shots and logo. Face-embedding similarity is stored for QC.
8. **Consent records**: a person-based entity (real face or voice) requires an uploaded consent recording + checkbox statement. `check_consent` returns true/false with the record id.
9. **Camera & VFX preset library**: at least 60 camera presets and 20 VFX presets as YAML (section 5 format) with `label_km`, `label_en`, intent, per-model overrides, and a short preview clip for the picker.
10. **Storyboard page** `/app/p/[id]/storyboard`: a grid of shots with key frame, camera-preset badge, duration, dialogue, model, and cost. Approve, regenerate, "variants ×4", change model/preset per shot.
11. **Parallel generation**: shots run in parallel up to a per-workspace concurrency limit. The Editor builds the rough cut with placeholders and swaps in clips as they finish.
12. **Provenance**: every generated asset stores prompt, model, seed, inputs, cost, and node id. The Inspector shows it with a "regenerate with changes" button.
13. **Usage page** `/app/settings/usage`: credits by project, model, and agent.

## Out of scope
Lip-sync/avatar/dubbing, the full recipe set, 4K/120 fps, Stripe payments (credits are granted manually/by seed in this phase), the public site.

## Done when
- [ ] "Animate this photo with a crash zoom, 5 s, 9:16" picks a model, shows the estimate, and after approval returns a clip that is placed on the timeline.
- [ ] A 6-shot storyboard with one character keeps the face consistent (face similarity above the threshold in at least 5 of 6 shots).
- [ ] Forcing the chosen model "down" re-routes to the fallback with no double charge (ledger test).
- [ ] A plan estimated above the budget stops and asks. No job is submitted (guard test).
- [ ] A failed job releases its hold. A successful one captures the exact provider cost. The ledger sum equals the balance shown in the UI.
- [ ] Creating a voice clone without a consent record is refused with a clear explanation.
- [ ] Every generated asset shows its prompt, model, seed, and cost in the Inspector.
