import { parse } from "node-html-parser";

/** Extracted text with locations ("page 3" for PDF, "section 2" for HTML). Only text, nothing is executed. */
export type Extracted = { fileType: "pdf" | "html" | "text"; title: string; parts: Array<{ location: string; text: string }> };

const clean = (s: string) =>
  s
    .normalize("NFC")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export const extractPdf = async (bytes: Buffer): Promise<Extracted> => {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(text) ? text : [text];
  const meta = await pdf.getMetadata().catch(() => null);
  const title = String((meta?.info as Record<string, unknown> | undefined)?.Title ?? "").trim();
  return { fileType: "pdf", title, parts: pages.map((t, i) => ({ location: `page ${i + 1}`, text: clean(t) })).filter((p) => p.text) };
};

export const extractHtml = (html: string): Extracted => {
  const root = parse(html, { blockTextElements: { script: false, style: false, noscript: false, pre: true } });
  const title = clean(root.querySelector("title")?.text ?? root.querySelector("h1")?.text ?? "");
  root.querySelectorAll("script,style,noscript,nav,footer,header,aside,form,svg,iframe").forEach((n) => n.remove());
  const main = root.querySelector("main") ?? root.querySelector("article") ?? root.querySelector("body") ?? root;
  const parts: Extracted["parts"] = [];
  let buf: string[] = [];
  let heading = "";
  const flush = () => {
    const text = clean(buf.join("\n"));
    if (text) parts.push({ location: `section ${parts.length + 1}${heading ? ` (${heading.slice(0, 60)})` : ""}`, text });
    buf = [];
  };
  for (const el of main.querySelectorAll("h1,h2,h3,h4,p,li,td,th,blockquote,pre,figcaption,dd,dt")) {
    if (/^h[1-4]$/i.test(el.tagName)) {
      flush();
      heading = clean(el.text);
      buf.push(heading);
    } else {
      const t = clean(el.text);
      if (t) buf.push(t);
    }
  }
  flush();
  if (!parts.length) {
    const t = clean(main.text);
    if (t) parts.push({ location: "section 1", text: t });
  }
  return { fileType: "html", title, parts };
};

export const extractAny = async (bytes: Buffer, contentType: string): Promise<Extracted> => {
  if (contentType === "application/pdf") return extractPdf(bytes);
  const text = bytes.toString("utf8");
  if (contentType === "text/plain") return { fileType: "text", title: "", parts: [{ location: "section 1", text: clean(text) }] };
  return extractHtml(text);
};

/** Normalization used for quote matching: same characters, forgiving only whitespace, quote marks and ZWSP. */
export const normalizeForMatch = (s: string) =>
  s
    .normalize("NFC")
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, "")
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
