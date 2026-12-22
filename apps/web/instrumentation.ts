/** Server start: a 1-minute timer publishes approved posts whose scheduled time has come (TikTok has no API scheduling). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const g = globalThis as { __kvaosPublishTimer?: ReturnType<typeof setInterval> };
  if (g.__kvaosPublishTimer) return;
  g.__kvaosPublishTimer = setInterval(() => {
    void import("@kvaos/agent")
      .then((a) => a.runDuePublications())
      .catch((e) => console.warn("[publish] scheduler:", (e as Error).message));
  }, 60_000);
}
