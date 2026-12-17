"use server";

import {
  clampText,
  createRateLimiter,
  isValidEmail,
  isValidUsername,
  normalizeUsername,
  parseSignInIdentifier,
  passwordProblem,
  PASSWORD_MAX_LENGTH,
} from "@cecortex/domain";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { siteUrl } from "../../lib/siteUrl";
import { safeNextPath } from "../../lib/supabase/config";
import { createAdminClient, createSessionClient } from "../../lib/supabase/server";

export interface PasswordFormState {
  error: string | null;
  notice?: string | null;
  /** Only echo the identifier the person entered. Never expose a looked-up address. */
  confirmationFor?: string;
  resetExpired?: boolean;
}

/** One answer for every failed attempt, so a sign-in form never tells anyone which accounts exist. */
const WRONG_DETAILS = "That email, username or password is not right.";
const TOO_MANY = "Too many attempts. Wait a few minutes and try again.";
const EMAIL_UNAVAILABLE = "We couldn’t send an email right now. Please try again later.";
const SIGN_IN_UNAVAILABLE = "Sign-in is unavailable right now. Please try again later.";
const EXPIRED_RESET = { error: "This reset link has expired.", resetExpired: true };

const TEN_MINUTES = 10 * 60_000;
// Per account name, to slow down guessing one person's password; per address, to slow down guessing many.
const attemptsPerIdentifier = createRateLimiter({ limit: 8, windowMs: TEN_MINUTES });
const attemptsPerAddress = createRateLimiter({ limit: 30, windowMs: TEN_MINUTES });
const signUpsPerAddress = createRateLimiter({ limit: 5, windowMs: TEN_MINUTES });
// Each reset sends an email, so these are tighter: a few per account name and per address.
const resetsPerIdentifier = createRateLimiter({ limit: 3, windowMs: TEN_MINUTES });
const resetsPerAddress = createRateLimiter({ limit: 10, windowMs: TEN_MINUTES });

async function callerAddress(): Promise<string> {
  const list = await headers();
  return clampText(list.get("x-forwarded-for")?.split(",")[0], 64) || "direct";
}

/**
 * The email to sign in with. A username is looked up on the server with the service role,
 * so the browser never learns which email belongs to which username.
 */
async function emailFor(identifier: string): Promise<string | null | undefined> {
  const parsed = parseSignInIdentifier(identifier);
  if (!parsed) return null;
  if (parsed.kind === "email") return parsed.email;

  const admin = createAdminClient();
  if (!admin) return undefined;
  const { data, error } = await admin
    .from("profiles")
    .select("email")
    .eq("username", parsed.username)
    .maybeSingle();
  if (error) return undefined;
  if (!data || typeof data.email !== "string" || !data.email) return null;
  return data.email;
}

export async function signInWithPasswordAction(
  _previous: PasswordFormState,
  form: FormData,
): Promise<PasswordFormState> {
  const identifier = clampText(form.get("identifier"), 254);
  const password = form.get("password");
  const next = safeNextPath(form.get("next"));
  if (!identifier || typeof password !== "string" || password.length === 0 || password.length > PASSWORD_MAX_LENGTH * 4) {
    return { error: WRONG_DETAILS };
  }

  const now = Date.now();
  const address = await callerAddress();
  if (
    !attemptsPerAddress.take(address, now).allowed ||
    !attemptsPerIdentifier.take(identifier.toLowerCase(), now).allowed
  ) {
    return { error: TOO_MANY };
  }

  const client = await createSessionClient();
  if (!client) return { error: "Sign-in is not set up on this server." };

  const email = await emailFor(identifier);
  if (email === undefined) return { error: SIGN_IN_UNAVAILABLE };
  if (!email) return { error: WRONG_DETAILS };

  const { error } = await client.auth.signInWithPassword({ email, password })
    .catch(() => ({ error: { code: "unavailable", status: 503 } }));
  if (error) {
    // Only reached with the right password, so saying the address is unconfirmed reveals nothing new.
    if (error.code === "email_not_confirmed") {
      return { error: null, confirmationFor: identifier };
    }
    if (!error.status || error.status >= 500) return { error: SIGN_IN_UNAVAILABLE };
    return { error: error.status === 429 ? TOO_MANY : WRONG_DETAILS };
  }
  redirect(next);
}

/**
 * This site's address for links sent by email. SITE_URL is the public address; the request's
 * own Host header is only used without it (local development), since a client can set it.
 */
async function siteOrigin(): Promise<string> {
  if (process.env.NODE_ENV === "production" || process.env.SITE_URL?.trim()) return siteUrl();
  const list = await headers();
  const host = list.get("host") ?? "localhost";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return siteUrl();
  return `${list.get("x-forwarded-proto") === "https" ? "https" : "http"}://${host}`;
}

/** Both forms share a delivery limit. Unknown accounts get the same answer as a sent link. */
async function requestEmailLink(form: FormData, purpose: "recovery" | "signup"): Promise<PasswordFormState> {
  const identifier = clampText(form.get("identifier"), 254);
  if (!parseSignInIdentifier(identifier)) return { error: "Enter your email address or username." };

  const now = Date.now();
  if (
    !resetsPerAddress.take(await callerAddress(), now).allowed ||
    !resetsPerIdentifier.take(identifier.toLowerCase(), now).allowed
  ) {
    return { error: TOO_MANY };
  }

  const client = await createSessionClient();
  if (!client) return { error: "Sign-in is not set up on this server." };

  const email = await emailFor(identifier);
  if (email === undefined) return { error: EMAIL_UNAVAILABLE };
  if (email) {
    const next = purpose === "recovery" ? "/login/reset" : safeNextPath(form.get("next"));
    const redirectTo = `${await siteOrigin()}/auth/callback?next=${encodeURIComponent(next)}`;
    try {
      const { error } = purpose === "recovery"
        ? await client.auth.resetPasswordForEmail(email, { redirectTo })
        : await client.auth.resend({ type: "signup", email, options: { emailRedirectTo: redirectTo } });
      if (error?.status === 429) return { error: TOO_MANY };
      if (error && !["user_not_found", "email_exists", "user_already_exists", "email_already_confirmed"].includes(error.code ?? "")) {
        return { error: EMAIL_UNAVAILABLE };
      }
    } catch {
      return { error: EMAIL_UNAVAILABLE };
    }
  }
  return {
    error: null,
    notice: purpose === "recovery"
      ? "If that account exists, check your inbox for a password reset link."
      : "If the address still needs confirmation, check your inbox for a new link.",
  };
}

export async function requestPasswordResetAction(
  _previous: PasswordFormState,
  form: FormData,
): Promise<PasswordFormState> {
  return requestEmailLink(form, "recovery");
}

export async function resendConfirmationAction(
  _previous: PasswordFormState,
  form: FormData,
): Promise<PasswordFormState> {
  return requestEmailLink(form, "signup");
}

/** Saves a new password for the person the reset link signed in. */
export async function updatePasswordAction(_previous: PasswordFormState, form: FormData): Promise<PasswordFormState> {
  const password = form.get("password");
  const confirm = form.get("confirm");
  const problem = passwordProblem(password);
  if (problem || typeof password !== "string") return { error: problem ?? "Enter a new password." };
  if (password !== confirm) return { error: "The two passwords do not match." };

  const client = await createSessionClient();
  if (!client) return { error: "Sign-in is not set up on this server." };
  const { data, error: sessionError } = await client.auth.getUser();
  if (sessionError || !data.user) return EXPIRED_RESET;

  const { error } = await client.auth.updateUser({ password })
    .catch(() => ({ error: { code: "unavailable", status: 503 } }));
  if (error) {
    if (error.status === 429) return { error: TOO_MANY };
    if (error.code === "same_password") return { error: "Choose a password you have not used for this account." };
    if (error.code === "weak_password") return { error: "Choose a stronger password." };
    if (error.code === "reauthentication_needed") return EXPIRED_RESET;
    return { error: "The password could not be changed. Please try again." };
  }
  redirect("/app");
}

export async function signUpAction(_previous: PasswordFormState, form: FormData): Promise<PasswordFormState> {
  const email = clampText(form.get("email"), 254).toLowerCase();
  const username = normalizeUsername(clampText(form.get("username"), 60));
  const password = form.get("password");
  const next = safeNextPath(form.get("next"));

  if (!isValidEmail(email)) return { error: "Enter a valid email address." };
  if (!isValidUsername(username)) {
    return { error: "Use 3 to 30 letters, numbers, underscores or dots. Avoid consecutive dots or a dot at either end." };
  }
  const problem = passwordProblem(password);
  if (problem || typeof password !== "string") return { error: problem ?? "Enter a password." };

  if (!signUpsPerAddress.take(await callerAddress(), Date.now()).allowed) return { error: TOO_MANY };

  const client = await createSessionClient();
  const admin = createAdminClient();
  if (!client || !admin) return { error: "Sign-in is not set up on this server." };

  const taken = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
  if (taken.error) return { error: "The account could not be created. Please try again." };
  if (taken.data) return { error: "That username is taken. Try another." };

  const origin = await siteOrigin();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
      data: { full_name: username },
    },
  }).catch(() => ({ data: null, error: { status: 503, code: "unavailable" } }));
  if (error) {
    if (error.code === "email_address_not_authorized") return { error: EMAIL_UNAVAILABLE };
    if (error.code === "weak_password") return { error: "Choose a stronger password." };
    if (error.status === 429) return { error: TOO_MANY };
    // An address that is already registered gets the same answer as success (below), so this form
    // cannot be used to find out who has an account.
    if (error.code !== "user_already_exists" && error.code !== "email_exists") {
      return { error: "The account could not be created. Please try again." };
    }
  }

  // An existing account can receive an obfuscated signup response. Never assign a
  // username from that response, or overwrite one set in another request.
  const user = data?.user;
  if (!error && user?.id && (data?.session || user.identities?.length)) {
    const saved = await admin.from("profiles")
      .update({ username })
      .eq("id", user.id)
      .eq("email", email)
      .is("username", null)
      .select("id")
      .maybeSingle();
    if (saved.error || !saved.data) {
      // The account already exists. Prompting for another signup would leave the user stuck.
      console.warn("[auth] username assignment failed", { code: saved.error?.code ?? "no_profile" });
    }
  }

  if (data?.session) redirect(next);
  return { error: null, confirmationFor: email };
}
