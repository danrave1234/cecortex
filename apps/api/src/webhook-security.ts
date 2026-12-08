import { timingSafeEqualSecret } from "./auth.js";

/**
 * Computes hex-encoded HMAC-SHA256 over raw request bytes using Web Crypto.
 */
export async function computeHmacSha256Hex(
  rawBody: Uint8Array,
  secret: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    rawBody.buffer.slice(
      rawBody.byteOffset,
      rawBody.byteOffset + rawBody.byteLength,
    ) as ArrayBuffer,
  );
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Constant-time verification of Meta (`x-hub-signature-256: sha256=<hex>`) and
 * CeCortex custom webhook (`x-cecortex-signature-256: sha256=<hex>`) headers.
 */
export async function verifyWebhookHmacSignature(
  rawBody: Uint8Array,
  headerValue: string | undefined,
  secret: string | undefined,
): Promise<boolean> {
  if (!headerValue || !secret) {
    return false;
  }
  const trimmed = headerValue.trim();
  const prefix = "sha256=";
  if (!trimmed.startsWith(prefix)) {
    return false;
  }
  const providedHex = trimmed.slice(prefix.length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return false;
  }
  const expectedHex = await computeHmacSha256Hex(rawBody, secret);
  return timingSafeEqualSecret(providedHex, expectedHex);
}
