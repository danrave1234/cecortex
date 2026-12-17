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

/** How far a signed timestamp may be from the server's clock before the request is treated as a replay. */
export const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 300;

/**
 * The signing secret of one custom-webhook integration, derived from the server's master
 * secret and the integration id. Each integration gets its own secret without any secret
 * being stored, and knowing one tells a tenant nothing about another's.
 */
export async function deriveIntegrationWebhookSecret(
  masterSecret: string,
  integrationId: string,
): Promise<string> {
  return computeHmacSha256Hex(
    new TextEncoder().encode(`cecortex-webhook-v1:${integrationId}`),
    masterSecret,
  );
}

/**
 * Verifies a custom webhook signed as HMAC-SHA256 over `<unix seconds>.<raw body>`. The
 * timestamp is inside the signed bytes, so a captured request stops working after the
 * tolerance window instead of being replayable for ever.
 */
export async function verifyTimestampedWebhookSignature(input: {
  rawBody: Uint8Array;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  secret: string | undefined;
  nowMs: number;
}): Promise<boolean> {
  const timestamp = input.timestampHeader?.trim() ?? "";
  if (!/^\d{10}$/.test(timestamp)) {
    return false;
  }
  const ageSeconds = Math.abs(input.nowMs / 1000 - Number(timestamp));
  if (ageSeconds > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS) {
    return false;
  }
  const prefix = new TextEncoder().encode(`${timestamp}.`);
  const signed = new Uint8Array(prefix.byteLength + input.rawBody.byteLength);
  signed.set(prefix, 0);
  signed.set(input.rawBody, prefix.byteLength);
  return verifyWebhookHmacSignature(signed, input.signatureHeader, input.secret);
}

/**
 * Constant-time verification of a `sha256=<hex>` HMAC header, as sent by Meta in
 * `x-hub-signature-256`.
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
