# Security checklist (OWASP ASVS 4.0 Level 2 — self-assessment)

Status: ✅ done and tested · 🟡 done, not independently verified · ⚠️ needs the operator / a third party

## V1 Architecture
- 🟡 Threat model in this file; data flows: browser → Next.js → Postgres / object storage / AI providers / Stripe.
- ✅ Secrets only from environment variables; `.env` is git-ignored; never logged (keys shown as last 4 only).

## V2 Authentication
- ✅ Passwords hashed with scrypt; same error for unknown email and wrong password.
- ✅ New passwords: at least 10 characters, not on the common-password list (incl. Khmer-market favourites), no repeats or simple sequences, not containing the email name (`passwordProblem`, unit-tested).
- ✅ Account lockout: 10 wrong passwords in 15 min lock the account for 15 min across all IPs (stored in Postgres, so it works with many instances); the right password is refused while locked; audited; the owner gets an email. Email-link sign-in still works for the real owner.
- ✅ Rate limit on sign-in, sign-up, magic link and 2FA (10/min per IP).
- ✅ Admin console requires TOTP 2FA (RFC 6238, ±1 step, replay protection), re-checked every 12 hours.
- ⚠️ Breached-password check (HIBP k-anonymity) not added (it would send a hash prefix to an outside service; decide before enabling).

## V3 Sessions
- ✅ Random 256-bit token, stored as SHA-256; `HttpOnly`, `SameSite=Lax`, `Secure` in production.
- ✅ Logout, suspension and account deletion delete sessions.

## V4 Access control
- ✅ Roles owner/admin/editor/reviewer/viewer checked on every API route (`guardProject`, `guardWorkspace`, `guardAdmin`).
- ✅ Postgres row-level security as defence in depth (`kvaos_app` role, `withTenant`).
- ✅ Plan limits enforced server-side (render tier/fps, projects, autonomy, API access on every MCP call).

## V5 Validation and encoding
- ✅ zod validation on every JSON body; React escaping; Markdown renderer escapes all HTML.
- ✅ JSON-LD escaped against `</script>` injection.

## V7 Errors and logging
- ✅ Append-only audit log (database trigger) for admin, billing, role, moderation, model-registry, flag and account-lock actions.
- ✅ Trace span per Davin tool step (`davin.step`) next to the render spans.
- 🟡 Sentry error reporting when `SENTRY_DSN` is set (⚠️ DSN not configured yet).

## V8 Data protection
- ✅ Provider keys and TOTP secrets encrypted with AES-256-GCM envelope encryption (`KVAOS_MASTER_KEY`, rotation via `_OLD`).
- ✅ Data export and deletion with 30-day purge.
- ✅ Signed, expiring download links; S3 presigned URLs.

## V9 Communications
- ⚠️ TLS terminates at the host (DigitalOcean/Cloudflare); HSTS header sent when `KVAOS_APP_URL` is https.

## V10 Malicious code
- ✅ `npm audit` in CI, Dependabot weekly.

## V11 Business logic
- ✅ Credits: hold → capture/release, never captured above the estimate; Stripe events idempotent by event id.
- ✅ Moderation before spend; takedowns disable shares and files.
- ✅ Kill switches (`/admin/flags`) for sign-ups, generation, Davin and public shares; audited.
- ✅ Fair, bounded render queue: per-workspace pending cap (429) and global cap (503) with `Retry-After`; Davin runs capped per instance.

## V12 Files
- ✅ Uploads: allow-list of extensions, magic bytes must match the extension, then re-encoded (images) or re-muxed without metadata (audio/video), so EXIF/GPS and appended payloads are dropped; anything that does not decode is rejected. Stored outside the web root; served through checked routes.
- ✅ Download names are sent as RFC 5987 `filename*` (Khmer titles used to crash downloads with a 500).

## V13 API
- ✅ CSRF: Origin / `Sec-Fetch-Site` check on state-changing `/api` requests (`proxy.ts`), SameSite cookies.
- ✅ Stripe webhook signature verification on the raw body (5-minute tolerance).
- ✅ Per-key rate limits on `/mcp`.

## V14 Configuration
- ✅ CSP, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`, COOP; `X-Powered-By` off.
- ⚠️ CSP allows `'unsafe-inline'` scripts (Next.js bootstrap without nonces) and the jsDelivr CDN for the code editor.

## Open items before launch
1. ⚠️ External penetration test.
2. ⚠️ Lawyer review of the legal pages.
3. ⚠️ Configure Sentry, PostHog (optional), Resend/Postmark, Upstash (shared rate limits across instances).