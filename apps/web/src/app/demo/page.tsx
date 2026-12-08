import type { Metadata } from "next";
import { WorkspaceFoundationConsole } from "../../components/WorkspaceFoundationConsole";
import { loadSeededWorkspaces } from "../../lib/loadWorkspaces";

export const metadata: Metadata = { title: "Demo | CeCortex" };

/** The public demo: two sample workspaces held in memory. No account, and nothing here is a real business's data. */
export default async function DemoPage() {
  const workspaces = await loadSeededWorkspaces();
  return <WorkspaceFoundationConsole workspaces={workspaces} initialView="focus" />;
}
