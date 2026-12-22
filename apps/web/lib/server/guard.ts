import "server-only";
import { can, type Action, type Role } from "@kvaos/shared";
import { getCurrentUser, getProjectForUser, type CurrentUser } from "./auth";
import { tables } from "./db";
import { isWebOnly } from "./surface";

type Project = typeof tables.projects.$inferSelect & { role: Role; via: "workspace" | "project" };

const deny = (status: number, error: string, code?: string) => ({ error: Response.json({ error, code }, { status }) });

const MESSAGES: Partial<Record<Action, string>> = {
  edit: "Your role can't change this project. / តួនាទីរបស់អ្នកមិនអាចកែគម្រោងនេះបានទេ។",
  spend: "Your role can't render, generate or publish (it would use credits). / តួនាទីរបស់អ្នកមិនអាចបង្ហាញ បង្កើត ឬផ្សព្វផ្សាយបានទេ។",
  comment: "Your role can only watch. / តួនាទីរបស់អ្នកអាចមើលបានតែប៉ុណ្ណោះ។",
  approve: "Your role can't approve. / តួនាទីរបស់អ្នកមិនអាចអនុម័តបានទេ។",
};

/**
 * For API routes: the signed-in user and a project they may act on, or an error Response.
 * `action` is checked against the user's role on that project (master prompt §20.6); a suspended workspace
 * can still be viewed but not changed.
 */
export const guardProject = async (
  projectId: string,
  action: Action = "view",
): Promise<{ user: CurrentUser; project: Project; error?: never } | { error: Response; user?: never; project?: never }> => {
  const user = await getCurrentUser();
  if (!user) return deny(401, "Not signed in");
  if (!/^[A-Za-z0-9_-]+$/.test(projectId)) return deny(404, "Not found");
  const project = (await getProjectForUser(projectId, user)) as Project | null;
  if (!project) return deny(404, "Not found");
  if (!can(project.role, action)) return deny(403, MESSAGES[action] ?? "Not allowed", "role");
  if ((action === "edit" || action === "spend") && project.workspaceId === user.workspaceId && user.workspaceSuspended)
    return deny(423, "This workspace is suspended. Contact support. / កន្លែងធ្វើការនេះត្រូវបានផ្អាក។", "suspended");
  return { user, project };
};

/** Workspace-level actions (members, settings, billing) on the user's active workspace. */
export const guardWorkspace = async (action: Action): Promise<{ user: CurrentUser; error?: never } | { error: Response; user?: never }> => {
  const user = await getCurrentUser();
  if (!user) return deny(401, "Not signed in");
  if (!user.workspaceId || !can(user.role, action)) return deny(403, "Your role can't do this. / តួនាទីរបស់អ្នកមិនអាចធ្វើបែបនេះបានទេ។", "role");
  return { user };
};

/** Platform admin API: admin flag + fresh 2FA on this session. */
export const guardAdmin = async (): Promise<{ user: CurrentUser; error?: never } | { error: Response; user?: never }> => {
  if (isWebOnly()) return deny(404, "Not found");
  const user = await getCurrentUser();
  if (!user) return deny(401, "Not signed in");
  if (!user.isAdmin) return deny(403, "Admins only");
  if (!user.totpEnabled || !user.mfaFresh) return deny(403, "Two-factor check required", "mfa");
  return { user };
};

/**
 * The caller's IP for rate limits and the audit log. X-Forwarded-For is a list the client can start itself, so we
 * count from the right: each trusted proxy (load balancer, CDN) appends one entry. KVAOS_TRUSTED_PROXIES is how many
 * hops to trust (default 1; 0 = the app faces the internet directly and the header is ignored).
 * Behind Cloudflare, CF-Connecting-IP is used when KVAOS_TRUST_CF=1.
 */
export const ipFromHeaders = (h: Headers) => {
  if (process.env.KVAOS_TRUST_CF === "1") {
    const cf = h.get("cf-connecting-ip")?.trim();
    if (cf) return cf;
  }
  const hops = Math.max(0, Number(process.env.KVAOS_TRUSTED_PROXIES ?? 1) || 0);
  const list = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!hops || !list.length) return h.get("x-real-ip")?.trim() || "local";
  return list[Math.max(0, list.length - hops)]!;
};
export const clientIp = (req: Request) => ipFromHeaders(req.headers);

/** A switched-off feature (admin kill switch): a 503 the UI shows as-is, or null when the feature is on. */
export const featureOff = async (key: import("@kvaos/agent").FlagKey): Promise<Response | null> => {
  const { isFlagOn, FeatureOffError } = await import("@kvaos/agent");
  return (await isFlagOn(key)) ? null : Response.json({ error: new FeatureOffError(key).message, feature: key }, { status: 503 });
};