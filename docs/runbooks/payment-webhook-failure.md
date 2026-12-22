# Runbook: Stripe payments or webhooks failing

**Symptoms:** users paid but credits or plan did not change; Stripe dashboard shows webhook failures for `/api/billing/webhook`; `invoice.payment_failed` notifications.

## Checks
1. Stripe → Developers → Webhooks → endpoint → recent deliveries. Note the HTTP status:
   - `400 Bad signature` → `STRIPE_WEBHOOK_SECRET` does not match this endpoint's signing secret. Copy it again from Stripe, redeploy.
   - `503 Webhook secret not configured` → the secret is missing in this environment.
   - `500 Processing failed` → see Sentry (`where: billing.webhook`). Stripe retries for 3 days; fixing and redeploying is enough.
2. Every event is stored once in `billing_events` (id = Stripe event id). A retried event that already succeeded returns `duplicate` and changes nothing, so **resending from Stripe is always safe**.

## Fix a single customer by hand
1. In Stripe, find the event and click *Resend*.
2. If that is impossible, use `/admin/workspaces`: *Set plan* and *Grant* the plan's monthly credits, with the Stripe invoice id as the reason. Both are audited.

## Failed card payments
The owner gets a "payment failed" notification and the workspace shows `past_due`. Stripe Smart Retries continue; after the last retry Stripe cancels the subscription → `customer.subscription.deleted` → the workspace drops to Free limits automatically (credits already granted stay).