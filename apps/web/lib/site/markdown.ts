import "server-only";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Minimal, safe Markdown for our own content files (blog, docs, legal): headings, paragraphs, lists, quotes,
 * bold/italic, inline code, links and horizontal rules. All text is HTML-escaped first; links must be relative
 * or https. No raw HTML is passed through.
 */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const inline = (s: string) =>
  esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\(((?:https:\/\/|\/|#|mailto:)[^)\s]*)\)/g, (_m, text: string, href: string) => {
      const ext = href.startsWith("https://");
      return `<a href="${href}"${ext ? ' rel="noopener noreferrer" target="_blank"' : ""}>${text}</a>`;
    });

export const slugify = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

export const renderMarkdown = (md: string) => {
  const out: string[] = [];
  const toc: Array<{ id: string; text: string; level: number }> = [];
  let list: "ul" | "ol" | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of md.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      closeList();
    } else if (h) {
      flushPara();
      closeList();
      const level = h[1]!.length;
      const id = slugify(h[2]!);
      if (level >= 2) toc.push({ id, text: h[2]!, level });
      out.push(`<h${level} id="${id}">${inline(h[2]!)}</h${level}>`);
    } else if (/^---+$/.test(line)) {
      flushPara();
      closeList();
      out.push("<hr />");
    } else if (line.startsWith("> ")) {
      flushPara();
      closeList();
      out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
    } else if (ul || ol) {
      flushPara();
      const kind = ul ? "ul" : "ol";
      if (list !== kind) {
        closeList();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline((ul ?? ol)![1]!)}</li>`);
    } else {
      closeList();
      para.push(line.trim());
    }
  }
  flushPara();
  closeList();
  return { html: out.join("\n"), toc };
};

/** `---\nkey: value\n---` front matter. */
export const parseFrontMatter = (src: string) => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src);
  const meta: Record<string, string> = {};
  if (m) for (const l of m[1]!.split(/\r?\n/)) {
    const i = l.indexOf(":");
    if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  return { meta, body: m ? src.slice(m[0].length) : src };
};

const CONTENT = join(process.cwd(), "content");

/** content/<dir>/<slug>.<locale>.md, falling back to the other language. */
export const readContent = (dir: string, slug: string, locale: "km" | "en") => {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  for (const l of [locale, locale === "km" ? "en" : "km"]) {
    const f = join(CONTENT, dir, `${slug}.${l}.md`);
    if (existsSync(f)) {
      const { meta, body } = parseFrontMatter(readFileSync(f, "utf8"));
      return { meta, locale: l as "km" | "en", fallback: l !== locale, ...renderMarkdown(body) };
    }
  }
  return null;
};

export const listContent = (dir: string, locale: "km" | "en") => {
  const d = join(CONTENT, dir);
  if (!existsSync(d)) return [];
  const slugs = [...new Set(readdirSync(d).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.(km|en)\.md$/, "")))];
  return slugs
    .map((slug) => ({ slug, ...readContent(dir, slug, locale)! }))
    .filter((p) => p.meta)
    .sort((a, b) => (b.meta.date ?? "").localeCompare(a.meta.date ?? ""));
};
