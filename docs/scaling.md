# Scaling to 1,000+ users

How the app behaves under load, what each instance can take, and how to grow. Measured numbers are in
`docs/PROGRESS.md` (Phase 8 checks); repeat them on staging before launch (`infra/k6/load.js` or `npm run load-test`).

## What runs where

| Part | Shared between instances? | Limit / setting |
|---|---|---|
| Web + API (Next.js) | stateless; add instances behind the load balancer | `POOL_MAX` DB connections each |
| Database | one Postgres (managed), point-in-time recovery | indexes for hot lookups: migration 8 |
| Sessions, ledger, audit, flags | in Postgres | flags cached 15 s per instance |
| Rate limits | Upstash Redis when `UPSTASH_*` is set (else per instance) | `auth`, `api_write`, `spend`, `public` rules |
| Render queue | job rows in Postgres; each instance runs the jobs it received, claims each one atomically, and picks up queued rows after a restart (instances do not yet steal each other's jobs, see "Growing further" 3) | `KVAOS_RENDER_CONCURRENCY`, `KVAOS_RENDER_QUEUE_MAX`, per workspace Free 2 / paid 5 pending |
| Davin runs | per instance | `KVAOS_DAVIN_MAX_RUNS` (default 20); one run per project |
| Media files | R2/S3 when `S3_*` is set; local disk is the worker cache | signed links for downloads |

## What 1,000 users means

1,000 registered users are typically 100–200 active in a day and 20–60 at the busiest moment. Each active user
makes a request every few seconds (pages, timeline saves, progress polling). The heavy part is not HTTP, it is
**rendering and generation**:

- HTTP: one instance on a developer PC served 1,000 simulated users (see PROGRESS, Phase 8). Production should
  run at least two instances for headroom and zero-downtime deploys; confirm on staging hardware with k6.
- Renders: a 12 s 1080p draft takes about 10–20 s of one CPU core. With `KVAOS_RENDER_CONCURRENCY=2` on a
  4-vCPU worker, one instance finishes ~400–700 drafts an hour. Add worker instances when the queue p95 wait
  (Grafana "render queue") stays above 2 minutes.
- AI generation runs at the providers; the limit is credits and provider quotas, not our servers.
- Davin: each run is mostly waiting for Claude. 20 runs per instance is safe; raise it with the Anthropic rate limit.

## Measured (one `next start` instance on a developer PC, PGlite in the same process, load generator on the same PC)

| Simulated users (each acting every ~2 s) | Requests/s | Failed | Page p95 | API p95 (signed in) | Health p95 | Targets |
|---|---|---|---|---|---|---|
| 100 | 149 | 0 | 117 ms | 80 ms | 44 ms | ✅ all met |
| 300 | 223 | 0 | 1.6 s | 1.6 s | 574 ms | ✗ latency |
| 1,000 | 210 | 0 | 9.8 s | 9.0 s | 3.2 s | ✗ latency |

**Reading it:** nothing failed even at 1,000 users, but one process tops out at **~220 requests/s**; above that,
requests wait in line. 100 users acting non-stop is roughly what 1,000–2,000 registered users produce at the busiest
hour, so one instance covers launch; 1,000 users *all active at once* (~500 req/s) needs **3–4 instances** with
managed Postgres (in production the database runs outside the Node process, which frees the CPU PGlite uses here).
Repeat on staging hardware before trusting these numbers.

Render queue (6 Free workspaces × 3 renders at once, concurrency 1): each workspace got 2 accepted and 1 refused
(429 + `Retry-After`), all 12 renders finished, none failed, order was round-robin; a 1080p draft took p50 15 s.

## CDN rule for the public site

Public pages read the session and consent cookies, so Next marks them `private, no-store`. Visitors without cookies
all get the same page, so at the CDN (Cloudflare):

- Cache `/`, `/en`, `/pricing`, `/gallery`, `/features/*`, `/blog/*`, `/docs/*`, `/faq`, `/legal/*` (and the `/en/...` versions)
  for 5 minutes **only when the request has no `kvaos_session` and no `kvaos_consent` cookie** (Cache Rule: "Bypass cache
  on cookie"), and override the origin's Cache-Control for those.
- Always cache `/_next/static/*` and `/media/*` (immutable).
- Never cache `/api/*`, `/app/*`, `/admin/*`, `/v/*`, `/review/*`.

That takes most anonymous traffic (marketing, ads, shared links) off the app servers.

## Protections that keep one heavy user from slowing everyone

- **Fair render queue:** workspaces take turns (round-robin), so 5 renders from one workspace do not delay others.
- **Bounded queue:** per-workspace pending cap (429 + `Retry-After`) and a global cap (503 + `Retry-After`).
- **Rate limits** per IP for sign-in, per user for writes, per workspace for spend.
- **Kill switches** (`/admin/flags`): generation, Davin, sign-ups, public shares.
- **Budgets:** credits are held before paid work; daily caps per workspace.

## Growing further

1. 2 → 4 web instances; `POOL_MAX` × instances must stay under the database's connection limit (use PgBouncer above ~200).
2. Separate render workers: run the same image with only the queue pump (no public traffic), `KVAOS_RENDER_CONCURRENCY` = cores / 2.
3. Move the render queue to a dedicated queue (e.g. Postgres `SKIP LOCKED` worker loop or a managed queue) when there are more than ~5 workers.
4. CDN for `/media/*`, `/_next/static/*` and finished renders (R2 public bucket or signed CDN links).
5. Read replica for the admin console and analytics queries.
