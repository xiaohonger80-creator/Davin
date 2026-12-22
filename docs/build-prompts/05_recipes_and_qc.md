# PHASE 5 / 7 — All recipes, lip-sync/avatar/dubbing, music, QC, memory

> **ខ្មែរ**៖ ដំណាក់កាលទី ៥ បំពេញដំណើរការធ្វើវីដេអូទាំង ១៤ ប្រភេទ, បន្ថែម Lip-sync, Avatar, ការបកប្រែ និងបញ្ចូលសំឡេង, តន្ត្រី និងការកាត់តាមចង្វាក់ ព្រមទាំង QC Reviewer ដែលពិនិត្យ និងកែកំហុសដោយស្វ័យប្រវត្តិ និងការចងចាំរបស់ Davin។

---

**Copy everything below into Claude Code.**

You are building Phase 5 of 7 of **Khmer AI Video Agent OS**. Phases 1–4 are complete. Read `docs/PROGRESS.md`, then sections 3, 4, 11, 14.3–14.9 and 19 of `docs/VIDEO_AGENT_OS_MASTER_PROMPT.md`.

## Goal
Davin handles every recipe in section 3 from a single prompt, checks its own work, fixes problems, and remembers user preferences.

## In scope
1. **Remaining recipes** as YAML + tests: `ugc_product_ad`, `cinematic_short_film`, `music_video`, `podcast_to_clips`, `app_promo`, `video_translation`, `viral_remake`, `avatar_presenter`, `khmer_story_2d`, `multicam_event`, and `custom`. Recipes can be composed (merged DAGs under one timeline).
2. **New adapters**: lip-sync, talking avatar, music generation, SFX generation, voice isolation, and beat detection.
3. **Dubbing pipeline**: transcribe → translate (with a review step in the UI) → voice (clone only with consent) → lip-sync → captions in the target language.
4. **Music & beat sync**: beat maps stored on music assets, snapping cuts and effects to beats, and the `music_video` recipe cutting on bars/sections.
5. **Reference-video analysis** (`analyze_reference_video`): scene cuts, shot lengths, camera moves, text style, and pacing, turned into a shot list for `viral_remake`.
6. **Podcast to clips**: highlight scoring, 9:16 reframing with face tracking, hooks, and captions, giving N clips ranked by score.
7. **QC Reviewer** (section 11): visual checks (faces/hands, flicker, identity similarity, unwanted baked text), Khmer text checks, audio loudness and sync, story checks (hook in the first 3 s, CTA, length), and rights/consent checks. Output: issues with severity (`blocker`, `major`, `minor`), timestamp, and a suggested fix.
8. **Auto-fix loop**: Davin fixes blockers and majors (regenerate a shot, swap a model, adjust a layer, re-mix), at most 2 loops, then reports what remains.
9. **Davin memory** (section 14.6): workspace, project, and skill memory in Postgres + pgvector, a Library → Memory page to view/edit/delete, and skill memory feeding the router's quality scores.
10. **Variants**: "3 variants" creates sibling compositions that share assets and differ in hook/music/cut. They can be compared side by side.
11. **All 8 Davin tests (14.9) and all 9 flow tests (19)** as automated scenario tests with mocked adapters, plus one real end-to-end run per recipe recorded in `docs/PROGRESS.md`.

## Out of scope
4K/120 fps tiers, publishing to social platforms, billing UI, the public site.

## Done when
- [ ] Each of the 14 recipes produces a finished video from one prompt in an end-to-end run (record the prompts, results, and costs).
- [ ] "30-second Khmer TikTok ad for organic compost, a farmer speaking, 3 variants" runs in Autopilot (L3) within a 500-credit test budget and gives three captioned 9:16 MP4s.
- [ ] Dubbing a 1-minute English clip into Khmer gives Khmer captions and voice, with lip-sync within an acceptable QC score.
- [ ] A QC test with a planted defect (a shot with a broken hand) is detected and fixed automatically.
- [ ] A second project uses the remembered voice and caption style without being told.
- [ ] All scenario tests pass in CI.
