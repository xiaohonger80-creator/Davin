# PHASE 6 / 7 — 4K / 120 fps rendering, delivery, publishing, MCP server

> **ខ្មែរ**៖ ដំណាក់កាលទី ៦ បន្ថែមការចេញវីដេអូកម្រិតខ្ពស់រហូតដល់ 4K 120fps ដោយបំបែកជាកំណាត់ ហើយចេញស្របគ្នាលើម៉ាស៊ីនច្រើន, ការរៀបចំក្លីប (Upscale, បន្ថែម Frame), កញ្ចប់ប្រគល់ការងារ, ការបោះផ្សាយទៅបណ្ដាញសង្គម (ដោយមានការយល់ព្រម), ការជូនដំណឹង និងការបើក Davin ជា MCP Server។

---

**Copy everything below into Claude Code.**

You are building Phase 6 of 7 of **Khmer AI Video Agent OS**. Phases 1–5 are complete. Read `docs/PROGRESS.md`, then sections 17, 20.4 (notifications) and 10 (MCP server part) of `docs/VIDEO_AGENT_OS_MASTER_PROMPT.md`.

## Goal
Any project can be rendered from draft up to a 4K 120 fps master, quickly and reliably, and delivered or published.

## In scope
1. **Render tiers** from section 17.1: add `hd_pro`, `uhd` (H.265 Main10), and `uhd_hfr` (3840×2160 @ 120 fps, H.265 Main10 MP4 or ProRes 422 HQ MOV). 4K uses Remotion `scale: 2` from 1920×1080 designs.
2. **`render_plan(tier)`**: estimates time, storage size, and cost from measured past render speeds per tier. Davin shows it before starting.
3. **Media preparation** (`prepare_media`, section 17.2): AI upscaling to 4K, RIFE frame interpolation to 120 fps (or frame hold, chosen per shot and recorded), constant-fps conversion of phone footage, 48 kHz / 24-bit audio. Results are cached by `(asset hash, fps, size)`. Runs on GPU workers.
4. **Chunked parallel render** (section 17.3):
   - Cloud: Remotion Lambda (`renderMediaOnLambda`, `framesPerLambda`).
   - Self-hosted: GPU/CPU workers rendering `frameRange` chunks (muted), audio rendered once, lossless FFmpeg concat, two-pass loudnorm, mux, ffprobe verification.
   - Failed chunks re-render alone. Progress and ETA stream over SSE.
5. **Delivery package**: MP4/MOV, SRT/VTT, thumbnail (generated + editable cover), `project.zip` (composition, layers, asset list), Evidence Pack ZIP, and a checksum file. Signed download links.
6. **Share pages**: `/v/[shareId]` watch page (only when the owner enables sharing) and `/review/[token]` with frame-accurate comments and approve/request-changes.
7. **Publishing** (`publish`, always needs explicit user approval for each post): YouTube, TikTok, and Facebook through their official APIs, with title, description (including the bibliography for evidence-based videos), hashtags, cover, and scheduling. Show the result URL afterwards.
8. **Notifications**: in-app + email (and optional Telegram bot) for plan ready, render finished/failed, budget at 80 %, comment added.
9. **Davin as an MCP server** (`/mcp`): `davin.create_video`, `davin.edit_video`, `davin.status`, `davin.export`, with workspace API keys and the same budget guard.

## Out of scope
Stripe billing, teams/admin, the public marketing site (phase 7).

## Done when
- [ ] A 3-minute project renders at `uhd_hfr`. ffprobe confirms 3840×2160, 120 fps, H.265 Main10, the correct duration, and A/V drift under 1 frame.
- [ ] The same project at 30 fps and 120 fps has identical timing at 5 checked timestamps.
- [ ] One forced chunk failure re-renders only that chunk, and the final file is correct.
- [ ] Vision QC confirms that the 720p preview and the 4K final match at 10 timestamps.
- [ ] The render estimate is within ±30 % of the actual time after 5 calibration renders.
- [ ] Publishing to YouTube (test channel) works only after approval, and the result URL is shown.
- [ ] An external Claude Code session can create and export a video through the MCP server.
