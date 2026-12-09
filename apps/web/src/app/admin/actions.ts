"use server";

import {
  clampText,
  isValidEmail,
  isValidUsername,
  normalizeUsername,
  passwordProblem,
  PLAN_TIERS,
  type PlanTier,
} from "@cecortex/domain";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "../../lib/admin/access";
import { createAdminClient } from "../../lib/supabase/server";
import { createUserWorkspace, WorkspaceSetupError } from "../../lib/userWorkspaces";
import { saveUserRole } from "../../lib/workspaceSettings";

export interface AdminFormState {
  error: string | null;
  notice?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/** Moves a workspace to another plan. Moving off the trial lifts the paywall at once. */
export async function setPlanAction(_previous: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await requireAdmin();
  const tenantId = String(form.get("tenantId") ?? "");
  const plan = String(form.get("plan") ?? "");
  if (!UUID.test(tenantId) || !(PLAN_TIERS as readonly string[]).includes(plan)) return { error: "Choose a plan." };

  const admin = createAdminClient();
  if (!admin) return { error: "SUPABASE_SERVICE_ROLE_KEY is not set on this server." };
  const { error } = await admin
    .from("tenant_quotas")
    .update({ plan_tier: plan as PlanTier, updated_by: actor.userId })
    .eq("tenant_id", tenantId);
  if (error) return { error: "The plan could not be changed." };

  await audit(tenantId, actor.userId, "plan.changed", `Plan set to ${plan} from the admin dashboard`, { plan });
  revalidatePath("/admin");
  return { error: null, notice: `Plan set to ${plan}.` };
}

/** Sets how many model replies a workspace's trial allows; empty restores the plan's default. */
export async function setTrialRepliesAction(_previous: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await requireAdmin();
  const tenantId = String(form.get("tenantId") ?? "");
  const raw = String(form.get("replies") ?? "").trim();
  if (!UUID.test(tenantId)) return { error: "Unknown workspace." };
  const replies = raw === "" ? null : Number(raw);
  if (replies !== null && (!Number.isInteger(replies) || replies < 0 || replies > 100_000)) {
    return { error: "Enter a whole number from 0 to 100000, or leave it empty for the default." };
  }

  const admin = createAdminClient();
  if (!admin) return { error: "SUPABASE_SERVICE_ROLE_KEY is not set on this server." };
  const { error } = await admin
    .from("tenant_quotas")
    .update({ trial_model_replies: replies, updated_by: actor.userId })
    .eq("tenant_id", tenantId);
  if (error) return { error: "The trial could not be changed." };

  await audit(
    tenantId,
    actor.userId,
    "trial.changed",
    replies === null ? "Trial replies reset to the plan default" : `Trial replies set to ${replies}`,
    { trialModelReplies: replies },
  );
  revalidatePath("/admin");
  return { error: null, notice: replies === null ? "Trial reset to the default." : `Trial set to ${replies} replies.` };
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
  const plan = String(form.get("plan") ?? "starter");
  const rawReplies = String(form.get("trialReplies") ?? "").trim();
  const trialReplies = rawReplies === "" ? null : Number(rawReplies);

  if (!isValidEmail(email)) return { error: "Enter a valid email address." };
  if (username !== null && !isValidUsername(username)) {
    return { error: "Usernames are 3 to 30 lower-case letters, numbers, dots or underscores." };
  }
  if (!(PLAN_TIERS as readonly string[]).includes(plan)) return { error: "Choose a plan." };
  if (trialReplies !== null && (!Number.isInteger(trialReplies) || trialReplies < 0 || trialReplies > 100_000)) {
    return { error: "Trial replies must be a whole number from 0 to 100000, or empty for the default." };
  }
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
      tenantType: plan === "brokerage" || plan === "enterprise" ? "brokerage" : "independent_agent",
      timezone: "Asia/Manila",
      businessProfile,
      assistantPurpose,
    });
    const { error: quotaError } = await admin
      .from("tenant_quotas")
      .update({ plan_tier: plan as PlanTier, trial_model_replies: trialReplies, updated_by: actor.userId })
      .eq("tenant_id", tenantId);
    if (quotaError) {
      revalidatePath("/admin");
      return {
        error: `Account and workspace created for ${email}, but the plan was not set. Set it in the table below.${unsaved}`,
      };
    }
    await audit(tenantId, actor.userId, "account.created", `Account and workspace created from the admin dashboard on the ${plan} plan`, {
      plan,
      trialModelReplies: trialReplies,
    });
  } catch (error) {
    const reason = error instanceof WorkspaceSetupError ? error.message : "the workspace could not be created";
    revalidatePath("/admin");
    return { error: `Account created for ${email}, but ${reason}. They can set it up on first sign-in.` };
  }

  revalidatePath("/admin");
  return { error: null, notice: `Account and workspace created for ${email} on the ${plan} plan. They can sign in now.${unsaved}` };
}
