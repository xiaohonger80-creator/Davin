import { newId, tables, type DB } from "@kvaos/db";

/**
 * Outgoing email. Resend (RESEND_API_KEY) or Postmark (POSTMARK_SERVER_TOKEN) in staging/production, with
 * EMAIL_FROM as the sender. Without a provider (local), mail goes to the dev outbox (dev_emails, /dev/mailbox).
 * In production without a provider the send fails loudly instead of silently dropping mail.
 */
export type Email = { to: string; subject: string; text: string; html?: string; tag?: string };
export type EmailResult = { via: "resend" | "postmark" | "outbox"; id?: string };

export const emailProvider = (): EmailResult["via"] =>
  process.env.RESEND_API_KEY ? "resend" : process.env.POSTMARK_SERVER_TOKEN ? "postmark" : "outbox";

const from = () => process.env.EMAIL_FROM ?? "Davin <no-reply@localhost>";

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Plain text → simple HTML (links clickable, Khmer font stack). */
export const textToHtml = (text: string) =>
  `<div style="font-family:'Kantumruy Pro',Inter,Arial,sans-serif;font-size:15px;line-height:1.7;color:#111">${escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
    .replace(/\n/g, "<br>")}</div>`;

export const sendEmail = async (db: DB, mail: Email, fetchImpl: typeof fetch = fetch): Promise<EmailResult> => {
  const via = emailProvider();
  if (via === "resend") {
    const r = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: from(), to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html ?? textToHtml(mail.text), tags: mail.tag ? [{ name: "kind", value: mail.tag }] : undefined }),
    });
    if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return { via, id: ((await r.json()) as { id?: string }).id };
  }
  if (via === "postmark") {
    const r = await fetchImpl("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: { "X-Postmark-Server-Token": process.env.POSTMARK_SERVER_TOKEN!, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ From: from(), To: mail.to, Subject: mail.subject, TextBody: mail.text, HtmlBody: mail.html ?? textToHtml(mail.text), Tag: mail.tag, MessageStream: "outbound" }),
    });
    if (!r.ok) throw new Error(`Postmark ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return { via, id: ((await r.json()) as { MessageID?: string }).MessageID };
  }
  if (process.env.NODE_ENV === "production" && process.env.KVAOS_ALLOW_OUTBOX !== "1") throw new Error("No email provider configured (RESEND_API_KEY or POSTMARK_SERVER_TOKEN)");
  const id = newId("mail");
  await db.insert(tables.devEmails).values({ id, to: mail.to, subject: mail.subject, body: mail.text });
  return { via, id };
};
