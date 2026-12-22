"use client";

import { useState } from "react";

export function ContactForm({ l }: { l: "km" | "en" }) {
  const [state, setState] = useState<{ ok?: boolean; error?: string; busy?: boolean }>({});
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setState({ busy: true });
    const body = Object.fromEntries(new FormData(e.currentTarget));
    const r = await fetch("/api/contact", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setState(r.ok ? { ok: true } : { error: j.error ?? "Error" });
  };
  if (state.ok) return <p role="status" className="card p-4 text-success">{l === "km" ? "អរគុណ! យើងបានទទួលសាររបស់អ្នក។" : "Thank you! We received your message."}</p>;
  const field = (name: string, label: string, type = "text") => (
    <label className="block space-y-1">
      <span className="text-sm text-muted">{label}</span>
      <input className="input" name={name} type={type} required />
    </label>
  );
  return (
    <form onSubmit={submit} className="card space-y-4 p-5">
      {field("name", l === "km" ? "ឈ្មោះ" : "Name")}
      {field("email", l === "km" ? "អ៊ីមែល" : "Email", "email")}
      <label className="block space-y-1">
        <span className="text-sm text-muted">{l === "km" ? "ប្រធានបទ" : "Topic"}</span>
        <select name="topic" className="input">
          <option value="support">{l === "km" ? "ជំនួយ" : "Support"}</option>
          <option value="sales">{l === "km" ? "ការលក់" : "Sales"}</option>
          <option value="press">{l === "km" ? "សារព័ត៌មាន" : "Press"}</option>
          <option value="legal">{l === "km" ? "ច្បាប់ / សិទ្ធិ" : "Legal / rights"}</option>
          <option value="other">{l === "km" ? "ផ្សេងៗ" : "Other"}</option>
        </select>
      </label>
      <label className="block space-y-1">
        <span className="text-sm text-muted">{l === "km" ? "សារ" : "Message"}</span>
        <textarea className="input min-h-32" name="message" required minLength={5} maxLength={4000} />
      </label>
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      {state.error ? <p role="alert" className="text-sm text-danger">{state.error}</p> : null}
      <button className="btn btn-primary w-full" disabled={state.busy}>{l === "km" ? "ផ្ញើ" : "Send"}</button>
    </form>
  );
}
