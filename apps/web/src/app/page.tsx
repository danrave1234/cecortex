import { CeCortexLandingPage } from "../components/CeCortexLandingPage";
import { Directory, PublicSchema, Walkthrough } from "../components/public/Launch";
import { publicMetadata, starterCredits } from "../lib/publicSite";

export const metadata = publicMetadata("");

export default function HomePage() {
  return (
    <>
      <PublicSchema slug="" />
      <CeCortexLandingPage starterCredits={starterCredits} walkthrough={<Walkthrough />} directory={<Directory />} />
    </>
  );
}
