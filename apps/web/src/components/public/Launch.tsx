import { CONTACT, requestCredits, TOP_UPS } from "../../lib/creditTopUps";
import { launchPages, publicSchema, starterCredits, type LaunchSlug, type PublicSlug } from "../../lib/publicSite";
import { SIGN_UP_PATH } from "../../lib/signInSteps";
import { WorkspaceBrand } from "../WorkspaceBrand";
import { lessons } from "./LaunchContent";
import "./launch.css";

export function PublicSchema({ slug }: { slug: PublicSlug }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(publicSchema(slug)).replace(/</g, "\\u003c") }}
    />
  );
}

function PageLinks({ links }: { links: LaunchSlug[] }) {
  return (
    <div className="launch-links">
      {links.map((slug) => (
        <a key={slug} href={"/" + slug}>
          {launchPages[slug].label}
        </a>
      ))}
    </div>
  );
}

export function Directory() {
  return (
    <nav aria-label="Explore CeCortex" className="launch-index">
      <div>
        <h2>Explore Cece</h2>
        <PageLinks
          links={["ai-business-assistant", "customer-memory", "voice-assistant", "ai-assistant-philippines"]}
        />
      </div>
      <div>
        <h2>By business</h2>
        <PageLinks links={["for-online-sellers", "for-freelancers", "for-salons", "for-catering"]} />
      </div>
      <div>
        <h2>Getting started</h2>
        <PageLinks links={["guides", "pricing"]} />
        <a href={SIGN_UP_PATH}>Create an account</a>
      </div>
    </nav>
  );
}

const examples = {
  shop: {
    label: "Online shop",
    saved: "Sale items can be returned for store credit within 14 days of delivery.",
    question: "Can a buyer return a sale item after ten days?",
    answer: "Yes, if it’s been ten days since delivery. Your policy offers store credit.",
    draft:
      "Thanks for checking. Could you confirm the delivery date? We offer store credit for sale items returned within 14 days of delivery.",
    status: "Draft only. No message sent or refund issued.",
  },
  salon: {
    label: "Salon",
    saved: "Mia Santos prefers Saturday mornings with Jo.",
    question: "When does Mia Santos like to come in?",
    answer: "Mia prefers Saturday mornings with Jo. I’d check Jo’s calendar first.",
    draft: "Hi Mia, would you like me to check Saturday morning availability with Jo for you?",
    status: "Draft only. No message sent or appointment booked.",
  },
};

export function Walkthrough({ salon = false }: { salon?: boolean }) {
  return (
    <section className="launch-demo" id="examples" aria-labelledby="demo-title">
      <div className="launch-inner">
        <h2 id="demo-title">Try an example</h2>
        <p>Practice with fictional details. No live AI or credits used.</p>
        <fieldset>
          <legend>Choose a business</legend>
          <input type="radio" name="scene" id="scene-shop" defaultChecked={!salon} />
          <label htmlFor="scene-shop">Online shop</label>
          <input type="radio" name="scene" id="scene-salon" defaultChecked={salon} />
          <label htmlFor="scene-salon">Salon</label>
          {(["shop", "salon"] as const).map((key) => {
            const example = examples[key];
            return (
              <article key={key} className={"launch-scene scene-" + key} aria-label={example.label + " walkthrough"}>
                <div className="launch-script">
                  <h3>Saved in this example</h3>
                  <p>{example.saved}</p>
                  <h3>You ask</h3>
                  <p>{example.question}</p>
                </div>
                <div className="launch-answer">
                  <img src="/brand/cecortex-logo.svg" width={108} height={108} alt="Cece" />
                  <blockquote>“{example.answer}”</blockquote>
                  <details>
                    <summary>Review the draft</summary>
                    <p>{example.draft}</p>
                    <strong>{example.status}</strong>
                  </details>
                </div>
              </article>
            );
          })}
        </fieldset>
        <div className="launch-actions">
          <a href={SIGN_UP_PATH} className="launch-primary">
            Start free
          </a>
          <a href="/pricing">How credits work</a>
        </div>
      </div>
    </section>
  );
}

function TopUps() {
  return (
    <section className="launch-topups">
      <h2>Request a top-up</h2>
      <p>
        Choose an amount to open an email request. We add credits manually after payment is confirmed. Opening the email
        won’t charge you.
      </p>
      <ul>
        {TOP_UPS.map((amount) => {
          const formatted = amount.toLocaleString("en-PH");
          return (
            <li key={amount}>
              <a href={requestCredits(amount)}>
                <span>₱{formatted}</span>
                <span>{formatted} credits</span>
                <span>Request by email</span>
              </a>
            </li>
          );
        })}
      </ul>
      <p>
        Prefer to write it yourself? Email <a href={"mailto:" + CONTACT}>{CONTACT}</a> with your workspace name and the
        amount.
      </p>
    </section>
  );
}

export function LaunchPage({ slug }: { slug: LaunchSlug }) {
  const lesson = lessons[slug];
  const walkthrough = ["for-salons", "for-online-sellers", "ai-business-assistant", "guides"].includes(slug);
  return (
    <div className="launch" data-page={slug}>
      <PublicSchema slug={slug} />
      <a className="launch-skip" href="#main">
        Skip to content
      </a>
      <header className="launch-head">
        <a className="launch-logo" href="/" aria-label="CeCortex home">
          <WorkspaceBrand />
        </a>
        <nav aria-label="Main">
          <a aria-current={slug === "guides" ? "page" : undefined} href="/guides">
            Guides
          </a>
          <a aria-current={slug === "pricing" ? "page" : undefined} href="/pricing">
            Pricing
          </a>
          <a href="/login">Sign in</a>
        </nav>
      </header>
      <main id="main">
        <div className="launch-inner">
          <header className="launch-intro">
            <p className="launch-tag">{launchPages[slug].label}</p>
            <h1>
              {lesson.title[0]} <em>{lesson.title[1]}</em>
            </h1>
            <p>{lesson.intro}</p>
            <div className="launch-actions">
              <a className="launch-primary" href={SIGN_UP_PATH}>
                Start free
              </a>
              {walkthrough ? (
                <a href="#examples">Try an example</a>
              ) : slug === "pricing" ? (
                <a href="#usage">How credits work</a>
              ) : (
                <a href="/pricing">See pricing</a>
              )}
            </div>
          </header>
          {lesson.prompt && (
            <aside className="launch-prompt">
              <p className="launch-tag">Example prompt</p>
              <blockquote>“{lesson.prompt}”</blockquote>
            </aside>
          )}
          {slug === "pricing" && <TopUps />}
          <section
            className="launch-lessons"
            id="usage"
            aria-label={slug === "pricing" ? "What uses credits" : "Practical steps"}
          >
            {lesson.steps.map(([title, body], index) => (
              <div key={title}>
                <h2>
                  {slug === "guides" && <span>Guide {index + 1}</span>}
                  {title}
                </h2>
                <p>{body}</p>
              </div>
            ))}
          </section>
        </div>
        {walkthrough && <Walkthrough salon={slug === "for-salons"} />}
        <div className="launch-inner">
          {!walkthrough && (
            <div className="launch-actions">
              <a className="launch-primary" href={SIGN_UP_PATH}>
                Create an account
              </a>
              <span>{starterCredits} free starter credits</span>
            </div>
          )}
          <nav className="launch-more" aria-label="Related topics">
            <h2>Keep exploring</h2>
            <PageLinks links={lesson.related} />
          </nav>
        </div>
      </main>
      <footer className="launch-head">
        <a href="/">CeCortex</a>
        <nav aria-label="Policies">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href="/data-deletion">Delete data</a>
        </nav>
      </footer>
    </div>
  );
}
