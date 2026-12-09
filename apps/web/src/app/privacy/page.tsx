import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_CONTACT, LegalPage } from "../../components/legal/LegalPage";

export const metadata: Metadata = { title: "Privacy policy | CeCortex" };

/** What CeCortex collects, why, who processes it, and how to have it deleted. */
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        CeCortex runs Cece, a voice assistant for businesses. This page explains what we collect when you use
        cecortex.vercel.app, what we use it for, and the choices you have.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <b>Your account:</b> your name, email address and, if you choose one, a username. If you sign in with Google
          or Facebook, we receive your name and email address from them. Passwords are stored only as a secure hash by
          our sign-in provider.
        </li>
        <li>
          <b>Your workspace:</b> your business name, what you tell us your business does, what you use Cece for, your
          role, and your settings such as her name, voice and look.
        </li>
        <li>
          <b>What you say to Cece:</b> the text of your requests and her replies, and the notes she saves when you ask
          her to remember something.
        </li>
        <li>
          <b>Your voice:</b> when you talk to Cece, short recordings of your speech are sent for transcription. We do
          not keep the recordings; we keep only the text.
        </li>
        <li>
          <b>Pages you link:</b> when you give Cece a web address, our server reads that public page so she can answer
          from it. We do not keep the page.
        </li>
        <li>
          <b>Your Google account or Facebook Page, if you connect them:</b> see &ldquo;Google account data&rdquo; and &ldquo;Facebook Page data&rdquo; below.
        </li>
        <li>
          <b>Usage:</b> how many replies, seconds of listening and characters of speech your workspace has used, so we
          can keep your credit balance and see what the service costs.
        </li>
      </ul>

      <h2>How we use it</h2>
      <p>
        To run Cece for your business: to answer you, remember what you ask her to, speak her replies, keep your
        workspace private to its members, keep your credit balance, and keep the service secure. We do not sell your
        information, and we do not use it for advertising.
      </p>

      <h2>Google account data</h2>
      <p>
        If you connect your Google account in Connections, Cece can read your Google Calendar events and your Gmail
        messages when you ask her about your schedule or email, add a calendar event when you press Add on its card,
        save an email draft to Gmail, and send an email you asked for when you press Send. If you turn it on in
        Connections, she can send emails, add events or save drafts without the press, after a ten-second countdown
        you can stop; she never does that for something suggested by an email or page she read. She never deletes
        anything. We ask Google for these permissions: view and edit events on your calendars, read your email,
        manage drafts, and send email.
      </p>
      <ul>
        <li>
          We use Google data only to answer you and to do what you approve, at the moment you ask. We do not store your
          emails or events; only the access token Google gives us is stored, encrypted.
        </li>
        <li>
          To answer, the parts Cece reads are sent to OpenAI under an account that does not share data with OpenAI for
          training. Google data is never used to train or improve AI models, ours or anyone else&apos;s.
        </li>
        <li>We do not sell Google data, use it for advertising, or let people read it except you.</li>
        <li>
          You can disconnect at any time in Connections, which also revokes our access at Google, or remove CeCortex
          at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.
        </li>
      </ul>
      <p>
        CeCortex&apos;s use and transfer of information received from Google APIs adheres to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2>Facebook Page data</h2>
      <p>
        If you connect a Facebook Page in Connections, Cece can read that Page&apos;s posts, their reactions, comments,
        shares and view counts when you ask how a post did. She cannot post, reply or message on Facebook. We ask Meta
        for these permissions: list your Pages, read their posts and engagement, read comments on them, and read their
        insights.
      </p>
      <ul>
        <li>
          We use Page data only to answer you at the moment you ask. We store the Page&apos;s name and the access token
          Meta gives us, encrypted; we do not store posts or comments.
        </li>
        <li>
          The parts Cece reads are sent to OpenAI under an account that does not share data with OpenAI for training.
        </li>
        <li>
          You can disconnect at any time in Connections, which also removes our permissions at Facebook, or remove
          CeCortex in Facebook under Settings, then Business integrations. See the{" "}
          <Link href="/data-deletion">data deletion page</Link> to have everything deleted.
        </li>
      </ul>

      <h2>Who processes it for us</h2>
      <ul>
        <li>Supabase stores accounts, workspaces, notes and usage, in Singapore.</li>
        <li>Vercel hosts the website and the server code that runs Cece.</li>
        <li>OpenAI writes Cece&apos;s replies, and may transcribe speech.</li>
        <li>Microsoft speaks replies when a free voice is used: the reply text is sent to its speech service.</li>
        <li>ElevenLabs may transcribe speech and speak replies, depending on your voice and listening settings.</li>
        <li>Google and Facebook, only if you choose to sign in with them or connect them.</li>
        <li>
          Your browser&apos;s own speech recognition, when Credit saver is on. Some browsers (for example Chrome) send that
          audio to their maker&apos;s servers to turn it into text; on-device recognition keeps it on your device.
        </li>
      </ul>
      <p>These providers process the information only to provide their service to us.</p>

      <h2>Cookies and storage</h2>
      <p>
        We use cookies only to keep you signed in. Your browser also remembers a few display choices, such as Cece&apos;s
        look on the homepage. We use no advertising or tracking cookies.
      </p>

      <h2>How long we keep it</h2>
      <p>
        For as long as your account exists. You can ask Cece to forget any note at any time. When you delete your
        account, we delete your account, workspace and notes; usage records may be kept for up to 12 months for
        billing and security.
      </p>

      <h2>Your choices</h2>
      <p>
        You can see and change your notes and settings in the app. To get a copy of your data, correct it, or delete
        your account, email <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a> or follow the steps on the{" "}
        <Link href="/data-deletion">data deletion page</Link>. We answer within 30 days.
      </p>

      <h2>Children</h2>
      <p>CeCortex is for businesses and is not meant for anyone under 18.</p>

      <h2>Changes</h2>
      <p>If we change this policy, we update the date above and, for important changes, tell account holders by email.</p>
    </LegalPage>
  );
}
