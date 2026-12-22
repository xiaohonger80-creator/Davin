import { eq, getDb, tables } from "@kvaos/db";

/* ------------------------------------------------------------------ passwords */

/** The most common passwords (incl. Khmer-market favourites). A new password may not be one of these. */
const COMMON = new Set(
  (
    "password,password1,password123,passw0rd,12345678,123456789,1234567890,12345678910,123123123,11111111,00000000," +
    "88888888,66666666,99999999,qwerty123,qwertyuiop,qwerty12345,1q2w3e4r,1q2w3e4r5t,iloveyou,iloveyou1,abc12345," +
    "abcd1234,admin123,administrator,welcome1,welcome123,letmein123,sunshine1,princess1,football1,baseball1," +
    "monkey123,dragon123,master123,superman1,trustno1,changeme,changeme123,starwars1,whatever1,computer1," +
    "cambodia,cambodia1,cambodia123,khmer123,khmer1234,phnompenh,phnompenh1,angkorwat,angkor123,kampuchea," +
    "siemreap1,battambang,khmerlove,tiktok123,facebook1,facebook123,google123,samsung123,iphone123,zxcvbnm123"
  ).split(","),
);

const SEQUENCES = ["0123456789", "abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjklzxcvbnm"];

/**
 * Rules for a NEW password (sign-up, reset, change). Existing passwords keep working.
 * Returns a bilingual message, or null when the password is acceptable.
 */
export const passwordProblem = (password: string, email = ""): string | null => {
  if (password.length < 10) return "Use at least 10 characters. / សូមប្រើយ៉ាងតិច ១០ តួ។";
  if (password.length > 200) return "Use at most 200 characters. / យ៉ាងច្រើន ២០០ តួ។";
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || COMMON.has(lower.replace(/[\d!@#$%^&*.]+$/, ""))) return "This password is too common. / ពាក្យសម្ងាត់នេះគេប្រើច្រើនពេក។";
  if (/^(.)\1+$/.test(password)) return "Do not repeat one character. / កុំប្រើតួតែមួយដដែលៗ។";
  if (SEQUENCES.some((s) => s.includes(lower) || [...s].reverse().join("").includes(lower))) return "Do not use a simple sequence. / កុំប្រើលំដាប់ងាយៗ។";
  const name = email.split("@")[0]?.toLowerCase() ?? "";
  if (name.length >= 4 && lower.includes(name)) return "Do not put your email name in the password. / កុំដាក់ឈ្មោះអ៊ីមែលក្នុងពាក្យសម្ងាត់។";
  if (new Set(password).size < 4) return "Use more different characters. / សូមប្រើតួអក្សរផ្សេងៗគ្នាច្រើនជាងនេះ។";
  return null;
};

/* ------------------------------------------------------------------ account lockout */

export const LOCKOUT = { maxFailures: 10, windowMin: 15, lockMin: 15 } as const;
export type LockState = { failedLogins: number; firstFailedAt: Date | null; lockedUntil: Date | null };

export const isLocked = (s: Pick<LockState, "lockedUntil">, now = new Date()) => Boolean(s.lockedUntil && s.lockedUntil > now);

/** Pure: the state after one more failed sign-in. A failure outside the window starts a new count. */
export const afterFailure = (s: LockState, now = new Date()): LockState & { lockedNow: boolean } => {
  const fresh = !s.firstFailedAt || now.getTime() - s.firstFailedAt.getTime() > LOCKOUT.windowMin * 60_000;
  const failedLogins = (fresh ? 0 : s.failedLogins) + 1;
  const firstFailedAt = fresh ? now : s.firstFailedAt;
  const lockedNow = failedLogins >= LOCKOUT.maxFailures;
  return { failedLogins: lockedNow ? 0 : failedLogins, firstFailedAt: lockedNow ? null : firstFailedAt, lockedUntil: lockedNow ? new Date(now.getTime() + LOCKOUT.lockMin * 60_000) : s.lockedUntil, lockedNow };
};

export const recordLoginFailure = async (user: { id: string } & LockState, now = new Date()) => {
  const next = afterFailure(user, now);
  await (await getDb())
    .update(tables.users)
    .set({ failedLogins: next.failedLogins, firstFailedAt: next.firstFailedAt, lockedUntil: next.lockedUntil })
    .where(eq(tables.users.id, user.id));
  return next;
};

export const recordLoginSuccess = async (userId: string) =>
  (await getDb()).update(tables.users).set({ failedLogins: 0, firstFailedAt: null, lockedUntil: null }).where(eq(tables.users.id, userId));
