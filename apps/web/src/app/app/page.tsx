import { loadSeededWorkspaces } from "../../lib/loadWorkspaces";
import { WorkspaceFoundationConsole } from "../../components/WorkspaceFoundationConsole";

export default async function LiveAssistantPage() {
  const workspaces = await loadSeededWorkspaces();
  return <WorkspaceFoundationConsole workspaces={workspaces} initialView="focus" />;
}
