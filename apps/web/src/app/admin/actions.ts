"use server";

import {
  clampText,
  isUuid,
  isValidEmail,
  isValidUsername,
  normalizeUsername,
  passwordProblem,
} from "@cecortex/domain";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "../../lib/admin/access";
import { createAdminClient } from "../../lib/supabase/server";
import { createUserWorkspace, WorkspaceSetupError } from "../../lib/userWorkspaces";
import { saveUserRole } from "../../lib/workspaceSettings";

export interface AdminFormState {
  error: string | null;
  notice?: string | null;
}

/** Every admin change to a workspace is written to that workspace's audit log. */
async function audit(tenantId: string, actorUserId: string, action: string, summary: string, metadata: object) {
  const admin = createAdminClient();
  const result = await admin?.from("audit_logs").insert({
    tenant_id: tenantId,
    actor_type: "user",
    actor_user_id: actorUserId,
    action,
    resource_type: "tenant_quota",
    resource_id: tenantId,
    approval_channel: "ui",
    summary: summary.slice(0, 500),
    metadata: { ...metadata, via: "admin_dashboard" },
  });
  // The change itself has happened; a missing audit entry is logged rather than undoing it.
  if (result?.error) console.error("[admin] audit entry not written", { tenantId, action, error: result.error.message });
}

/**
 * Adds credits to a workspace, after its owner has paid (or takes them away, with a negative
 * amount, to correct a mistake). Every change is a row in credit_grants and an audit entry.
 */
export async function addCreditsAction(_previous: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await requireAdmin();
  const tenantId = String(form.get("tenantId") ?? "");
  const amount = String(form.get("credits") ?? "").trim();
  if (!/^-?\d{1,7}(?:\.\d{1,2})?$/.test(amount)) return { error: "Enter a credit amount with up to two decimal places." };
  const credits = Number(amount);
  if (form.get("verified") !== "yes") return { error: "Verify the payment or correction and workspace before applying." };
  if (credits < 0 && !clampText(form.get("reason"), 200).trim()) return { error: "Explain the correction." };
  const reference = String(form.get("reference") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{5,63}$/.test(reference)) return { error: "Use a unique payment or correction reference (6–64 letters, numbers or hyphens)." };
  // A receipt is unique across all workspaces and admins. Never key on the amount or destination:
  // editing either while retrying an uncertain result must not create another grant.
  const hex = createHash("sha256").update(`cecortex:receipt:v1:${reference}`).digest("hex");
  const id = `${hex.slice(0,8)}-${hex.slice(8,12)}-8${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
  const reason = clampText(form.get("reason"), 200) || (credits < 0 ? "Correction" : "Top-up");
  if (!isUuid(tenantId)) return { error: "Unknown workspace." };
  if (!Number.isFinite(credits) || credits === 0 || Math.abs(credits) > 1_000_000) {
    return { error: "Enter an amount of credits, for example 500 (or -50 to correct)." };
  }
  const rounded = Math.round(credits * 100) / 100;
  if (rounded === 0) return { error: "Enter at least 0.01 credits." };

  const admin = createAdminClient();
  if (!admin) return { error: "SUPABASE_SERVICE_ROLE_KEY is not set on this server." };
  const { error } = await admin
    .from("credit_grants")
    .insert({ id, tenant_id: tenantId, credits: rounded, reason, granted_by: actor.userId });
      if (error?.code === "23505") return { error: "Reference already recorded. No further credits applied. Check the original payment." };
      if (error) return { error: "Could not confirm this adjustment. Check the balance and retry only with the same reference." };

  await audit(tenantId, actor.userId, "credits.added", `${rounded > 0 ? "Added" : "Removed"} ${Math.abs(rounded)} credits: ${reason}`, {
    grantId: id,
    credits: rounded,
    reason,
  });
  revalidatePath("/admin");
  return { error: null, notice: `${rounded > 0 ? "Added" : "Removed"} ${Math.abs(rounded)} credits.` };
}

/**
 * Creates a confirmed email-and-password account for a customer, and, when a business name is
 * given, their workspace too: its plan, trial size, what the business does and what Cece is for.
 * Cece then knows who she works for from the first word. Without a business name the person
 * sets up their workspace themselves on first sign-in.
 */
export async function createAccountAction(_previous: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await requireAdmin();
  const email = clampText(form.get("email"), 254).toLowerCase();
  const fullName = clampText(form.get("fullName"), 120);
  const usernameRaw = clampText(form.get("username"), 60);
  const username = usernameRaw ? normalizeUsername(usernameRaw) : null;
  const password = form.get("password");
  const role = clampText(form.get("role"), 120);
  const businessName = clampText(form.get("businessName"), 120);
  const businessProfile = typeof form.get("businessProfile") === "string" ? String(form.get("businessProfile")).trim().slice(0, 4000) : "";
  const assistantPurpose = typeof form.get("assistantPurpose") === "string" ? String(form.get("assistantPurpose")).trim().slice(0, 2000) : "";
  const rawCredits = String(form.get("extraCredits") ?? "").trim();
  const extraCredits = rawCredits === "" ? 0 : Number(rawCredits);

  if (!isValidEmail(email)) return { error: "Enter a valid email address." };
  if (username !== null && !isValidUsername(username)) {
    return { error: "Usernames are 3 to 30 lower-case letters, numbers, dots or underscores." };
  }
  if (extraCredits !== 0) return { error: "Record paid credits separately with a verified payment reference." };
  if (!businessName && (businessProfile || assistantPurpose)) {
    return { error: "Add the business name too, so the workspace can be created with its details." };
  }
  const problem = passwordProblem(password);
  if (problem || typeof password !== "string") return { error: problem ?? "Enter a password." };

  const admin = createAdminClient();
  if (!admin) return { error: "SUPABASE_SERVICE_ROLE_KEY is not set on this server." };

  if (username) {
    const taken = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
    if (taken.data) return { error: "That username is taken." };
  }

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName || username || email.split("@")[0] },
  });
  if (error || !data.user) {
    return { error: error?.code === "email_exists" ? "An account with that email already exists." : "The account could not be created." };
  }
  const problems: string[] = [];
  if (username) {
    const { error: usernameError } = await admin.from("profiles").update({ username }).eq("id", data.user.id);
    if (usernameError) problems.push("the username was not saved");
  }

  const person = { userId: data.user.id, email, fullName: fullName || username || email.split("@")[0]!, emailConfirmed: true };
  if (role) await saveUserRole(person.userId, role).catch(() => problems.push("their role was not saved"));
  const unsaved = problems.length > 0 ? ` Note: ${problems.join(" and ")}.` : "";
  if (!businessName) {
    revalidatePath("/admin");
    return { error: null, notice: `Account created for ${email}. They set up their workspace on first sign-in.${unsaved}` };
  }

  try {
    const tenantId = await createUserWorkspace(person, {
      name: businessName,
      assistantName: "Cece",
      // The stored type names predate the product being for every business: one person, or a team.
      tenantType: "independent_agent",
      timezone: "Asia/Manila",
      businessProfile,
      assistantPurpose,
    });

    await audit(tenantId, actor.userId, "account.created", "Account and workspace created from the admin dashboard", {
      extraCredits,
    });
  } catch (error) {
    const reason = error instanceof WorkspaceSetupError ? error.message : "the workspace could not be created";
    revalidatePath("/admin");
    return { error: `Account created for ${email}, but ${reason}. They can set it up on first sign-in.` };
  }

  revalidatePath("/admin");
  return {
    error: null,
    notice: `Account and workspace created for ${email} with ${25 + extraCredits} credits. They can sign in now.${unsaved}`,
  };
}
