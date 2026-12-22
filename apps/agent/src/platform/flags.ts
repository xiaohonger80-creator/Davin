import { eq, getDb, tables } from "@kvaos/db";

/**
 * Feature flags: a kill switch per risky feature, changed by a platform admin without a deploy.
 * Only the keys below exist; a row in `feature_flags` overrides the default. Reads are cached for 15 s per process,
 * and `setFlag` clears this process's cache at once (other instances follow within 15 s).
 */
export const FLAGS = {
  signups: { def: true, label: "New sign-ups", help: "Off: the sign-up form is closed (existing users can still sign in)." },
  generation: { def: true, label: "AI generation", help: "Off: no new image/video/voice generation jobs (credits are not held)." },
  public_shares: { def: true, label: "Public share links", help: "Off: no new watch or review links (existing links keep working)." },
  davin: { def: true, label: "Davin agent", help: "Off: Davin does not start new runs." },
  learning: { def: true, label: "Davin learning", help: "Off: finished videos are not recorded as lessons and Davin does not recall lessons." },
  maintenance_banner: { def: false, label: "Maintenance banner", help: "On: a banner in the app tells users about planned maintenance." },
} as const;
export type FlagKey = keyof typeof FLAGS;
export const isFlagKey = (k: string): k is FlagKey => Object.prototype.hasOwnProperty.call(FLAGS, k);

// One cache per process, kept on globalThis: Next.js bundles pages and API routes separately, and a module-level
// variable would give each bundle its own copy (an admin change would then show late on other pages).
type FlagCache = { at: number; rows: Record<string, boolean> } | null;
const g = globalThis as unknown as { __kvaosFlagCache?: FlagCache };
const TTL_MS = 15_000;
const clearCache = () => { g.__kvaosFlagCache = null; };

const rows = async (fresh = false): Promise<Record<string, boolean>> => {
  const c = g.__kvaosFlagCache;
  if (!fresh && c && Date.now() - c.at < TTL_MS) return c.rows;
  const list = await (await getDb()).select().from(tables.featureFlags);
  const map = Object.fromEntries(list.map((r) => [r.key, r.enabled]));
  g.__kvaosFlagCache = { at: Date.now(), rows: map };
  return map;
};

export const isFlagOn = async (key: FlagKey): Promise<boolean> => {
  try {
    return (await rows())[key] ?? FLAGS[key].def;
  } catch {
    return FLAGS[key].def; // a flag read must never take the app down
  }
};

/** For the admin console: always reads the database. */
export const listFlags = async () => {
  const r = await rows(true);
  return (Object.keys(FLAGS) as FlagKey[]).map((key) => ({ key, ...FLAGS[key], enabled: r[key] ?? FLAGS[key].def, overridden: key in r }));
};

export const setFlag = async (key: FlagKey, enabled: boolean) => {
  const db = await getDb();
  await db.insert(tables.featureFlags).values({ key, enabled }).onConflictDoUpdate({ target: tables.featureFlags.key, set: { enabled } });
  clearCache();
};

export const resetFlag = async (key: FlagKey) => {
  await (await getDb()).delete(tables.featureFlags).where(eq(tables.featureFlags.key, key));
  clearCache();
};

/** Thrown by a feature that is switched off; routes turn it into a 503 with this message. */
export class FeatureOffError extends Error {
  constructor(public key: FlagKey) {
    super(`${FLAGS[key].label} is switched off for now. / មុខងារនេះត្រូវបានបិទជាបណ្ដោះអាសន្ន។`);
  }
}
export const requireFlag = async (key: FlagKey) => {
  if (!(await isFlagOn(key))) throw new FeatureOffError(key);
};
