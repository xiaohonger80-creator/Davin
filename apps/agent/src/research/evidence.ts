import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { and, eq, getDb, storageDir, tables } from "@kvaos/db";
import type { ClaimQuote, ClaimStatus, EvidenceClaim, SourceTier } from "@kvaos/shared";
import { extractAny, normalizeForMatch, type Extracted } from "./extract";
import { safeDownload, type DownloadDeps } from "./download";

/** Evidence Pack per project (master prompt §18.4): files/, text/, and rows in sources/claims. */
export const evidenceDir = (projectId: string) => join(storageDir(), "projects", projectId, "evidence");

export type SourceInput = { url: string; title?: string; publisher?: string; tier: SourceTier; publishedAt?: string; language?: string };
export type SourceRow = typeof tables.sources.$inferSelect;

const nextId = (existing: string[], prefix: string) => {
  const n = existing.map((id) => Number(id.slice(prefix.length)) || 0).reduce((a, b) => Math.max(a, b), 0) + 1;
  return `${prefix}${String(n).padStart(2, "0")}`;
};

export const listSources = async (projectId: string): Promise<SourceRow[]> =>
  (await getDb()).select().from(tables.sources).where(eq(tables.sources.projectId, projectId)).orderBy(tables.sources.id);

/** download_source: real download → extract text → SHA-256 → store. Returns the stored row. */
export const addSource = async (projectId: string, input: SourceInput, deps: DownloadDeps = {}): Promise<{ source: SourceRow; extracted: Extracted; duplicate: boolean }> => {
  const dl = await safeDownload(input.url, deps);
  const sha256 = createHash("sha256").update(dl.bytes).digest("hex");
  const existing = await listSources(projectId);
  const same = existing.find((s) => s.sha256 === sha256);
  if (same) return { source: same, extracted: await readExtracted(projectId, same.id), duplicate: true };

  const extracted = await extractAny(dl.bytes, dl.contentType);
  if (!extracted.parts.length) {
    throw new Error(
      extracted.fileType === "pdf"
        ? "No text could be extracted (scanned PDFs need OCR, which is not available yet)"
        : "The page has no readable text (it may need JavaScript or show a bot check; not bypassed). Find another source.",
    );
  }
  const id = nextId(existing.map((s) => s.id), "S");
  const dir = evidenceDir(projectId);
  await mkdir(join(dir, "files"), { recursive: true });
  await mkdir(join(dir, "text"), { recursive: true });
  const ext = extracted.fileType === "pdf" ? "pdf" : extracted.fileType === "html" ? "html" : "txt";
  const localPath = `files/${id}.${ext}`;
  const textPath = `text/${id}.json`;
  await writeFile(join(dir, localPath), dl.bytes);
  await writeFile(join(dir, textPath), JSON.stringify(extracted));
  const row = {
    id,
    projectId,
    title: (input.title || extracted.title || new URL(dl.finalUrl).hostname).slice(0, 300),
    publisher: input.publisher ?? new URL(dl.finalUrl).hostname,
    url: input.url,
    finalUrl: dl.finalUrl,
    publishedAt: input.publishedAt ?? null,
    tier: input.tier,
    fileType: extracted.fileType,
    localPath,
    textPath,
    sha256,
    bytes: dl.bytes.length,
    language: input.language ?? "",
  };
  const [source] = await (await getDb()).insert(tables.sources).values(row).returning();
  return { source, extracted, duplicate: false };
};

export const readExtracted = async (projectId: string, sourceId: string): Promise<Extracted> => {
  if (!/^S\d+$/.test(sourceId)) throw new Error(`Unknown source id ${sourceId}`);
  return JSON.parse(await readFile(join(evidenceDir(projectId), "text", `${sourceId}.json`), "utf8")) as Extracted;
};

/** Finds where a quote occurs in a source's extracted text. Exact match after light normalization only. */
export const findQuote = (extracted: Extracted, quote: string): string | null => {
  const q = normalizeForMatch(quote);
  if (q.length < 8) return null; // too short to prove anything
  for (const p of extracted.parts) if (normalizeForMatch(p.text).includes(q)) return p.location;
  // A quote may run across a page break.
  const all = extracted.parts.map((p) => normalizeForMatch(p.text)).join(" ");
  return all.includes(q) ? extracted.parts[0]?.location ?? "document" : null;
};

export type VerifyResult = { claim: EvidenceClaim; rejected: Array<{ sourceId: string; quote: string; reason: string }> };

/**
 * verify_claim (master prompt §18.5): every quote is string-matched against the stored text.
 * Quotes that are not found are rejected. Status: verified = 2+ independent sources or 1 tier-A source.
 */
export const verifyClaim = async (projectId: string, text: string, quotes: Array<{ sourceId: string; quote: string }>, note?: string): Promise<VerifyResult> => {
  const sources = await listSources(projectId);
  const accepted: ClaimQuote[] = [];
  const rejected: VerifyResult["rejected"] = [];
  for (const q of quotes) {
    const src = sources.find((s) => s.id === q.sourceId);
    if (!src) {
      rejected.push({ ...q, reason: "no such downloaded source" });
      continue;
    }
    const location = findQuote(await readExtracted(projectId, src.id), q.quote);
    if (!location) rejected.push({ ...q, reason: "quote not found in the downloaded text" });
    else accepted.push({ sourceId: src.id, quote: q.quote.trim(), location });
  }
  const ids = [...new Set(accepted.map((a) => a.sourceId))];
  const hosts = new Set(ids.map((id) => new URL(sources.find((s) => s.id === id)!.finalUrl).hostname.replace(/^www\./, "")));
  const hasTierA = ids.some((id) => sources.find((s) => s.id === id)?.tier === "A");
  const status: ClaimStatus = !ids.length ? "unverified" : hasTierA || hosts.size >= 2 ? "verified" : "single-source";

  const db = await getDb();
  const existing = await db.select({ id: tables.claims.id }).from(tables.claims).where(eq(tables.claims.projectId, projectId));
  const id = nextId(existing.map((c) => c.id), "C");
  await db.insert(tables.claims).values({ id, projectId, text, status, note: note ?? null });
  if (accepted.length) await db.insert(tables.claimSources).values(accepted.map((a) => ({ projectId, claimId: id, ...a })));
  return { claim: { id, text, sourceIds: ids, quotes: accepted, status, note }, rejected };
};

export const listClaims = async (projectId: string): Promise<EvidenceClaim[]> => {
  const db = await getDb();
  const rows = await db.select().from(tables.claims).where(eq(tables.claims.projectId, projectId)).orderBy(tables.claims.id);
  const links = await db.select().from(tables.claimSources).where(eq(tables.claimSources.projectId, projectId));
  return rows.map((c) => {
    const quotes = links.filter((l) => l.claimId === c.id).map((l) => ({ sourceId: l.sourceId, quote: l.quote, location: l.location }));
    return { id: c.id, text: c.text, status: c.status as ClaimStatus, note: c.note ?? undefined, quotes, sourceIds: [...new Set(quotes.map((q) => q.sourceId))] };
  });
};

export const getClaim = async (projectId: string, claimId: string) =>
  (await listClaims(projectId)).find((c) => c.id === claimId) ?? null;

/** Re-hashes every stored file; returns ids whose bytes no longer match the recorded SHA-256. */
export const checkHashes = async (projectId: string): Promise<string[]> => {
  const bad: string[] = [];
  for (const s of await listSources(projectId)) {
    const bytes = await readFile(join(evidenceDir(projectId), s.localPath)).catch(() => null);
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== s.sha256) bad.push(s.id);
  }
  return bad;
};

/** evidence_export: ZIP with files, sources.json, claims.json and bibliography.md. */
export const exportEvidence = async (projectId: string): Promise<Uint8Array> => {
  const sources = await listSources(projectId);
  const claims = await listClaims(projectId);
  const files: Record<string, Uint8Array> = {};
  for (const s of sources) files[s.localPath] = new Uint8Array(await readFile(join(evidenceDir(projectId), s.localPath)));
  files["sources.json"] = strToU8(JSON.stringify(sources.map(({ projectId: _p, textPath: _t, ...s }) => s), null, 2));
  files["claims.json"] = strToU8(JSON.stringify(claims, null, 2));
  const bib = [
    "# ឯកសារយោង · Bibliography",
    "",
    ...sources.map((s) => `- **${s.id}** (${s.tier}) ${s.title}. ${s.publisher}${s.publishedAt ? `, ${s.publishedAt}` : ""}. ${s.finalUrl} — retrieved ${s.retrievedAt.toISOString().slice(0, 10)}, SHA-256 \`${s.sha256}\``),
    "",
    "## Claims",
    "",
    ...claims.map((c) => `- **${c.id}** [${c.status}] ${c.text}${c.quotes.map((q) => `\n  - ${q.sourceId}, ${q.location}: “${q.quote}”`).join("")}`),
  ].join("\n");
  files["bibliography.md"] = strToU8(bib);
  return zipSync(files);
};

export const deleteEvidenceForTests = async (projectId: string) => {
  const db = await getDb();
  await db.delete(tables.claimSources).where(eq(tables.claimSources.projectId, projectId));
  await db.delete(tables.claims).where(eq(tables.claims.projectId, projectId));
  await db.delete(tables.sources).where(and(eq(tables.sources.projectId, projectId)));
};
