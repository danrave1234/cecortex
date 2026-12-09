import { redirect } from "next/navigation";
import { Paywall } from "../../components/auth/Paywall";
import { WorkspaceFoundationConsole } from "../../components/WorkspaceFoundationConsole";
import { isAdminEmail } from "../../lib/admin/access";
import { readWorkspaceUsage } from "../../lib/assistantUsage";
import { getSessionUser } from "../../lib/session";
import { getSupabasePublicConfig } from "../../lib/supabase/config";
import { loadUserWorkspaces } from "../../lib/userWorkspaces";

// Rendered per request: what it shows depends on who is signed in.
export const dynamic = "force-dynamic";

/** Cece for the signed-in user's own business. */
export default async function LiveAssistantPage() {
  // Without sign-in configured there is no workspace to open.
  if (!getSupabasePublicConfig()) redirect("/");

  const user = await getSessionUser();
  if (!user) redirect("/login?next=/app");

  const workspaces = await loadUserWorkspaces(user);
  const workspace = workspaces[0];
  if (!workspace) redirect("/app/setup");

  const usage = await readWorkspaceUsage(workspace.tenant.id);
  // Admins are never limited, so they never see the paywall or a trial counter.
  const admin = isAdminEmail(user.email);
  if (usage?.allowance.locked && !admin) {
    return (
      <Paywall
        email={user.email}
        isAdmin={isAdminEmail(user.email)}
        summary={{
          workspaceName: workspace.tenant.name,
          assistantName: workspace.assistant.assistantName,
          repliesUsed: usage.used.modelReplies,
          listeningMinutesUsed: Math.round(usage.used.serverListeningSeconds / 60),
        }}
      />
    );
  }

  return (
    <WorkspaceFoundationConsole
      workspaces={workspaces}
      initialView="focus"
      viewer={{ fullName: user.fullName, email: user.email, isAdmin: isAdminEmail(user.email) }}
      plan={
        usage && !admin
          ? {
              trial: usage.limits.period === "trial",
              repliesLeft: usage.allowance.modelRepliesLeft,
              repliesLimit: usage.limits.modelReplies,
            }
          : undefined
      }
    />
  );
}
