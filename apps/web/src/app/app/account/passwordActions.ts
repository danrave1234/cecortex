"use server";

import { createRateLimiter, passwordProblem, PASSWORD_MAX_LENGTH } from "@cecortex/domain";
import { verifiedAccount } from "../../../lib/accountProfile";

export interface PasswordResult {
  error?: string;
  success?: string;
  needCode?: boolean;
  needCurrent?: boolean;
  expired?: boolean;
}

const updates = createRateLimiter({ limit: 12, windowMs: 10 * 60_000 });
const codes = createRateLimiter({ limit: 3, windowMs: 10 * 60_000 });
const TOO_MANY = "Please wait a few minutes before trying again.";
const SESSION_CHANGED = "Your session changed. Reload Account and try again.";
const UNAVAILABLE = "We couldn’t reach the sign-in service. Try again in a moment.";

// The submitted id only detects a stale tab. Supabase uses the session to select the account.
async function verifyAccount(accountId: unknown) {
  const account = await verifiedAccount();
  if (!account || account.user.id !== accountId) {
    return { error: SESSION_CHANGED, expired: true };
  }
  if (!account.user.email || !account.user.email_confirmed_at) {
    return { error: "Confirm your email before setting a password." };
  }
  return { client: account.client, id: account.user.id };
}

/** Only send a code in response to a separate, explicit request. */
export async function requestPasswordCode(accountId: string): Promise<PasswordResult> {
  try {
    const session = await verifyAccount(accountId);
    if (!session.client) return { error: session.error, expired: session.expired };
    if (!codes.take(session.id, Date.now()).allowed) return { error: TOO_MANY };
    const { error } = await session.client.auth.reauthenticate();
    if (error) return { error: error.status === 429 ? TOO_MANY : "We couldn’t send a code. Sign in again and retry." };
    return { success: "Check your inbox for a verification code." };
  } catch {
    return { error: UNAVAILABLE };
  }
}

export async function saveAccountPassword(form: FormData): Promise<PasswordResult> {
  const password = form.get("password");
  const problem = passwordProblem(password);
  if (problem || typeof password !== "string") return { error: problem ?? "Enter a new password." };
  if (password !== form.get("confirm")) return { error: "The two passwords don’t match." };
  const code = form.get("nonce");
  const current = form.get("currentPassword");
  if (code !== null && (typeof code !== "string" || !/^\d{4,12}$/.test(code.trim()))) {
    return { error: "Enter the verification code from your email.", needCode: true };
  }
  if (current !== null && (typeof current !== "string" || !current || current.length > PASSWORD_MAX_LENGTH * 4)) {
    return { error: "Enter your current CeCortex password.", needCurrent: true };
  }

  try {
    const session = await verifyAccount(form.get("accountId"));
    if (!session.client) return { error: session.error, expired: session.expired };
    if (!updates.take(session.id, Date.now()).allowed) return { error: TOO_MANY };
    // A verified Google session can set its first password without a separate email signup.
    const { error } = await session.client.auth.updateUser({
      password,
      ...(typeof code === "string" ? { nonce: code.trim() } : {}),
      ...(typeof current === "string" ? { current_password: current } : {}),
    });
    if (!error) return { success: "Password saved. You can now sign in with your email and this password." };
    if (error.status === 429) return { error: TOO_MANY };
    if (error.code === "same_password") return { error: "Choose a different password from your current one." };
    if (error.code === "weak_password") return { error: "Choose a stronger password and try again." };
    if (error.code === "reauthentication_needed" || error.code === "reauth_nonce_missing") {
      return { needCode: true, error: "Verify your email to finish saving this password." };
    }
    if (error.code === "reauthentication_not_valid" || error.code === "otp_expired") {
      return { needCode: true, error: "That code is incorrect or has expired. Try again or request a new one." };
    }
    if (error.code === "invalid_credentials" || /current[_ ]password/i.test(error.message)) {
      return { needCurrent: true, error: current ? "Check your current CeCortex password." : "Enter your current CeCortex password." };
    }
    if (error.status === 401 || error.code === "session_not_found") return { expired: true, error: SESSION_CHANGED };
    return { error: "We couldn’t save the password. Try again or use the email reset link." };
  } catch {
    return { error: UNAVAILABLE };
  }
}
