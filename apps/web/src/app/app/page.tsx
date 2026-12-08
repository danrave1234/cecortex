import { redirect } from "next/navigation";
import { WorkspaceFoundationConsole } from "../../components/WorkspaceFoundationConsole";
import { getSessionUser } from "../../lib/session";
import { getSupabasePublicConfig } from "../../lib/supabase/config";
import { loadUserWorkspaces } from "../../lib/userWorkspaces";

// Rendered per request: what it shows depends on who is signed in.
export const dynamic = "force-dynamic";

/** Cece for the signed-in user's own business. Until sign-in is set up on this server, it shows the demo. */
export default async function LiveAssistantPage() {
  if (!getSupabasePublicConfig()) redirect("/demo");

  const user = await getSessionUser();
  if (!user) redirect("/login?next=/app");

  const workspaces = await loadUserWorkspaces(user);
  if (workspaces.length === 0) redirect("/app/setup");

  return (
    <WorkspaceFoundationConsole
      workspaces={workspaces}
      initialView="focus"
      viewer={{ fullName: user.fullName, email: user.email }}
    />
  );
}
