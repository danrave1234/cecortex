"use server";

import { clampText, isValidUsername, normalizeUsername } from "@cecortex/domain";
import { revalidatePath } from "next/cache";
import { verifiedAccount } from "../../../lib/accountProfile";

export interface ProfileFormState {
  error?: string;
  success?: string;
  fullName?: string;
  username?: string;
}

const SAVE_FAILED = { error: "We couldn't save your profile. Please try again." };

export async function updateProfileAction(_previous: ProfileFormState, form: FormData): Promise<ProfileFormState> {
  // The submitted ID is only a check for a sign-in change in another tab.
  const account = await verifiedAccount().catch(() => null);
  if (!account) return { error: "Sign in again to update your profile." };
  const { client, user } = account;
  if (form.get("accountId") !== user.id) return { error: "Your account changed. Reload this page before saving." };

  const rawName = form.get("fullName");
  const fullName = typeof rawName === "string" && rawName.trim().length <= 120
    ? clampText(rawName, 120).replace(/\s+/g, " ")
    : "";
  if (!fullName) return { error: "Enter a display name of up to 120 characters." };
  const rawUsername = form.get("username");
  if (typeof rawUsername !== "string") return { error: "Reload the page and try again." };
  const username = normalizeUsername(rawUsername);
  if (username && !isValidUsername(username)) {
    return { error: "Use 3 to 30 letters, numbers, dots or underscores. Avoid double dots and dots at either end." };
  }

  try {
    const { data, error } = await client.from("profiles")
      .update({ full_name: fullName, username: username || null })
      .eq("id", user.id)
      .select("id")
      .maybeSingle();
    if (error?.code === "23505") return { error: "That username is taken. Try another." };
    if (error || data?.id !== user.id) return SAVE_FAILED;
  } catch {
    return SAVE_FAILED;
  }
  revalidatePath("/app");
  revalidatePath("/app/account");
  return { success: "Profile saved.", fullName, username };
}
