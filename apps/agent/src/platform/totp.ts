import { createHmac, randomBytes } from "node:crypto";

/** TOTP (RFC 6238, SHA-1, 6 digits, 30 s) for admin two-factor sign-in. Works with any authenticator app. */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const base32Encode = (buf: Buffer) => {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
};

export const base32Decode = (s: string) => {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("Invalid base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
};

export const newTotpSecret = () => base32Encode(randomBytes(20));

export const hotp = (secret: string, counter: number, digits = 6) => {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const off = h[h.length - 1]! & 15;
  const code = ((h.readUInt32BE(off) & 0x7fffffff) % 10 ** digits).toString();
  return code.padStart(digits, "0");
};

export const totpStep = (timeMs = Date.now(), period = 30) => Math.floor(timeMs / 1000 / period);
export const totp = (secret: string, timeMs = Date.now()) => hotp(secret, totpStep(timeMs));

/**
 * Accepts the current code and one step either side (clock drift). Returns the matched step so the caller
 * can store it and refuse the same code twice (replay); `lastStep` codes at or before it are rejected.
 */
export const verifyTotp = (secret: string, code: string, opts: { timeMs?: number; lastStep?: number | null } = {}): number | null => {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const now = totpStep(opts.timeMs);
  for (const step of [now - 1, now, now + 1]) {
    if (opts.lastStep != null && step <= opts.lastStep) continue;
    if (hotp(secret, step) === c) return step;
  }
  return null;
};

export const otpauthUri = (secret: string, account: string, issuer = "Davin") =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
