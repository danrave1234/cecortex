import type { Viewport } from "next";
import { CeceMobileApp } from "../../components/mobile/CeceMobileApp";
import { loadSeededWorkspaces } from "../../lib/loadWorkspaces";

// Draw under notches and gesture bars; the screen pads itself with the safe-area insets.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#000000",
  colorScheme: "dark",
};

/** Cece's phone screen: what the Android and iOS apps open, and /mobile in a phone browser. */
export default async function MobilePage() {
  const workspaces = await loadSeededWorkspaces();
  return <CeceMobileApp workspaces={workspaces} />;
}
