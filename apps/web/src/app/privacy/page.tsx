import { publicMetadata } from "../../lib/publicSite";
import Link from "next/link";
import { LEGAL_CONTACT, LegalPage } from "../../components/legal/LegalPage";

export const metadata = publicMetadata("privacy");

/** What CeCortex collects, why, who processes it, and how to have it deleted. */
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        CeCortex runs Cece, a voice assistant for businesses. This page explains what we collect when you use
        Cece, how we use that information, and the choices you have.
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
          We process the text of your requests and Cece&apos;s replies. Details saved in client memory are
          available to members of your workspace who have permission to read them.
        </li>
        <li>
          <b>Lead tracking:</b> the import preview runs in your browser. Saving a lead stores its contact details,
          source, campaign, property, budget, stage, follow-up date and notes in encrypted records. Workspace owners
          with memory management access can review or delete them in Leads. The lead tool prepares drafts locally;
          it does not automatically message contacts or include these records in chat. Deleting a record removes
          its opt-out flag, so check your own suppression list before importing again.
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
          If you enable calls from Cece, we register your phone with a push token. We store call details,
          including the opening message and whether you answered, so the app can connect you to Cece.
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
        save an email draft to Gmail, and send an email you asked for when you press Send.
        In Connections, you can choose which actions Cece may take automatically. You have ten seconds to cancel
        an automatic send or calendar addition. Automatic drafts can save immediately.
        We ask Google for permission to view and edit calendar events, read email, manage drafts and send email.
      </p>
      <ul>
        <li>
          We use Google data to answer your questions and carry out approved actions. We store connection tokens
          encrypted. For actions we keep the workspace and user IDs, action type, a fingerprint of the details,
          timing, approval mode, status and Google confirmation ID when available. This record helps prevent
          duplicate actions. It does not contain the email body, recipient list or event description.
        </li>
        <li>
          To answer questions about your Google account, Cece sends relevant details to OpenAI using a
          separate API key for connected accounts. We require model training to be disabled for this data.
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
        shares and view counts when you ask how a post did. We request permission to list your Pages and read
        posts, engagement, comments and insights.
      </p>
      <p>
        If you also connect a Page inbox, Cece can read recent Messenger conversations, including names,
        message text and timestamps, to answer questions or draft replies. Meta asks for Page messaging and
        metadata management permissions for this access. Cece does not send replies, publish posts or
        read your personal Messenger inbox.
      </p>
      <ul>
        <li>
          We use Page data only to answer you at the moment you ask. We store the Page&apos;s name and the access token
          Meta gives us, encrypted; we do not store posts or comments.
        </li>
        <li>
          Cece sends relevant Page content to OpenAI using a separate API key for connected accounts.
          We require model training to be disabled for this data.
        </li>
        <li>
          You can disconnect at any time in Connections, which also removes our permissions at Facebook, or remove
          CeCortex in Facebook under Settings, then Business integrations. See the{" "}
          <Link href="/data-deletion">data deletion page</Link> to have everything deleted.
        </li>
      </ul>

      <h2 id="ai-processing">Who processes your information</h2>
      <ul>
        <li>Supabase stores accounts, workspaces, notes and usage, in Singapore.</li>
        <li>Vercel hosts the website and the server code that runs Cece.</li>
        <li>OpenAI writes Cece&apos;s replies, and may transcribe speech.</li>
        <li>Microsoft speaks replies when a free voice is used: the reply text is sent to its speech service.</li>
        <li>ElevenLabs may transcribe speech and speak replies, depending on your voice and listening settings.</li>
        <li>Google and Facebook handle sign-in and account connections when you choose those options.</li>
        <li>For incoming calls, Firebase Cloud Messaging delivers alerts on Android and Apple delivers alerts on iPhone.</li>
        <li>
          Your browser&apos;s own speech recognition, when Credit saver is on. Some browsers (for example Chrome) send that
          audio to their maker&apos;s servers to turn it into text; on-device recognition keeps it on your device.
        </li>
      </ul>
      <p>
        When sharing is enabled for an OpenAI project, OpenAI may use requests and replies to improve and train
        its models. A request can include conversation history and relevant saved details. Please leave out
        confidential information. Read about{" "}
        <a href="https://help.openai.com/en/articles/10306912-sharing-feedback-evaluation-and-fine-tuning-data-and-api-inputs-and-outputs-with-openai">
          OpenAI&apos;s data sharing settings
        </a>.
      </p>

      <h2>Cookies and storage</h2>
      <p>
        We use cookies to keep you signed in. When you register a phone for calls, a cookie identifies that
        installation so signing out can stop calls on that phone. Your browser also remembers display choices, such as Cece&apos;s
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
