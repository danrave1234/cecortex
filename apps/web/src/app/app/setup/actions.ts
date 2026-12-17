"use server";

import { clampText } from "@cecortex/domain";
import { redirect } from "next/navigation";
import { getSessionUser } from "../../../lib/session";
import { createUserWorkspace, findMemberWorkspace, WorkspaceSetupError } from "../../../lib/userWorkspaces";
import { saveUserRole, saveWorkspaceSettings } from "../../../lib/workspaceSettings";

export interface SetupFormState {
  error: string | null;
  createdWorkspaceId?: string;
}

/** Creates the signed-in user's workspace and makes them its owner. */
export async function createWorkspaceAction(previous: SetupFormState, form: FormData): Promise<SetupFormState> {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/app/setup");

  const role = clampText(form.get("role"), 120);
  const businessProfile = clampText(form.get("businessProfile"), 4000);
  const assistantPurpose = clampText(form.get("assistantPurpose"), 2000);
  let workspaceId: string;
  try {
    if (previous.createdWorkspaceId) {
      // Form state is a client input. A retry must still belong to this workspace's owner.
      const workspace = await findMemberWorkspace(user.userId, previous.createdWorkspaceId);
      if (workspace?.role !== "owner" || workspace.tenantId !== previous.createdWorkspaceId) {
        return { error: "You no longer have access to edit this workspace." };
      }
      workspaceId = workspace.tenantId;
    } else {
      const name = clampText(form.get("name"), 120);
      if (!name) return { error: "Enter your business name." };
      workspaceId = await createUserWorkspace(user, {
        name,
        assistantName: clampText(form.get("assistantName"), 60),
        tenantType: form.get("size") === "team" ? "brokerage" : "independent_agent",
        timezone: clampText(form.get("timezone"), 80),
      });
    }
  } catch (error) {
    if (previous.createdWorkspaceId) return { ...previous, error: "We couldn’t check your workspace. Please try again." };
    if (error instanceof WorkspaceSetupError) return { error: error.message };
    console.error("[workspace-setup] Workspace creation failed.");
    return { error: "The workspace could not be created. Please try again." };
  }
  try {
    if (businessProfile || assistantPurpose) {
      await saveWorkspaceSettings(workspaceId, user.userId, {
        businessProfile: businessProfile || undefined,
        assistantPurpose: assistantPurpose || undefined,
      });
    }
    if (role) await saveUserRole(user.userId, role);
  } catch {
    return {
      createdWorkspaceId: workspaceId,
      error: "Your workspace is ready. Some details didn’t save. Try again or finish in Settings.",
    };
  }
  redirect("/app");
}
