import { createSign, createPrivateKey, sign as signBytes, type KeyObject } from "node:crypto";
import { connect, type ClientHttp2Session } from "node:http2";

/**
 * Rings phones. Android phones get a high-priority Firebase Cloud Messaging data message, which
 * the app turns into an incoming-call screen. iPhones get a PushKit VoIP push straight from
 * Apple's APNs, which iOS hands to the app to report to CallKit. Both are sent from this
 * server with keys the owner provides (docs/CALLS.md); without them, calls are unavailable.
 */

export type PushOutcome = "sent" | "invalid_token" | "failed" | "not_configured";

export interface PushTarget {
  kind: "fcm" | "apns_voip";
  token: string;
  apnsEnvironment: "sandbox" | "production" | null;
}

/** Secrets arrive either as the raw text or base64, so multi-line keys survive env-var editors. */
function readSecret(name: string): string | null {
  const raw = (process.env[name] ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("{") || raw.startsWith("-----BEGIN")) return raw;
  try {
    return Buffer.from(raw, "base64").toString("utf8").trim() || null;
  } catch {
    return null;
  }
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

// ---------- Firebase Cloud Messaging (Android) ----------

interface FcmAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export function fcmAccount(): FcmAccount | null {
  const json = readSecret("FCM_SERVICE_ACCOUNT_JSON");
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as { project_id?: unknown; client_email?: unknown; private_key?: unknown };
    if (typeof parsed.project_id !== "string" || typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") {
      return null;
    }
    return { projectId: parsed.project_id, clientEmail: parsed.client_email, privateKey: parsed.private_key };
  } catch {
    return null;
  }
}

let fcmToken: { value: string; expiresAt: number; clientEmail: string } | null = null;

async function fcmAccessToken(account: FcmAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (fcmToken && fcmToken.clientEmail === account.clientEmail && fcmToken.expiresAt - 60 > now) return fcmToken.value;
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: account.clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const assertion = `${header}.${claims}.${base64url(signer.sign(account.privateKey))}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Firebase sign-in failed with status ${res.status}.`);
  const body = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof body.access_token !== "string") throw new Error("Firebase sign-in returned no token.");
  fcmToken = {
    value: body.access_token,
    expiresAt: now + (typeof body.expires_in === "number" ? body.expires_in : 3600),
    clientEmail: account.clientEmail,
  };
  return fcmToken.value;
}

async function sendFcm(token: string, data: Record<string, string>, ttlSeconds: number): Promise<PushOutcome> {
  const account = fcmAccount();
  if (!account) return "not_configured";
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await fcmAccessToken(account)}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token,
        // Data only: the app draws the call screen itself. HIGH priority wakes a dozing phone.
        data,
        android: { priority: "HIGH", ttl: `${Math.max(0, Math.round(ttlSeconds))}s` },
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return "sent";
  // 404 UNREGISTERED: the app was uninstalled or the token rotated. 400 can be a malformed token.
  const text = await res.text().catch(() => "");
  if (res.status === 404 || (res.status === 400 && /registration token|UNREGISTERED|INVALID_ARGUMENT/i.test(text))) {
    return "invalid_token";
  }
  console.error("[calls] fcm send failed", res.status, text.slice(0, 200));
  return "failed";
}

// ---------- APNs VoIP (iPhone) ----------

interface ApnsConfig {
  key: KeyObject;
  keyId: string;
  teamId: string;
  bundleId: string;
}

export function apnsConfig(): ApnsConfig | null {
  const pem = readSecret("APNS_KEY_P8");
  const keyId = (process.env.APNS_KEY_ID ?? "").trim();
  const teamId = (process.env.APNS_TEAM_ID ?? "").trim();
  if (!pem || !/^[A-Z0-9]{10}$/.test(keyId) || !/^[A-Z0-9]{10}$/.test(teamId)) return null;
  try {
    return {
      key: createPrivateKey(pem),
      keyId,
      teamId,
      bundleId: (process.env.APNS_BUNDLE_ID ?? "").trim() || "com.cecortex.app",
    };
  } catch {
    return null;
  }
}

let apnsJwt: { value: string; issuedAt: number; keyId: string } | null = null;

function apnsAuthToken(cfg: ApnsConfig): string {
  const now = Math.floor(Date.now() / 1000);
  // Apple refuses tokens older than an hour and throttles ones renewed more often than every 20 minutes.
  if (apnsJwt && apnsJwt.keyId === cfg.keyId && now - apnsJwt.issuedAt < 40 * 60) return apnsJwt.value;
  const header = base64url(JSON.stringify({ alg: "ES256", kid: cfg.keyId }));
  const claims = base64url(JSON.stringify({ iss: cfg.teamId, iat: now }));
  const signature = signBytes("sha256", Buffer.from(`${header}.${claims}`), { key: cfg.key, dsaEncoding: "ieee-p1363" });
  apnsJwt = { value: `${header}.${claims}.${base64url(signature)}`, issuedAt: now, keyId: cfg.keyId };
  return apnsJwt.value;
}

// APNs only speaks HTTP/2, which fetch does not, so node:http2 is used directly.
function apnsRequest(
  session: ClientHttp2Session,
  headers: Record<string, string>,
  body: string,
): Promise<{ status: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const req = session.request(headers);
    let status = 0;
    let text = "";
    req.setEncoding("utf8");
    req.setTimeout(10_000, () => req.close());
    req.on("response", (h) => {
      status = Number(h[":status"] ?? 0);
    });
    req.on("data", (chunk: string) => {
      text += chunk;
    });
    req.on("end", () => {
      let reason = "";
      try {
        reason = text ? String((JSON.parse(text) as { reason?: unknown }).reason ?? "") : "";
      } catch {
        reason = "";
      }
      resolve({ status, reason });
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function sendApnsVoip(
  token: string,
  environment: "sandbox" | "production",
  data: Record<string, string>,
  ttlSeconds: number,
): Promise<PushOutcome> {
  const cfg = apnsConfig();
  if (!cfg) return "not_configured";
  const host = environment === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  const session = connect(host);
  try {
    const result = await apnsRequest(
      session,
      {
        ":method": "POST",
        ":path": `/3/device/${token}`,
        authorization: `bearer ${apnsAuthToken(cfg)}`,
        "apns-topic": `${cfg.bundleId}.voip`,
        "apns-push-type": "voip",
        "apns-priority": "10",
        // A call that cannot ring in time is better dropped than delivered late.
        "apns-expiration": String(Math.floor(Date.now() / 1000) + Math.max(0, Math.round(ttlSeconds))),
        "content-type": "application/json",
      },
      JSON.stringify({ aps: {}, ...data }),
    );
    if (result.status === 200) return "sent";
    if (result.status === 410 || ["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"].includes(result.reason)) {
      return "invalid_token";
    }
    console.error("[calls] apns send failed", result.status, result.reason);
    return "failed";
  } finally {
    session.close();
  }
}

/** Which kinds of phones this server can ring with the keys it has. */
export function pushReadiness(): { android: boolean; ios: boolean } {
  return { android: fcmAccount() !== null, ios: apnsConfig() !== null };
}

export async function sendPush(target: PushTarget, data: Record<string, string>, ttlSeconds: number): Promise<PushOutcome> {
  try {
    if (target.kind === "fcm") return await sendFcm(target.token, data, ttlSeconds);
    return await sendApnsVoip(target.token, target.apnsEnvironment ?? "production", data, ttlSeconds);
  } catch (error) {
    console.error("[calls] push failed", error instanceof Error ? error.message.slice(0, 200) : error);
    return "failed";
  }
}
