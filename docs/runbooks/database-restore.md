# Runbook: backup and restore

Backups are made with `scripts/db.ts`:

```
npm run db -- backup                      # writes storage/backups/kvaos-<time>.(tar.gz|dump) + .manifest.json
npm run db -- restore <file> --force      # restores into the configured database
npm run db -- drill                       # backup → wipe a scratch copy → restore → verify counts and ledger
```

- With `DATABASE_URL` set, `backup`/`restore` use `pg_dump`/`pg_restore` (install the PostgreSQL client tools on the machine that runs them).
- Without it (local PGlite), the data folder is dumped and loaded.
- Each backup has a manifest with row counts per table, the credit-ledger total and the file's SHA-256. `restore` refuses a file whose hash does not match and prints a verification table afterwards.

## Production schedule
- Managed Postgres point-in-time recovery (7 days on DigitalOcean) is the first line.
- A nightly `npm run db -- backup` job copies the dump to the object-storage bucket (versioned, 35-day lifecycle).
- Media files live in the bucket (versioning on).

## Monthly drill (staging)
1. `npm run db -- drill` against staging (`DATABASE_URL` of staging).
2. Record: date, duration, row counts, ledger sum, result → PROGRESS.md launch checklist.
3. A failed drill is a SEV2.

## Restore after an incident
1. Put the app in maintenance (scale to 0, or block writes at the load balancer).
2. Restore into a **new** database first, check it (`npm run db -- migrate status`, counts), then switch `DATABASE_URL`.
3. Replay Stripe events since the backup time (Stripe → resend; duplicates are ignored).