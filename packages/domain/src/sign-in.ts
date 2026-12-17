/**
 * Rules for signing in with an email address or a username and a password. Kept here, away
 * from the web framework, so the same checks run in the browser and on the server and can be
 * tested on their own.
 */

/** Shortest and longest password accepted. bcrypt, which Supabase Auth uses, ignores bytes past 72. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;

/**
 * A username: 3 to 30 lower-case letters, digits, underscores and dots, not starting or ending
 * with a dot. It never contains "@", so a sign-in name can be told apart from an email address.
 * The same pattern is enforced by the database (profiles_username_format).
 */
const USERNAME = /^[a-z0-9_](?:[a-z0-9_.]{1,28}[a-z0-9_])$/;
// Deliberately loose: the auth server is the real judge of an address. This only catches typing slips.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidUsername(value: unknown): value is string {
  return typeof value === "string" && USERNAME.test(value) && !value.includes("..");
}

export function isValidEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && EMAIL.test(value);
}

export type SignInIdentifier = { kind: "email"; email: string } | { kind: "username"; username: string };

/** What the person typed in the first step, or null when it is neither an email nor a username. */
export function parseSignInIdentifier(raw: unknown): SignInIdentifier | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value.includes("@")) {
    const email = value.toLowerCase();
    return isValidEmail(email) ? { kind: "email", email } : null;
  }
  const username = normalizeUsername(value);
  return isValidUsername(username) ? { kind: "username", username } : null;
}

/** Bytes a string takes in UTF-8, counted by code point (this package is built without DOM or Node types). */
function utf8Length(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Why a new password is not acceptable, or null when it is. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (utf8Length(password) > PASSWORD_MAX_LENGTH) {
    return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  if (password.trim().length === 0) return "A password cannot be only spaces.";
  return null;
}
