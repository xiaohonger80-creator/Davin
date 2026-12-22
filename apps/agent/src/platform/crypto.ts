import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Envelope encryption for secrets stored in the database (bring-your-own provider keys, TOTP secrets).
 * Each value gets its own random data key (AES-256-GCM); the data key is wrapped with the master key
 * (KVAOS_MASTER_KEY, 32 bytes base64, kept in the cloud secret manager). KVAOS_MASTER_KEY_OLD lets old values
 * still decrypt during a key rotation. In development without a master key a fixed dev key is used and a
 * warning is printed; production refuses to start encryption without one.
 */
const b64u = (b: Buffer) => b.toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url");

const parseKey = (v: string | undefined) => {
  if (!v) return null;
  const k = Buffer.from(v, "base64");
  if (k.length !== 32) throw new Error("KVAOS_MASTER_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)");
  return k;
};

let warned = false;
const masterKeys = (): Buffer[] => {
  const current = parseKey(process.env.KVAOS_MASTER_KEY);
  const old = parseKey(process.env.KVAOS_MASTER_KEY_OLD);
  if (current) return old ? [current, old] : [current];
  if (process.env.NODE_ENV === "production" && process.env.KVAOS_ALLOW_DEV_KEY !== "1") throw new Error("KVAOS_MASTER_KEY is not set");
  if (!warned) {
    warned = true;
    console.warn("[crypto] KVAOS_MASTER_KEY is not set: using the development key (never do this in production)");
  }
  return [createHash("sha256").update("kvaos-development-master-key").digest()];
};

const gcm = (key: Buffer, plain: Buffer) => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return [iv, c.getAuthTag(), ct] as const;
};
const ungcm = (key: Buffer, iv: Buffer, tag: Buffer, ct: Buffer) => {
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
};

export const encryptSecret = (plain: string): string => {
  const [master] = masterKeys();
  const dek = randomBytes(32);
  const [wiv, wtag, wdek] = gcm(master!, dek);
  const [iv, tag, ct] = gcm(dek, Buffer.from(plain, "utf8"));
  return ["v1", ...[wiv, wtag, wdek, iv, tag, ct].map(b64u)].join(".");
};

export const decryptSecret = (box: string): string => {
  const parts = box.split(".");
  if (parts[0] !== "v1" || parts.length !== 7) throw new Error("Unknown secret format");
  const [wiv, wtag, wdek, iv, tag, ct] = parts.slice(1).map(unb64u) as [Buffer, Buffer, Buffer, Buffer, Buffer, Buffer];
  for (const k of masterKeys()) {
    try {
      const dek = ungcm(k, wiv, wtag, wdek);
      return ungcm(dek, iv, tag, ct).toString("utf8");
    } catch {
      // try the next (older) master key
    }
  }
  throw new Error("Secret could not be decrypted (wrong master key?)");
};

/** Last 4 characters for display; the rest never leaves the server. */
export const maskSecret = (s: string) => (s.length <= 4 ? "••••" : `••••${s.slice(-4)}`);

export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
