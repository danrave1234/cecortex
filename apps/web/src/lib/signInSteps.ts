export const SIGN_UP_PATH = "/login?mode=signup";

export function initialSignInStep(mode: unknown, error: string | null) {
  if (error === "reset") return "forgot";
  if (error === "link") return "confirm";
  if (mode === "forgot" && !error) return "forgot";
  return mode === "signup" && !error ? "create" : "identifier";
}
