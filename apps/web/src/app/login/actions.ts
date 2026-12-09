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
import { safeNextPath } from "../../lib/supabase/config";
import { createAdminClient, createSessionClient } from "../../lib/supabase/server";

export interface PasswordFormState {
  error: string | null;
  /** Set after an account is created and the address still has to be confirmed. */
  notice?: string | null;
}

/** One answer for every failed attempt, so a sign-in form never tells anyone which accounts exist. */
const WRONG_DETAILS = "That email, username or password is not right.";
const TOO_MANY = "Too many attempts. Wait a few minutes and try again.";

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
async function emailFor(identifier: string): Promise<string | null> {
  const parsed = parseSignInIdentifier(identifier);
  if (!parsed) return null;
  if (parsed.kind === "email") return parsed.email;

  const admin = createAdminClient();
  if (!admin) return null;
  const { data, error } = await admin
    .from("profiles")
    .select("email")
    .eq("username", parsed.username)
    .maybeSingle();
  if (error || !data || typeof data.email !== "string" || !data.email) return null;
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
  if (!email) return { error: WRONG_DETAILS };

  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    // Only reached with the right password, so saying the address is unconfirmed reveals nothing new.
    if (error.code === "email_not_confirmed") {
      return { error: "Confirm your email address first. The link is in the email we sent you." };
    }
    return { error: error.status === 429 ? TOO_MANY : WRONG_DETAILS };
  }
  redirect(next);
}

/**
 * This site's address for links sent by email. SITE_URL is the public address; the request's
 * own Host header is only used without it (local development), since a client can set it.
 */
async function siteOrigin(): Promise<string> {
  const configured = process.env.SITE_URL?.trim().replace(/\/+$/, "");
  if (configured && /^https?:\/\/[^/\s]+$/.test(configured)) return configured;
  const list = await headers();
  return `${list.get("x-forwarded-proto") ?? "http"}://${list.get("host") ?? "localhost"}`;
}

const RESET_SENT =
  "If that account exists, a link to choose a new password is on its way. It works once.";

/**
 * Sends a password reset link. The reply is the same whether or not the account exists, so
 * this form cannot be used to find out who has one. A username is turned into its email on
 * the server, as for sign-in.
 */
export async function requestPasswordResetAction(
  _previous: PasswordFormState,
  form: FormData,
): Promise<PasswordFormState> {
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
  if (email) {
    // The link comes back through /auth/callback, which signs the person in for this one purpose
    // and sends them to choose a new password. Errors are not shown, for the reason above.
    const { error } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: `${await siteOrigin()}/auth/callback?next=${encodeURIComponent("/login/reset")}`,
    });
    if (error?.status === 429) return { error: TOO_MANY };
  }
  return { error: null, notice: RESET_SENT };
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
  const { data } = await client.auth.getUser();
  if (!data.user) return { error: "This reset link has expired. Ask for a new one from the sign-in page." };

  const { error } = await client.auth.updateUser({ password });
  if (error) {
    if (error.code === "same_password") return { error: "Choose a password you have not used for this account." };
    if (error.code === "weak_password") return { error: "Choose a stronger password." };
    if (error.code === "reauthentication_needed") {
      return { error: "This reset link has expired. Ask for a new one from the sign-in page." };
    }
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
    return { error: "Usernames are 3 to 30 lower-case letters, numbers, dots or underscores." };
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
  });
  if (error) {
    if (error.code === "weak_password") return { error: "Choose a stronger password." };
    if (error.status === 429) return { error: TOO_MANY };
    // An address that is already registered gets the same answer as success (below), so this form
    // cannot be used to find out who has an account.
    if (error.code !== "user_already_exists") {
      return { error: "The account could not be created. Please try again." };
    }
  }

  // The profile row is made by a database trigger when the auth user is created.
  if (data?.user?.id) {
    const saved = await admin.from("profiles").update({ username }).eq("id", data.user.id);
    if (saved.error?.code === "23505") return { error: "That username is taken. Try another." };
  }

  if (data?.session) redirect(next);
  return {
    error: null,
    notice: `If ${email} is not already registered, a confirmation link is on its way. Open it on this device to finish.`,
  };
}
