# PHASE 3 / 7 — Studio: timeline, layers, transcript editing, chat edits

> **ខ្មែរ**៖ ដំណាក់កាលទី ៣ សាងសង់ Studio សម្រាប់កែវីដេអូ ដូចកម្មវិធីកាត់តវីដេអូពិតៗ៖ Timeline ច្រើនជាន់, Layers Panel, Inspector, ផ្ទាំងកែកូដ, ការកែវីដេអូតាមអត្ថបទនៃការនិយាយ, ការលាយសំឡេង និងការកែតាមការជជែកជាមួយ Davin ដែលអាចត្រឡប់ក្រោយ (Undo) វិញបាន។

---

**Copy everything below into Claude Code.**

You are building Phase 3 of 7 of **Khmer AI Video Agent OS**. Phases 1–2 are complete. Read `docs/PROGRESS.md`, then sections 8, 9, 16.8 and 20.8 of `docs/VIDEO_AGENT_OS_MASTER_PROMPT.md`.

## Goal
A professional browser-based editor at `/app/p/[id]` where users and Davin edit the same `composition.json`, with every change visible at once in the Player and undoable.

## In scope
1. **Studio layout**: chat with Davin on the left, Player in the center, Inspector on the right, Timeline at the bottom. Panels can be resized and collapsed, and the layout is saved per user.
2. **Edit operations** (`packages/shared/edit-ops.ts`): pure functions on `CompositionDoc` for `insert`, `overwrite`, `trim`, `split`, `ripple_delete`, `move`, `set_speed`, `add_transition`, `add_effect`, `keyframe`, `reframe`, `duck_music`, `normalize_loudness`, `apply_lut`, `add_captions`, `replace_clip`, `mark`. Each returns `{ doc, diff }`, is unit-tested, and is the **only** way the composition changes, for both humans and Davin (`timeline_edit(ops[])`).
3. **History**: every operation creates a version with a readable diff ("Cut 3 fillers, −2.4 s"). Undo/redo with ⌘Z / ⇧⌘Z, named snapshots, and restore.
4. **Timeline component** (canvas or WebGL for performance): tracks, clips with thumbnails and waveforms, playhead, zoom, snapping (to clips, markers, beats), multi-select, drag/trim/split, a ripple toggle, and markers.
5. **Layers panel**: tracks and layers with show/hide, lock, solo, rename, reorder, and color labels.
6. **Inspector**: forms generated from each layer's zod schema (text, numbers, colors, asset pickers, keyframe editor) and a **Code tab** (Monaco) for code layers. Davin's code changes appear as a diff that the user accepts or rejects. Saving runs `code_check` and shows errors inline.
7. **Transcript editing**: the transcript panel shows word-timed text for every speech clip. Deleting or reordering words applies the matching cuts. Fillers (Khmer and English lists), long silences, and repeated takes are highlighted with "remove all".
8. **Audio**: per-track volume/mute/solo, clip gain, fades, automatic ducking, loudness meter (LUFS), and noise reduction as an asset-processing job (DeepFilterNet).
9. **Chat edits**: Davin receives the current selection and playhead time as context. "Make the intro faster" becomes `timeline_edit` operations, shown as a diff card with Undo.
10. **Performance**: 720p proxies for all video, lazy-loaded thumbnails and waveforms. Scrubbing must stay smooth on a 10-minute project with 200 clips.
11. **Keyboard shortcuts**: space, J/K/L, I/O, S (split), Delete, ⌘D duplicate, arrow keys for frame steps, plus a shortcuts help dialog.
12. **Comments**: frame-accurate comments on the timeline (used for team review in phase 7).

## Out of scope
AI generation, billing, 4K renders, publishing, the public site.

## Done when
- [ ] Every edit operation has unit tests, including ripple behavior and fps changes.
- [ ] A user can build a 60-second video entirely by hand (upload, arrange, trim, title, captions, music with ducking) and render it at `social`.
- [ ] Deleting a sentence in the transcript removes exactly that range from the timeline (±1 frame).
- [ ] "Remove all silences over 0.7 s" on a 5-minute vlog works, and one Undo restores everything.
- [ ] The chat command "make the title gold and twice as big" changes only the title layer and shows a diff with Undo.
- [ ] Editing a code layer in the Code tab with an error shows the error, and the Player keeps the last working version.
- [ ] Scrubbing a 10-minute, 200-clip project stays above 30 fps in the UI on a mid-range laptop (measured with the Performance panel).
- [ ] E2E test: open project → split clip → undo → redo → render.
