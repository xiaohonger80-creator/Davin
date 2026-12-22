# Runbook: moderation and takedowns

## Queue
`/admin/moderation` lists:
- **prompt** — sensitive prompts that were allowed but flagged (blocked prompts never ran),
- **output** — finished generations from sensitive prompts,
- **report** — public reports from watch/review pages (`/api/report`),
- **consent** — person-based entities without valid consent.

Aim to review within 24 hours; reports about minors, non-consensual intimate images or threats within 1 hour.

## Decide
- **Clear** — nothing wrong; the item is closed.
- **Take down** — every share link of the project is disabled, the render/asset is hidden (downloads answer 451), and the action is written to the audit log with your reason.
- Repeat or severe abuse: suspend the workspace or the user on `/admin/workspaces` / `/admin/users`.

## Illegal content
For child sexual abuse material: do not download or forward it. Take it down, suspend the account, preserve the audit record, and report to the authorities as required by law (owner + legal decide the channel).

## Copyright notices
Take down while reviewing, notify the uploader (contact form reply), restore on a valid counter-notice.