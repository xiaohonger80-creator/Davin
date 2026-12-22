# Runbook: incident response

**When:** the site is down, errors spike in Sentry, an alert fires, or a user reports data exposure.

## 1. Triage (first 10 minutes)
1. Open `/api/health`. `503` = database unreachable; timeout = app down.
2. Check the latest deploy in GitHub Actions → *Deploy*. If the incident started right after it, roll back (step 3).
3. Look at Sentry (`SENTRY_DSN` project) for the top new error, and Grafana *Khmer AI Video — operations*.
4. Post in the team channel: what is broken, since when, who is on it.

## 2. Severity
| Level | Example | Response |
|---|---|---|
| SEV1 | site down, payments broken, data leak | all hands, status update every 30 min |
| SEV2 | renders failing, one provider down | owner fixes today |
| SEV3 | a page or feature degraded | ticket |

## 3. Roll back
Re-run the *Deploy* workflow for the last good commit (`workflow_dispatch` on that SHA), or in DigitalOcean App Platform → *Deployments* → redeploy the previous image. Migrations are additive; if a migration must be undone: `npm run db -- migrate down` (see `scripts/db.ts`), then redeploy.

## 4. Suspected security incident
1. Rotate secrets: `KVAOS_SESSION_SECRET` (signs everyone out), `KVAOS_MASTER_KEY` (set the old value as `KVAOS_MASTER_KEY_OLD` first so stored keys still decrypt), Stripe and provider keys.
2. Suspend affected accounts from `/admin/users` (reason is audited).
3. Export the audit log (`/admin/audit`) for the time window before anything else changes.
4. If personal data was exposed, the owner decides on user notification within 72 hours (legal review).

## 5. Close
Write a short post-mortem: timeline, cause, fix, follow-ups. No blame.