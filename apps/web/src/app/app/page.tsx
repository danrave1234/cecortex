import type { Viewport } from "next";
import { redirect } from "next/navigation";
import { Paywall } from "../../components/auth/Paywall";
import { WorkspaceFoundationConsole } from "../../components/WorkspaceFoundationConsole";
import { isAdminUser } from "../../lib/admin/access";
import { readWorkspaceUsage } from "../../lib/assistantUsage";
import { getSessionUser } from "../../lib/session";
import { getSupabasePublicConfig } from "../../lib/supabase/config";
import { loadUserWorkspaces } from "../../lib/userWorkspaces";

// Rendered per request: what it shows depends on who is signed in.
export const dynamic = "force-dynamic";

// Edge to edge on phones (the page pads itself for notches and system bars, CeceCall.css), and
// the page shrinks above the on-screen keyboard so the message bar stays visible.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

/** Cece for the signed-in user's own business. */
export default async function LiveAssistantPage() {
  // Without sign-in configured there is no workspace to open.
  if (!getSupabasePublicConfig()) redirect("/");

  const user = await getSessionUser({ readProfile: true });
  if (!user) redirect("/login?next=/app");

  const workspaces = await loadUserWorkspaces(user);
  const workspace = workspaces[0];
  if (!workspace) redirect("/app/setup");

  const usage = await readWorkspaceUsage(workspace.tenant.id);
  // Admins are never limited, so they never see the paywall or a trial counter.
  const admin = isAdminUser(user);
  if (usage?.allowance.locked && !admin) {
    return (
      <Paywall
        email={user.email}
        summary={{
          workspaceName: workspace.tenant.name,
          assistantName: workspace.assistant.assistantName,
          balance: usage.credits.balance,
        }}
      />
    );
  }

  return (
    <WorkspaceFoundationConsole
      workspaces={workspaces}
      viewer={{ fullName: user.fullName, email: user.email, isAdmin: isAdminUser(user) }}
      credits={usage ? { balance: usage.credits.balance } : undefined}
    />
  );
}
