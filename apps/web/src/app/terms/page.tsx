import { publicMetadata } from "../../lib/publicSite";
import Link from "next/link";
import { LEGAL_CONTACT, LegalPage } from "../../components/legal/LegalPage";

export const metadata = publicMetadata("terms");

/** The rules for using CeCortex, written plainly. */
export default function TermsPage() {
  return (
    <LegalPage title="Terms of service">
      <p>
        These terms apply when you use CeCortex and Cece, its voice assistant. By creating an account you agree to
        them. If you use CeCortex for a business, you agree to them for that business.
      </p>

      <h2>Your account</h2>
      <p>
        Give accurate details, keep your password to yourself, and tell us if you think someone else has used your
        account. You are responsible for what happens in your workspace.
      </p>

      <h2>Credits and payment</h2>
      <p>
        Every new workspace starts with 25 free credits. One credit is one peso of usage: replies, the premium voice
        and listening use credits at their cost to us plus our margin, and free voices use none. When credits run
        out, Cece pauses until more are added. Credits are bought in advance; for now you request them by email and
        we add them once paid. There is no subscription. Prices can change; we tell you before a change applies to
        you.
      </p>

      <h2>Using Cece well</h2>
      <ul>
        <li>Cece answers from what your business tells her. She can be wrong. Check anything important before you rely on it.</li>
        <li>
          With Google connected, Cece can save drafts, send email and add calendar events at your request.
          Review each action before you approve it. If you enable automatic actions, drafts can save immediately.
          You have ten seconds to cancel an automatic send or calendar addition.
        </li>
        <li>
          Do not use CeCortex for anything unlawful, to harass anyone, to collect other people&apos;s data without
          permission, or to try to break or overload the service.
        </li>
        <li>Do not give Cece passwords, card numbers or other secrets; she removes ones she recognises.</li>
      </ul>

      <h2>Your content</h2>
      <p>
        What you put into your workspace stays yours. You allow us to store and process it only to run Cece for you,
        as described in the <Link href="/privacy">privacy policy</Link>.
      </p>

      <h2>Availability</h2>
      <p>
        We work to keep CeCortex running, but it may sometimes be unavailable or change. Features marked coming soon are
        not available yet.
      </p>

      <h2>Ending</h2>
      <p>
        You can stop using CeCortex and ask us to delete your account at any time. We may suspend an account that
        breaks these terms, and we tell you why when we can.
      </p>

      <h2>Liability</h2>
      <p>
        CeCortex is provided as it is. As far as the law allows, we are not liable for indirect losses, or for more
        than you paid us in the 12 months before a claim.
      </p>

      <h2>Contact</h2>
      <p>
        Write to <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a> with any question about these terms.
      </p>
    </LegalPage>
  );
}
