---
title: Documentation
---
# Documentation

## Getting started
1. [Sign up](/signup) — the Free plan includes 300 credits a month.
2. Pick a template or start a blank project.
3. Edit in the studio, then render. Draft renders cost nothing.

## Credits
Every paid action shows an estimate first. Credits are held while a job runs, then only the actual cost is captured; failed jobs are released. See **Settings → Usage** for the ledger.

## Teams and roles
- **Owner** — everything, including billing and deleting the workspace.
- **Admin** — manage members and settings.
- **Editor** — edit, generate and render (spends credits).
- **Reviewer** — view, comment and approve; cannot render or spend.
- **Viewer** — view only.

## API and MCP
Pro and Studio plans can create API keys in **Settings → Account**. The MCP endpoint is `POST /mcp` with `Authorization: Bearer kvaos_…`. It exposes tools to list projects, read and edit compositions, estimate and start renders. Calls are rate-limited per key and stop working if the plan is downgraded.

## Webhooks
Billing events arrive from Stripe at `/api/billing/webhook`. Your own outgoing webhooks are configured per publication target.

## Status and support
Health: `/api/health`. Support: the [contact form](/contact).