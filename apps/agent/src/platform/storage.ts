import { createHash, createHmac } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

/**
 * S3-compatible object storage (Cloudflare R2, AWS S3, MinIO) with AWS Signature V4, no SDK.
 * Used for finished renders and delivery packages in staging/production; local development keeps files on disk.
 *
 *   S3_ENDPOINT (e.g. https://<account>.r2.cloudflarestorage.com), S3_REGION (auto for R2), S3_BUCKET,
 *   S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_FORCE_PATH_STYLE=1 (R2, MinIO)
 */
export type S3Config = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; pathStyle: boolean };

export const s3Config = (): S3Config | null => {
  const e = process.env;
  if (!e.S3_ENDPOINT || !e.S3_BUCKET || !e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY) return null;
  return { endpoint: e.S3_ENDPOINT.replace(/\/$/, ""), region: e.S3_REGION ?? "auto", bucket: e.S3_BUCKET, accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY, pathStyle: e.S3_FORCE_PATH_STYLE !== "0" };
};

const sha256hex = (d: string | Buffer) => createHash("sha256").update(d).digest("hex");
const hmac = (k: Buffer | string, d: string) => createHmac("sha256", k).update(d).digest();
// RFC 3986: encode everything except unreserved characters.
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encPath = (key: string) => key.split("/").map(enc).join("/");
const amzDate = (d: Date) => d.toISOString().replace(/[:-]|\.\d{3}/g, "");

const target = (cfg: S3Config, key: string) => {
  const u = new URL(cfg.endpoint);
  return cfg.pathStyle
    ? { host: u.host, path: `/${enc(cfg.bucket)}/${encPath(key)}`, origin: `${u.protocol}//${u.host}` }
    : { host: `${cfg.bucket}.${u.host}`, path: `/${encPath(key)}`, origin: `${u.protocol}//${cfg.bucket}.${u.host}` };
};

const signingKey = (cfg: S3Config, date: string) => hmac(hmac(hmac(hmac(`AWS4${cfg.secretAccessKey}`, date), cfg.region), "s3"), "aws4_request");

/** Presigned URL (query-string auth), e.g. a 15-minute download link for a finished render. */
export const presign = (cfg: S3Config, method: "GET" | "PUT", key: string, expiresSec = 900, now = new Date(), extraQuery: Record<string, string> = {}) => {
  const t = target(cfg, key);
  const stamp = amzDate(now);
  const date = stamp.slice(0, 8);
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const q: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${cfg.accessKeyId}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(expiresSec),
    "X-Amz-SignedHeaders": "host",
    ...extraQuery,
  };
  const qs = Object.keys(q)
    .sort()
    .map((k) => `${enc(k)}=${enc(q[k]!)}`)
    .join("&");
  const canonical = [method, t.path, qs, `host:${t.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256hex(canonical)].join("\n");
  const sig = createHmac("sha256", signingKey(cfg, date)).update(toSign).digest("hex");
  return `${t.origin}${t.path}?${qs}&X-Amz-Signature=${sig}`;
};

/** Header-signed request (uploads from the server). */
export const signedRequest = (cfg: S3Config, method: "PUT" | "HEAD" | "DELETE" | "GET", key: string, body: Buffer | null, headers: Record<string, string> = {}, now = new Date()) => {
  const t = target(cfg, key);
  const stamp = amzDate(now);
  const date = stamp.slice(0, 8);
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const payloadHash = body ? sha256hex(body) : sha256hex("");
  const h: Record<string, string> = { host: t.host, "x-amz-content-sha256": payloadHash, "x-amz-date": stamp, ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
  const names = Object.keys(h).sort();
  const canonical = [method, t.path, "", names.map((n) => `${n}:${h[n]!.trim()}\n`).join(""), names.join(";"), payloadHash].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256hex(canonical)].join("\n");
  const sig = createHmac("sha256", signingKey(cfg, date)).update(toSign).digest("hex");
  const { host: _host, ...send } = h;
  return { url: `${t.origin}${t.path}`, headers: { ...send, Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${sig}` } };
};

export const putFile = async (cfg: S3Config, key: string, file: string, contentType: string, fetchImpl: typeof fetch = fetch) => {
  const size = statSync(file).size;
  if (size > 4.5 * 1024 ** 3) throw new Error("File too large for a single PUT (use multipart)");
  const body = readFileSync(file);
  const req = signedRequest(cfg, "PUT", key, body, { "content-type": contentType });
  const r = await fetchImpl(req.url, { method: "PUT", headers: req.headers, body });
  if (!r.ok) throw new Error(`S3 PUT ${key}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return { key, size };
};

/** Short-lived download link with a friendly file name. */
export const downloadUrl = (cfg: S3Config, key: string, fileName: string, expiresSec = 900) =>
  presign(cfg, "GET", key, expiresSec, new Date(), { "response-content-disposition": `attachment; filename*=UTF-8''${enc(fileName)}` });
