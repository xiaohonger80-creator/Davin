import "server-only";

export type AppSurface = "all" | "web" | "admin";

/**
 * Which HTTP surface this server process serves:
 * - "web":   public site + user Studio only (all /admin and /api/admin routes return 404)
 * - "admin": admin console + sign-in only (run on its own port, e.g. 3001)
 * - "all":   default when unset (keeps single-server dev/E2E workflows unchanged)
 */
export const appSurface = (): AppSurface => {
  const v = (process.env.KVAOS_SURFACE ?? "all").trim().toLowerCase();
  if (v === "web" || v === "admin") return v;
  return "all";
};

export const isWebOnly = () => appSurface() === "web";
export const isAdminOnly = () => appSurface() === "admin";
export const defaultHome = () => (isAdminOnly() ? "/admin" : "/app");
export const webAppUrl = () => (process.env.KVAOS_WEB_URL ?? "http://localhost:3000").replace(/\/$/, "");
