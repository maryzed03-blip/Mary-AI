// AES-256-GCM encrypt/decrypt using APP secret. Server-only.
import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";

function key(): Buffer {
  const raw = process.env.API_KEYS_ENCRYPTION_SECRET;
  if (!raw) throw new Error("API_KEYS_ENCRYPTION_SECRET is not set");
  // Derive 32-byte key from arbitrary-length secret
  return createHash("sha256").update(raw).digest();
}

export function encryptString(plaintext: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: ct.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
  };
}

export function decryptString(payload: { ciphertext: string; iv: string; tag: string }) {
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(payload.iv, "base64"));
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  const pt = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]);
  return pt.toString("utf8");
}

export function keyHint(plaintext: string) {
  // safe hint: first 4 + last 4 chars
  if (plaintext.length <= 10) return "•••••";
  return `${plaintext.slice(0, 4)}…${plaintext.slice(-4)}`;
}
