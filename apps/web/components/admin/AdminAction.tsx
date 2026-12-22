import { ApiForm } from "@/components/ui/ApiForm";

/** Admin action with a required reason (kept in the audit log). */
export function AdminAction({ body, label, danger, children, confirm, numbers = [] }: { body: Record<string, unknown>; label: string; danger?: boolean; children?: React.ReactNode; confirm?: string; numbers?: string[] }) {
  return (
    <ApiForm endpoint="/api/admin" body={body} label={label} buttonClass={`btn px-2 py-1 text-xs ${danger ? "border-danger text-danger" : ""}`} confirm={confirm} numbers={["amount", ...numbers]}>
      {children}
      <input name="reason" required minLength={3} maxLength={500} placeholder="Reason" aria-label="Reason" className="input w-36 py-1 text-xs" />
    </ApiForm>
  );
}
