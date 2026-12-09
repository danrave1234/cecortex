"use server";

import { clampText } from "@cecortex/domain";
import { redirect } from "next/navigation";
import { getSessionUser } from "../../../lib/session";
import { createUserWorkspace, WorkspaceSetupError } from "../../../lib/userWorkspaces";
import { saveUserRole } from "../../../lib/workspaceSettings";

export interface SetupFormState {
  error: string | null;
}

/** Creates the signed-in user's workspace and makes them its owner. */
export async function createWorkspaceAction(_previous: SetupFormState, form: FormData): Promise<SetupFormState> {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/app/setup");

  const name = clampText(form.get("name"), 120);
  if (!name) return { error: "Enter your business name." };

  try {
    await createUserWorkspace(user, {
      name,
      assistantName: clampText(form.get("assistantName"), 60),
      // The stored type names predate the product being for every business: one person, or a team.
      tenantType: form.get("size") === "team" ? "brokerage" : "independent_agent",
      timezone: clampText(form.get("timezone"), 80),
      businessProfile: typeof form.get("businessProfile") === "string" ? String(form.get("businessProfile")).slice(0, 4000) : "",
      assistantPurpose: typeof form.get("assistantPurpose") === "string" ? String(form.get("assistantPurpose")).slice(0, 2000) : "",
    });
    const role = clampText(form.get("role"), 120);
    if (role) await saveUserRole(user.userId, role);
  } catch (error) {
    if (error instanceof WorkspaceSetupError) return { error: error.message };
    console.error("[workspace-setup]", error instanceof Error ? error.message : error);
    return { error: "The workspace could not be created. Please try again." };
  }
  redirect("/app");
}
