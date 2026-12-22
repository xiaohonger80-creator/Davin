/**
 * Workspace roles and what each may do (master prompt §20.6). Checked on the server for every request;
 * Postgres row-level security is the second line (packages/db/src/migration7.ts).
 */
export type Role = "owner" | "admin" | "editor" | "reviewer" | "viewer";
export const ROLES: Role[] = ["owner", "admin", "editor", "reviewer", "viewer"];
export const isRole = (v: unknown): v is Role => typeof v === "string" && (ROLES as string[]).includes(v);

export type Action =
  | "view" // open projects, watch renders, read the timeline
  | "comment" // frame comments, resolve comments
  | "approve" // approve / request changes on a video
  | "edit" // change the timeline, assets, layers, storyboard
  | "spend" // render, generate, run Davin, publish: anything that uses credits or posts
  | "members" // invite, change roles, remove members
  | "settings" // workspace settings, API keys, provider keys, notifications for the workspace
  | "billing" // plans, payment methods, invoices
  | "delete_workspace";

const CAN: Record<Role, ReadonlySet<Action>> = {
  owner: new Set<Action>(["view", "comment", "approve", "edit", "spend", "members", "settings", "billing", "delete_workspace"]),
  admin: new Set<Action>(["view", "comment", "approve", "edit", "spend", "members", "settings"]),
  editor: new Set<Action>(["view", "comment", "approve", "edit", "spend"]),
  reviewer: new Set<Action>(["view", "comment", "approve"]),
  viewer: new Set<Action>(["view"]),
};

export const can = (role: string | null | undefined, action: Action): boolean => (isRole(role) ? CAN[role].has(action) : false);

/** Roles a member may hand out: never above their own; only the owner creates admins. */
export const assignableRoles = (role: string | null | undefined): Role[] =>
  role === "owner" ? ["admin", "editor", "reviewer", "viewer"] : role === "admin" ? ["editor", "reviewer", "viewer"] : [];

export const ROLE_LABELS: Record<Role, { km: string; en: string }> = {
  owner: { km: "ម្ចាស់", en: "Owner" },
  admin: { km: "អ្នកគ្រប់គ្រង", en: "Admin" },
  editor: { km: "អ្នកកែសម្រួល", en: "Editor" },
  reviewer: { km: "អ្នកពិនិត្យ", en: "Reviewer" },
  viewer: { km: "អ្នកមើល", en: "Viewer" },
};
