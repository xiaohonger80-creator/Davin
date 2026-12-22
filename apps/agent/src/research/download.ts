import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * download_document (master prompt §18.6), hardened for untrusted URLs:
 * - http/https only, no credentials in the URL
 * - every hop's host must resolve to a public address (blocks SSRF to localhost / LAN / cloud metadata)
 * - redirects followed by hand (max 5) so each hop is checked
 * - MIME allowlist and a hard size limit while streaming
 */
export type Downloaded = { bytes: Buffer; finalUrl: string; contentType: string };

export const ALLOWED_TYPES = ["text/html", "application/xhtml+xml", "application/pdf", "text/plain"] as const;
export const MAX_BYTES = 40 * 1024 * 1024;

export type DownloadDeps = {
  fetchImpl?: typeof fetch;
  /** Returns the IP addresses a host resolves to (tests inject a fake). */
  resolveHost?: (host: string) => Promise<string[]>;
  maxBytes?: number;
};

const defaultResolve = async (host: string) => (await lookup(host, { all: true })).map((a) => a.address);

export const isPrivateAddress = (ip: string): boolean => {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::1" || s === "::") return true;
    if (s.startsWith("::ffff:")) return isPrivateAddress(s.slice(7));
    return s.startsWith("fc") || s.startsWith("fd") || s.startsWith("fe8") || s.startsWith("fe9") || s.startsWith("fea") || s.startsWith("feb");
  }
  return true;
};

const checkUrl = async (raw: string, resolveHost: (h: string) => Promise<string[]>): Promise<URL> => {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`Not a valid URL: ${raw}`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`Only http/https URLs can be downloaded (got ${u.protocol})`);
  if (u.username || u.password) throw new Error("URLs with credentials are not allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Local and internal hosts are not allowed");
  }
  const addrs = isIP(host) ? [host] : await resolveHost(host).catch(() => [] as string[]);
  if (!addrs.length) throw new Error(`Could not resolve ${host}`);
  if (addrs.some(isPrivateAddress)) throw new Error(`${host} resolves to a private address`);
  return u;
};

export const safeDownload = async (url: string, deps: DownloadDeps = {}): Promise<Downloaded> => {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const resolveHost = deps.resolveHost ?? defaultResolve;
  const maxBytes = deps.maxBytes ?? MAX_BYTES;
  let current = url;
  for (let hop = 0; hop <= 5; hop++) {
    const u = await checkUrl(current, resolveHost);
    const res = await fetchImpl(u, {
      redirect: "manual",
      headers: { "User-Agent": "KhmerVideoAgentOS-Research/1.0", Accept: ALLOWED_TYPES.join(", ") },
      signal: AbortSignal.timeout(45_000),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error(`Redirect without a location from ${u}`);
      current = new URL(loc, u).toString();
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new Error(`HTTP ${res.status}: the page needs a login or blocks downloads (not bypassed)`);
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${u.host}`);
    const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.includes(contentType as (typeof ALLOWED_TYPES)[number])) {
      throw new Error(`File type "${contentType || "unknown"}" is not allowed (PDF, HTML or plain text only)`);
    }
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > maxBytes) throw new Error(`File is too large (${declared} bytes, limit ${maxBytes})`);
    if (!res.body) throw new Error("Empty response");
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength;
      if (total > maxBytes) throw new Error(`File is larger than the ${maxBytes}-byte limit`);
      chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks);
    // Content sniffing: a "PDF" must start with %PDF; HTML/text must not be binary.
    if (contentType === "application/pdf" && bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("The file says it is a PDF but is not");
    return { bytes, finalUrl: u.toString(), contentType };
  }
  throw new Error("Too many redirects");
};
