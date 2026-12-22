import { randomBytes } from "node:crypto";

/**
 * Observability without vendor SDKs (each turns on only when its setting exists):
 * - Errors → Sentry (SENTRY_DSN) through the envelope endpoint.
 * - Traces → OpenTelemetry collector (OTEL_EXPORTER_OTLP_ENDPOINT, OTLP/HTTP JSON): one span per agent step,
 *   render and generation job. Grafana Tempo/Cloud reads them.
 * - Product analytics → PostHog (POSTHOG_KEY, POSTHOG_HOST), only for users who accepted analytics cookies.
 * - Metrics → in-process counters exposed at /api/metrics (Prometheus text) for Grafana.
 */

/* ---------------- errors ---------------- */

const parseDsn = (dsn: string) => {
  const u = new URL(dsn);
  const projectId = u.pathname.replace(/^\//, "");
  return { key: u.username, url: `${u.protocol}//${u.host}/api/${projectId}/envelope/` };
};

export const captureException = async (err: unknown, context: Record<string, unknown> = {}, fetchImpl: typeof fetch = fetch) => {
  metrics.inc("errors_total", { where: String(context.where ?? "server") });
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) {
    console.error("[error]", context.where ?? "", err);
    return null;
  }
  const e = err instanceof Error ? err : new Error(String(err));
  const eventId = randomBytes(16).toString("hex");
  const { key, url } = parseDsn(dsn);
  const event = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: "node",
    level: "error",
    environment: process.env.KVAOS_ENV ?? process.env.NODE_ENV ?? "development",
    release: process.env.KVAOS_RELEASE,
    exception: { values: [{ type: e.name, value: e.message, stacktrace: { frames: (e.stack ?? "").split("\n").slice(1, 30).reverse().map((l) => ({ function: l.trim() })) } }] },
    // Never send user content or keys: only ids and the place it happened.
    tags: Object.fromEntries(Object.entries(context).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v)).map(([k, v]) => [k, String(v).slice(0, 200)])),
  };
  const body = `${JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString(), dsn })}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}`;
  try {
    await fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/x-sentry-envelope", "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${key}, sentry_client=kvaos/1.0` }, body });
  } catch {
    // never let error reporting break the request
  }
  return eventId;
};

/* ---------------- traces ---------------- */

type Span = { traceId: string; spanId: string; parentSpanId?: string; name: string; start: bigint; end?: bigint; attrs: Record<string, string | number | boolean>; error?: string };
const pending: Span[] = [];
let flushTimer: NodeJS.Timeout | null = null;
const nowNs = () => BigInt(Date.now()) * 1_000_000n;

export const tracingEnabled = () => !!process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

/** Run fn inside a span. Spans nest when the parent is passed in ctx. */
export const withSpan = async <T>(name: string, attrs: Record<string, string | number | boolean>, fn: (ctx: { traceId: string; spanId: string }) => Promise<T>, parent?: { traceId: string; spanId: string }): Promise<T> => {
  const span: Span = { traceId: parent?.traceId ?? randomBytes(16).toString("hex"), spanId: randomBytes(8).toString("hex"), parentSpanId: parent?.spanId, name, start: nowNs(), attrs };
  const t0 = Date.now();
  try {
    return await fn({ traceId: span.traceId, spanId: span.spanId });
  } catch (e) {
    span.error = (e as Error).message?.slice(0, 300);
    throw e;
  } finally {
    span.end = nowNs();
    metrics.observe("span_seconds", (Date.now() - t0) / 1000, { name });
    if (tracingEnabled()) {
      pending.push(span);
      flushTimer ??= setTimeout(() => void flushSpans(), 2000);
    }
  }
};

const attr = (k: string, v: string | number | boolean) => ({ key: k, value: typeof v === "number" ? (Number.isInteger(v) ? { intValue: v } : { doubleValue: v }) : typeof v === "boolean" ? { boolValue: v } : { stringValue: v } });

export const flushSpans = async (fetchImpl: typeof fetch = fetch) => {
  flushTimer = null;
  const batch = pending.splice(0, pending.length);
  if (!batch.length || !tracingEnabled()) return 0;
  const body = {
    resourceSpans: [
      {
        resource: { attributes: [attr("service.name", process.env.OTEL_SERVICE_NAME ?? "kvaos"), attr("deployment.environment", process.env.KVAOS_ENV ?? "development")] },
        scopeSpans: [
          {
            scope: { name: "kvaos" },
            spans: batch.map((s) => ({
              traceId: s.traceId,
              spanId: s.spanId,
              parentSpanId: s.parentSpanId,
              name: s.name,
              kind: 1,
              startTimeUnixNano: s.start.toString(),
              endTimeUnixNano: (s.end ?? s.start).toString(),
              attributes: Object.entries(s.attrs).map(([k, v]) => attr(k, v)),
              status: s.error ? { code: 2, message: s.error } : { code: 1 },
            })),
          },
        ],
      },
    ],
  };
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  for (const pair of (process.env.OTEL_EXPORTER_OTLP_HEADERS ?? "").split(",").filter(Boolean)) {
    const [k, ...v] = pair.split("=");
    if (k) headers[k.trim()] = v.join("=").trim();
  }
  try {
    await fetchImpl(`${process.env.OTEL_EXPORTER_OTLP_ENDPOINT!.replace(/\/$/, "")}/v1/traces`, { method: "POST", headers, body: JSON.stringify(body) });
  } catch {
    // dropped; tracing is best effort
  }
  return batch.length;
};

/* ---------------- product analytics ---------------- */

export const ANALYTICS_EVENTS = ["signup", "onboarding_done", "template_used", "prompt_sent", "plan_approved", "render_started", "render_done", "download", "publish", "upgrade"] as const;
export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];

/** Server-side capture. Callers pass consent; without it nothing is sent. distinctId is an internal id, never an email. */
export const track = async (event: AnalyticsEvent, distinctId: string, props: Record<string, string | number | boolean> = {}, consent = false, fetchImpl: typeof fetch = fetch) => {
  metrics.inc("funnel_events_total", { event });
  if (!consent || !process.env.POSTHOG_KEY) return false;
  try {
    await fetchImpl(`${(process.env.POSTHOG_HOST ?? "https://us.i.posthog.com").replace(/\/$/, "")}/i/v0/e/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: process.env.POSTHOG_KEY, event, distinct_id: distinctId, properties: { ...props, $process_person_profile: false }, timestamp: new Date().toISOString() }),
    });
    return true;
  } catch {
    return false;
  }
};

/* ---------------- metrics ---------------- */

type Labels = Record<string, string>;
const key = (name: string, labels: Labels) => `${name}{${Object.entries(labels).sort().map(([k, v]) => `${k}="${v.replace(/["\\\n]/g, "_")}"`).join(",")}}`;
const g = globalThis as unknown as { __kvaosMetrics?: { counters: Map<string, number>; sums: Map<string, { sum: number; count: number }> } };
const store = (g.__kvaosMetrics ??= { counters: new Map(), sums: new Map() });

export const metrics = {
  inc: (name: string, labels: Labels = {}, by = 1) => store.counters.set(key(name, labels), (store.counters.get(key(name, labels)) ?? 0) + by),
  observe: (name: string, value: number, labels: Labels = {}) => {
    const k = key(name, labels);
    const s = store.sums.get(k) ?? { sum: 0, count: 0 };
    s.sum += value;
    s.count += 1;
    store.sums.set(k, s);
  },
  /** Prometheus text format; `gauges` are computed at scrape time (queue depth, spend, revenue…). */
  render: (gauges: Array<{ name: string; help: string; value: number; labels?: Labels }> = []) => {
    const lines: string[] = [];
    for (const gg of gauges) {
      lines.push(`# HELP kvaos_${gg.name} ${gg.help}`, `# TYPE kvaos_${gg.name} gauge`, `kvaos_${key(gg.name, gg.labels ?? {})} ${gg.value}`);
    }
    for (const [k, v] of store.counters) lines.push(`kvaos_${k} ${v}`);
    for (const [k, v] of store.sums) {
      const [name, rest] = [k.slice(0, k.indexOf("{")), k.slice(k.indexOf("{"))];
      lines.push(`kvaos_${name}_sum${rest} ${v.sum}`, `kvaos_${name}_count${rest} ${v.count}`);
    }
    return `${lines.join("\n")}\n`;
  },
};
