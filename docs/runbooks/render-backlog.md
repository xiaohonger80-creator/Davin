# Runbook: render backlog or failing renders

**Alert:** `RenderBacklog` (queue > 30 for 10 min) or `RenderFailures`.

## Check
1. `/admin/jobs`: what is queued, what failed, and the error text.
2. Common errors:
   - `ffmpeg` / `ENOENT` → FFmpeg missing in the image (check `infra/docker/Dockerfile`).
   - Chrome / `Failed to launch` → missing system libraries for headless Chrome, or out of memory. Raise the instance size.
   - `QC failed: loudness` / `drift` → content problem; the user sees the QC report.
3. Generation jobs stuck in `running`: *Reconcile stuck jobs* on `/admin/jobs` asks each provider for the real status and releases held credits for jobs that will never finish.

## Act
- Cancel a queued render: *Cancel* (credits are not charged for renders that never ran).
- Retry a failed render after a fix: *Retry* (re-uses the saved job file).
- Sustained load: increase `instance_count` for production in `infra/terraform/main.tf` (each instance runs its own render queue) or move renders to a dedicated worker pool.