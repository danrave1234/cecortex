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

export interface AdminFormState {
  error: string | null;
  notice?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every admin change to a workspace is written to that workspace's audit log. */
async function audit(tenantId: string, actorUserId: string, action: string, summary: string, metadata: object) {
  const admin = createAdminClient();
  await admin?.from("audit_logs").insert({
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
 * Creates a confirmed email-and-password account, for someone the admin is letting in. The
 * person signs in and names their workspace themselves on first visit.
 */
export async function createAccountAction(_previous: AdminFormState, form: FormData): Promise<AdminFormState> {
  await requireAdmin();
  const email = clampText(form.get("email"), 254).toLowerCase();
  const fullName = clampText(form.get("fullName"), 120);
  const usernameRaw = clampText(form.get("username"), 60);
  const username = usernameRaw ? normalizeUsername(usernameRaw) : null;
  const password = form.get("password");

  if (!isValidEmail(email)) return { error: "Enter a valid email address." };
  if (username !== null && !isValidUsername(username)) {
    return { error: "Usernames are 3 to 30 lower-case letters, numbers, dots or underscores." };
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
  if (username) await admin.from("profiles").update({ username }).eq("id", data.user.id);

  revalidatePath("/admin");
  return { error: null, notice: `Account created for ${email}. They can sign in now.` };
}
