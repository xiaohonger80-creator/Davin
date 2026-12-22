# Davin

A video platform for Khmer content, where each layer is written as code (Remotion). One Composition JSON describes the whole video, and the same document drives both the web preview and the final render.

## Run it on this machine

```powershell
npm install
npm run dev          # http://localhost:3000
```

1. Go to `/signup` and create an account.
2. Open `/dev/mailbox` and click the verification link.
3. Create a project with "start with demo" checked. The Player shows a preview right away.
4. Click "ចេញវីដេអូ · 1080p" (Render · 1080p). When it is done, download the MP4.

## Commands

| Command | What it does |
|---|---|
| `npm test` | Unit tests (shared, engine, config, db, ui) |
| `npm run test:golden` | Real renders: Khmer frames, 30/60 fps timing, code layers |
| `npm run typecheck` | TypeScript for packages, worker and scripts |
| `npm run render:demo` | Render the demo from the command line → `storage/renders/` |
| `npm run lint:layers <file>` | Check one code layer against the Layer Code Rules |

## Layout

```
packages/shared   Composition JSON schema, time helpers, Khmer text, render tiers
packages/engine   Remotion compositions: layers, animation, audio ducking, templates
packages/config   Layer Code Rules (ESLint)
packages/db       Database schema + migrations (PGlite locally)
packages/ui       Theme tokens + km/en messages
apps/worker       Compile code layers, bundle, render MP4, ffprobe
apps/web          Next.js: sign-in, projects, Studio (Player + JSON + assets + renders)
docs/             Master prompt, build prompts per phase, PROGRESS.md
```

Progress and the deviations from the build prompts are recorded in [docs/PROGRESS.md](docs/PROGRESS.md).
