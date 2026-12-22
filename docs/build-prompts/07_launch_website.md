# PHASE 7 / 7 — Public website, billing, teams, admin, security, launch

> **ខ្មែរ**៖ ដំណាក់កាលទី ៧ ធ្វើឲ្យប្រព័ន្ធក្លាយជាគេហទំព័រពេញលេញ ដែលអាចបើកឲ្យមនុស្សប្រើបានពិតប្រាកដ៖ ទំព័រសាធារណៈ, តម្លៃ និងការបង់ប្រាក់, ក្រុមការងារ, ផ្ទាំង Admin, ទំព័រច្បាប់, ការពង្រឹងសុវត្ថិភាព, ការតាមដាន និងការដំឡើងលើ Server ពិត។

---

**Copy everything below into Claude Code.**

You are building Phase 7 of 7 of **Khmer AI Video Agent OS**. Phases 1–6 are complete. Read `docs/PROGRESS.md`, then all of section 20 in `docs/VIDEO_AGENT_OS_MASTER_PROMPT.md`.

## Goal
A production-ready website: anyone can discover the product, sign up, pay, work in teams, and be supported, while the platform is secure, monitored, and deployed.

## In scope
1. **Public website** (section 20.3): landing, pricing, gallery, templates, feature pages, docs, blog (MDX), FAQ, about, contact. Khmer-first with English. SEO (metadata, OG images, sitemap, robots, structured data), Lighthouse ≥ 90 on all public pages.
2. **Onboarding** (section 20.4): the 3-step flow and a guided first video from a free template.
3. **Billing** (section 20.5): Stripe Checkout + Customer Portal + webhooks → ledger grants. Plans and limits are enforced on the server (resolution/fps tier, watermark, projects, autonomy level, API access). Credit top-ups, invoices, and failed-payment handling. Leave an adapter slot for local payments (ABA PayWay / Bakong KHQR) to add after the merchant accounts are approved.
4. **Teams** (section 20.6): roles Owner/Admin/Editor/Reviewer/Viewer, invites by email, per-project sharing, client review approvals, and Postgres row-level security + API checks.
5. **Admin console** (section 20.7): overview metrics, users/workspaces, jobs/renders, model registry and prices, feature flags, moderation queue, and a read-only audit log. Admin access requires 2FA.
6. **Legal pages** (section 20.10): drafts of Terms, Privacy, Acceptable Use, Consent Policy, Copyright/takedown, and AI disclosure. Add a visible note in the admin console that a lawyer must review them before launch. Data export and account deletion flows.
7. **Security hardening** (section 20.9): rate limits, daily spend caps, CSP/security headers, CSRF, upload re-encoding, encrypted user keys, dependency scanning, moderation before and after generation, and an OWASP ASVS L2 checklist in `docs/security-checklist.md`.
8. **Observability** (sections 20.11, 20.13): Sentry, OpenTelemetry traces per agent step, Grafana dashboards (queue depth, render speed, error rate, spend vs revenue), uptime checks, and PostHog funnels with consent.
9. **Infrastructure** (section 20.11): staging and production environments (IaC with Terraform or Pulumi), CI/CD with E2E on staging and a manual approval before production, automatic migrations with rollback, daily backups + a tested restore, autoscaling workers to zero, and cloud spend alerts.
10. **Runbooks** in `docs/runbooks/`: render queue stuck, provider outage, payment webhook failure, database restore, abuse incident.
11. **Load test** (k6): API and render queue at 5× the expected launch traffic.

## Done when
- [ ] A visitor on a phone can read the landing page in Khmer, sign up, finish onboarding, and get a first video in under 10 minutes.
- [ ] Upgrading through Stripe (test mode) grants credits in the ledger, unlocks the plan limits, and shows the invoice. Downgrading enforces the lower limits.
- [ ] A Reviewer can comment and approve but cannot render or spend credits (permission tests).
- [ ] An admin can see a flagged output in the moderation queue and take it down. The action appears in the audit log.
- [ ] Lighthouse ≥ 90 (performance, accessibility, SEO) on landing, pricing, and gallery.
- [ ] Deleting a test database in staging and restoring from backup works, following the runbook.
- [ ] The k6 load test passes the agreed thresholds with no errors in Sentry.
- [ ] All E2E tests (section 20.12) pass on staging, and production deploys through the pipeline.
- [ ] `docs/PROGRESS.md` contains a launch checklist with every item ticked, including the lawyer review of the legal pages.
