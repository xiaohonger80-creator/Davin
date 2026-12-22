# Build Prompts — Khmer AI Video Agent OS + Davin_1.0

## ខ្មែរ៖ របៀបប្រើ

Master Prompt (`VIDEO_AGENT_OS_MASTER_PROMPT.md`) វែងពេកសម្រាប់ឲ្យ AI សាងសង់ក្នុងពេលតែមួយ។ ដូច្នេះវាត្រូវបានបំបែកជា **Prompt ៧ ដំណាក់កាល**។ ដំណាក់កាលនីមួយៗមានគោលដៅ, អ្វីដែលត្រូវធ្វើ, អ្វីដែលមិនទាន់ធ្វើ និងលក្ខខណ្ឌ "ចប់ហើយ" ច្បាស់លាស់។

**ជំហានប្រើ៖**
1. បង្កើតថតគម្រោងទទេមួយ ហើយដាក់ឯកសារ `VIDEO_AGENT_OS_MASTER_PROMPT.md` ក្នុងថត `docs/` របស់គម្រោង។
2. បើក Claude Code (ឬ Cursor) នៅក្នុងថតនោះ។
3. ចម្លង Prompt **ដំណាក់កាលទី ១** ទាំងមូល ហើយបិទភ្ជាប់។
4. រង់ចាំឲ្យវាធ្វើចប់ ហើយពិនិត្យបញ្ជី **"Done when"** ម្ដងមួយៗ។ បើមានចំណុចណាមួយមិនទាន់ដំណើរការ ប្រាប់វាឲ្យកែសិន។
5. Commit កូដ (Git) រួចទើបបន្តទៅ **ដំណាក់កាលទី ២**។ ធ្វើបែបនេះរហូតដល់ដំណាក់កាលទី ៧។

**កុំរំលងដំណាក់កាល** ព្រោះដំណាក់កាលក្រោយពឹងលើកូដរបស់ដំណាក់កាលមុន។ ពេលវេលាដែលបានប៉ាន់ស្មានខាងក្រោម គឺសម្រាប់អ្នកអភិវឌ្ឍម្នាក់ដែលធ្វើការជាមួយ AI។ ពេលវេលាពិតអាចខុសពីនេះ។

## English: how to use

1. Create an empty project folder and put `VIDEO_AGENT_OS_MASTER_PROMPT.md` in its `docs/` folder.
2. Open Claude Code (or Cursor) in that folder.
3. Paste the whole **Phase 1** prompt.
4. When it finishes, check every **"Done when"** item yourself. Ask it to fix anything that fails.
5. Commit, then move on to the next phase.

## The 7 phases

| # | File | Builds | Rough effort |
|---|---|---|---|
| 1 | `01_foundation_and_engine.md` | Monorepo, database, auth, storage, design system, app shell, **Remotion Layer Engine**, draft/social render, CI | 1–2 weeks |
| 2 | `02_davin_and_research.md` | Davin_1.0 agent loop, tools, plans + approval, **research + Evidence Pack**, Khmer TTS + captions, first 3 recipes | 2–3 weeks |
| 3 | `03_studio_timeline.md` | Studio editor: player, timeline, layers panel, inspector, code tab, transcript editing, audio mix, chat edits with undo | 2–3 weeks |
| 4 | `04_generation_and_consistency.md` | Model registry + router, AI adapters, credits ledger + budget guard, entity packs, camera/VFX presets, storyboard | 2–3 weeks |
| 5 | `05_recipes_and_qc.md` | All 14 recipes, lip-sync/avatar/dubbing, music/beat sync, QC Reviewer + auto-fix, Davin memory | 2–3 weeks |
| 6 | `06_hq_render_and_publish.md` | 4K / 120 fps tiers, media preparation, chunked parallel render, delivery packages, publishing, notifications, MCP server | 1–2 weeks |
| 7 | `07_launch_website.md` | Public site, pricing + Stripe billing, teams/roles, admin console, legal pages, security hardening, analytics, monitoring, production deploy | 2–3 weeks |

## Rules that apply to every phase (put them at the top of each session)

- Read `docs/VIDEO_AGENT_OS_MASTER_PROMPT.md` first. It is the specification. If the phase prompt and the master prompt disagree, the phase prompt wins for scope and the master prompt wins for details.
- Build only what the phase lists. Leave clear `TODO(phase-N)` markers for later work.
- TypeScript strict mode, Zod at every boundary, no secrets in code, and `.env.example` updated in each phase.
- Write the tests named in "Done when" and run them before saying the phase is complete.
- At the end of each phase, update `docs/PROGRESS.md` with what was built, how to run it, known issues, and next steps.
