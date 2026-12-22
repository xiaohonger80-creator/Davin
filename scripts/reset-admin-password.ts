import { randomBytes, scrypt as scryptCb } from "node:crypto";
import { Socket } from "node:net";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { passwordProblem } from "@kvaos/agent";
import { closeDb, eq, getDb, tables } from "@kvaos/db";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
};

const portOpen = (port: number) =>
  new Promise<boolean>((done) => {
    const s = new Socket();
    const finish = (ok: boolean) => {
      s.destroy();
      done(ok);
    };
    s.setTimeout(400);
    s.once("connect", () => finish(true));
    s.once("timeout", () => finish(false));
    s.once("error", () => finish(false));
    s.connect(port, "127.0.0.1");
  });

const askLine = (prompt: string) =>
  new Promise<string>((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(prompt, (ans) => {
      rl.close();
      done(ans.trim());
    });
  });

const askHidden = (prompt: string) =>
  new Promise<string>((done, reject) => {
    if (!process.stdin.isTTY) {
      void askLine(prompt).then(done);
      return;
    }
    process.stdout.write(prompt);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          reject(new Error("Cancelled"));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          process.stdout.write("\n");
          done(value);
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        if (ch >= " ") {
          value += ch;
          process.stdout.write("*");
        }
      }
    };
    stdin.on("data", onData);
  });

const args = process.argv.slice(2);
const reset2fa = args.includes("--reset-2fa");
const emailArg = args.find((a) => !a.startsWith("--"));

const main = async () => {
  const email = (emailArg ?? (await askLine("Admin email: "))).trim().toLowerCase();
  if (!email || !email.includes("@")) throw new Error("Enter a valid email address.");

  const pw1 = await askHidden("New password (min 10 chars): ");
  const weak = passwordProblem(pw1, email);
  if (weak) throw new Error(weak);
  const pw2 = await askHidden("Confirm new password: ");
  if (pw1 !== pw2) throw new Error("Passwords do not match.");

  process.env.KVAOS_STORAGE_DIR = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
  const dbPort = Number(process.env.KVAOS_DB_PORT ?? 5433);
  if (!process.env.DATABASE_URL && (await portOpen(dbPort))) {
    process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:${dbPort}/postgres`;
    process.env.DATABASE_POOL_MAX = "1";
    process.env.KVAOS_SKIP_MIGRATIONS = "1";
  }

  const db = await getDb();
  const [user] = await db.select().from(tables.users).where(eq(tables.users.email, email)).limit(1);
  if (!user) throw new Error(`Account not found: ${email}`);

  const now = new Date();
  await db
    .update(tables.users)
    .set({
      passwordHash: await hashPassword(pw1),
      passwordChangedAt: now,
      emailVerifiedAt: user.emailVerifiedAt ?? now,
      isAdmin: true,
      failedLogins: 0,
      firstFailedAt: null,
      lockedUntil: null,
      ...(reset2fa ? { totpSecret: null, totpEnabledAt: null, totpLastStep: null } : {}),
    })
    .where(eq(tables.users.id, user.id));
  await db.delete(tables.sessions).where(eq(tables.sessions.userId, user.id));

  console.log(`[OK] Updated ${email}: password changed, verified=true, isAdmin=true, unlocked, old sessions cleared${reset2fa ? ", 2FA reset" : ""}.`);
  console.log("Now sign in at http://localhost:3001/login (use Run_Admin.bat).");
};

try {
  await main();
} catch (e) {
  console.error(`[ERROR] ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
