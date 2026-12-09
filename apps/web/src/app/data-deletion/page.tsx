import type { Metadata } from "next";
import { LEGAL_CONTACT, LegalPage } from "../../components/legal/LegalPage";

export const metadata: Metadata = { title: "Delete your data | CeCortex" };

/** How to have an account and its data deleted. Facebook Login requires a page like this. */
export default function DataDeletionPage() {
  const subject = encodeURIComponent("Delete my CeCortex account");
  return (
    <LegalPage title="Delete your data">
      <p>You can have your CeCortex account and everything in it deleted at any time.</p>

      <h2>Delete single notes</h2>
      <p>
        In the app, open Memory and remove a note, or tell Cece &ldquo;forget&rdquo; and what to forget. It is deleted
        at once.
      </p>

      <h2>Delete your whole account</h2>
      <ul>
        <li>
          Email <a href={`mailto:${LEGAL_CONTACT}?subject=${subject}`}>{LEGAL_CONTACT}</a> from the address you sign in
          with, with the subject &ldquo;Delete my CeCortex account&rdquo;.
        </li>
        <li>We confirm the request by replying to that address.</li>
        <li>
          Within 30 days we delete your account, your workspace, its settings and its notes. If you signed in with
          Facebook or Google, this also removes everything we received from them.
        </li>
      </ul>
      <p>
        Usage records may be kept for up to 12 months for billing and security, without the content of your requests.
      </p>
    </LegalPage>
  );
}
