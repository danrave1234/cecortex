import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encrypts tokens from connected accounts before they are stored, so a copy of the database
 * alone does not give access to anyone's calendar or email. AES-256-GCM with a 32-byte key from
 * INTEGRATIONS_ENCRYPTION_KEY (base64). Stored as "v1.<iv>.<tag>.<ciphertext>", all base64url.
 */

const VERSION = "v1";

function key(): Buffer | null {
  const raw = process.env.INTEGRATIONS_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  const bytes = Buffer.from(raw, "base64");
  return bytes.length === 32 ? bytes : null;
}

/** True when a valid key is set, so connections can be stored at all. */
export function secretBoxReady(): boolean {
  return key() !== null;
}

export function sealSecret(plain: string): string {
  const k = key();
  if (!k) throw new Error("INTEGRATIONS_ENCRYPTION_KEY must be 32 bytes, base64.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), body.toString("base64url")].join(".");
}

/** The plain text, or null when the value was not sealed with this key or was changed. */
export function openSecret(sealed: string): string | null {
  const k = key();
  const parts = sealed.split(".");
  if (!k || parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", k, Buffer.from(parts[1]!, "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2]!, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3]!, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
