# Runbook: AI provider outage

An outside provider is down or slow: a Hugging Face Space, a paid video/image model, a TTS voice (VoxCPM2, Edge, KiriTTS), Anthropic (Davin), or email.

## Signs

- Grafana `kvaos` dashboard: generation failure rate above 20 % for one model, or `gen_job_seconds` p95 doubled.
- `/admin/models`: a model shows **degraded** or **down** with a health reason (the router computes this from the last 30 min of jobs).
- Users report "generation failed" or Davin not answering; `/admin/jobs` lists many failed jobs for one `modelId`.

## First 10 minutes

1. **Confirm it is the provider.** Check the provider status page and `/admin/jobs` errors. If every model fails, it is probably ours (network, storage, keys). Go to `incident-response.md`.
2. **Take the model out of routing.** `/admin/models`, pick the model, set status `down`, reason "provider outage <ticket>". The router stops choosing it immediately; the next model in the fallback chain is used.
3. **Check the fallback chain.** If the next best model is much more expensive, lower its `priority` or raise a cheaper one so users are not charged more by surprise. Price changes need a second admin's OK.
4. **Release stuck credits.** `/admin/jobs` → *Reconcile stuck jobs*. Held credits of jobs that never finished go back to the workspaces.
5. **If there is no fallback** (e.g. the only Khmer voice is down, or Anthropic for Davin):
   - `/admin/flags` → turn `generation` or `davin` **off** with a reason. Users see a clear "switched off for now" message instead of failures; no credits are held.
   - Turn `maintenance_banner` **on**.
6. **Tell users.** Status page and an in-app note: what is affected, the workaround (templates, manual editing, Edge voice), and the next update time.

## While it lasts

- Recheck every 30 min. Do not set the model back to `up` on the first good request; wait for 15 min of healthy jobs (the health window shows them).
- Keep a list of affected workspaces from `/admin/jobs` for credits.

## Recovery

1. `/admin/models` → *Clear override* (back to the YAML), or set `degraded` first for 30 min.
2. Turn flags back to **default**.
3. Reconcile jobs again and check that no holds remain.
4. Grant goodwill credits for failed paid jobs when needed (`/admin/workspaces`, reason "outage <date>"). Every grant is audited.
5. Write the post-incident note (template in `incident-response.md`) within 48 h: timeline, cause, what users saw, changes to the fallback chain.

## Prevention

- Every model kind should have at least two models that work, from different providers. `/admin/models` makes a single-provider kind easy to spot.
- Free HF Spaces can sleep or queue: keep a paid fallback with a low priority, or none, and accept the flag-off path.
