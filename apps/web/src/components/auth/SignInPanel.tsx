"use client";

import { parseSignInIdentifier, PASSWORD_MIN_LENGTH } from "@cecortex/domain";
import { useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import {
  requestPasswordResetAction,
  resendConfirmationAction,
  signInWithPasswordAction,
  signUpAction,
  type PasswordFormState,
} from "../../app/login/actions";
import { CeceLook } from "../CeceLook";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";
import type { AuthProvider } from "../../lib/supabase/config";

const PROVIDER_LABEL: Record<AuthProvider, string> = {
  google: "Continue with Google",
  facebook: "Continue with Facebook",
};

function ProviderMark({ provider }: { provider: AuthProvider }) {
  if (provider === "facebook") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
        <path d="M13.5 21v-8h2.7l.4-3.1h-3.1V7.9c0-.9.3-1.5 1.6-1.5h1.6V3.6c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.4H7.8V13h2.7v8h3Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M21.6 12.2c0-.7-.1-1.3-.2-1.9H12v3.7h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z" />
      <path d="M12 22c2.7 0 5-.9 6.6-2.5l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z" opacity=".75" />
      <path d="M6.4 13.9a6 6 0 0 1 0-3.8V7.5H3.1a10 10 0 0 0 0 9l3.3-2.6Z" opacity=".55" />
      <path d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.5l3.3 2.6C7.2 7.8 9.4 6 12 6Z" opacity=".9" />
    </svg>
  );
}

const ERROR_TEXT: Record<string, string> = {
  phone: "This phone may still ring. Sign in again and turn off “Ring this phone” in Calls.",
  callback: "The sign-in could not be completed. Please try again.",
  cancelled: "Sign-in was cancelled.",
  reset: "That reset link has expired or was already used. Ask for a new one.",
  link: "That email link has expired or was already used. Sign in, or ask for a new one.",
};

const INITIAL: PasswordFormState = { error: null };

/** Which screen is showing: the account name, then the password (as Google does), or a new account. */
type Step = "identifier" | "password" | "create" | "forgot" | "confirm";

const HEADINGS: Record<Step, [string, string]> = {
  identifier: ["Welcome back.", "Cece is waiting."],
  password: ["Welcome back.", "And your password."],
  create: ["Meet Cece.", "Create an account with 25 free credits."],
  forgot: ["Reset your", "password."],
  confirm: ["Confirm your", "email address."],
};

function PasswordField({
  id,
  autoComplete,
  autoFocus,
  minLength,
}: {
  id: string;
  autoComplete: "current-password" | "new-password";
  autoFocus?: boolean;
  minLength?: number;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="auth-input-wrap">
      <input
        id={id}
        name="password"
        type={shown ? "text" : "password"}
        required
        minLength={minLength}
        aria-describedby={minLength ? `${id}-hint` : undefined}
        maxLength={200}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
      />
      <button
        type="button"
        className="auth-reveal"
        onClick={() => setShown((value) => !value)}
        aria-pressed={shown}
        aria-label={shown ? "Hide password" : "Show password"}
        aria-controls={id}
      >
        {shown ? "Hide" : "Show"}
      </button>
    </div>
  );
}

function EmailLinkForm({ next, identifier, confirm, expired }: {
  next: string;
  identifier: string;
  confirm: boolean;
  expired: boolean;
}) {
  const [value, setValue] = useState(identifier);
  const [result, submit, pending] = useActionState(
    confirm ? resendConfirmationAction : requestPasswordResetAction,
    INITIAL,
  );
  return (
    <form className="auth-form auth-step" action={submit}>
      <input type="hidden" name="next" value={next} />
      <div className="auth-field">
        <label htmlFor="link-identifier">Email or username</label>
        <input
          id="link-identifier"
          name="identifier"
          type="text"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoFocus={!identifier}
        />
        <small>
          {confirm
            ? "For a new account, open the latest confirmation link in this browser. Check your spam folder if it’s missing."
            : "Open the link in this browser to choose a new password."}
        </small>
      </div>
      {expired && !pending && !result.error && !result.notice ? (
        <p className="auth-error" role="alert">{confirm ? ERROR_TEXT.link : ERROR_TEXT.reset}</p>
      ) : null}
      {result.error ? <p className="auth-error" role="alert">{result.error}</p> : null}
      {result.notice ? <p className="auth-success" role="status">{result.notice}</p> : null}
      <button type="submit" className="auth-pill auth-primary" disabled={pending}>
        {pending ? "Sending the link" : confirm ? "Resend confirmation" : "Send reset link"}
      </button>
    </form>
  );
}

export function SignInPanel({
  initialStep,
  providers,
  next,
  errorCode,
}: {
  initialStep: Step;
  providers: AuthProvider[];
  next: string;
  errorCode: string | null;
}) {
  const [step, setStep] = useState<Step>(initialStep);
  const [signupEmail, setSignupEmail] = useState("");
  const [signupUsername, setSignupUsername] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [identifierError, setIdentifierError] = useState<string | null>(null);
  const [oauthPending, setOauthPending] = useState<AuthProvider | null>(null);
  const [oauthError, setOauthError] = useState<string | null>(
    errorCode && errorCode !== "reset" && errorCode !== "link"
      ? (ERROR_TEXT[errorCode] ?? ERROR_TEXT.callback ?? null)
      : null,
  );
  const [signInState, signIn, signingIn] = useActionState(signInWithPasswordAction, INITIAL);
  const [signUpState, signUp, signingUp] = useActionState(signUpAction, INITIAL);
  useEffect(() => {
    if (signInState.confirmationFor) setStep("confirm");
  }, [signInState]);
  useEffect(() => {
    if (signUpState.confirmationFor) {
      setIdentifier(signUpState.confirmationFor);
      setStep("confirm");
    }
  }, [signUpState]);
  const identifierRef = useRef<HTMLInputElement | null>(null);

  // Going back to the first step puts the cursor where the person will type.
  useEffect(() => {
    if (step === "identifier") identifierRef.current?.focus();
  }, [step]);

  const busy = signingIn || signingUp || oauthPending !== null;

  function continueToPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Only the shape is checked here. Whether the account exists is never revealed before the
    // password is checked, so this step cannot be used to find out who has an account.
    if (!parseSignInIdentifier(identifier)) {
      setIdentifierError("Enter your email address or username.");
      return;
    }
    setIdentifierError(null);
    setStep("password");
  }

  async function signInWith(provider: AuthProvider) {
    const client = createSupabaseBrowserClient();
    if (!client) {
      setOauthError("That sign-in option is unavailable right now.");
      return;
    }
    setOauthPending(provider);
    setOauthError(null);
    // The provider sends the visitor back to this site's own callback, which finishes the sign-in on the server.
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error } = await client.auth.signInWithOAuth({ provider, options: { redirectTo } })
      .catch(() => ({ error: true }));
    if (error) {
      setOauthPending(null);
      setOauthError("That sign-in option is not available right now.");
    }
  }

  const [lead, follow] = HEADINGS[step];

  return (
    <div className="auth-panel" data-step={step}>
      <div className="auth-look">
        <CeceLook
          look="glyph"
          state={busy ? "thinking" : "idle"}
          primaryColor="#ffffff"
          accentColor="#8ffcff"
          size={step === "identifier" ? 156 : 96}
          greet
          ariaLabel="Cece"
        />
      </div>
      {step !== "create" && (
        <p className="auth-tag">{step === "forgot" ? "Reset password" : step === "confirm" ? "Check your inbox" : "Sign in"}</p>
      )}
      <h1 className="auth-title" key={`heading-${step}`}>
        <span className="auth-serif">{lead}</span>
        {step !== "create" && <span className="auth-fade">{follow}</span>}
      </h1>
      {step === "create" && <p className="auth-lede">{follow}</p>}

      {step === "identifier" ? (
        <form className="auth-form auth-step" onSubmit={continueToPassword} noValidate>
          <div className="auth-field">
            <label htmlFor="signin-identifier">Email or username</label>
            <input
              ref={identifierRef}
              id="signin-identifier"
              name="identifier"
              type="text"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={254}
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              aria-invalid={identifierError ? true : undefined}
              aria-describedby={identifierError ? "signin-identifier-error" : undefined}
            />
            {identifierError ? (
              <small id="signin-identifier-error" className="auth-field-error" role="alert">
                {identifierError}
              </small>
            ) : null}
          </div>
          <button type="submit" className="auth-pill auth-primary" disabled={busy}>
            Continue
          </button>
        </form>
      ) : null}

      {step === "password" ? (
        <form className="auth-form auth-step" action={signIn}>
          {/* The account name goes with the password, and password managers read it from here. */}
          <input type="hidden" name="identifier" value={identifier} />
          <input type="hidden" name="next" value={next} />
          <input className="auth-visually-hidden" type="text" name="username" autoComplete="username" value={identifier} readOnly tabIndex={-1} aria-hidden="true" />
          <button
            type="button"
            className="auth-chip"
            onClick={() => setStep("identifier")}
            aria-label={`Signing in as ${identifier}. Change account`}
          >
            <span className="auth-chip-name">{identifier}</span>
            <span className="auth-chip-change">Change</span>
          </button>
          <div className="auth-field">
            <label htmlFor="signin-password">Password</label>
            <PasswordField id="signin-password" autoComplete="current-password" autoFocus />
          </div>
          {signInState.error ? (
            <p className="auth-error" role="alert">
              {signInState.error}
            </p>
          ) : null}
          <button type="submit" className="auth-pill auth-primary" disabled={busy}>
            {signingIn ? "Signing in" : "Sign in"}
          </button>
          <button type="button" className="auth-text-button auth-forgot" onClick={() => setStep("forgot")}>
            Forgot password?
          </button>
        </form>
      ) : null}

      {step === "forgot" || step === "confirm" ? (
        <EmailLinkForm
          key={step}
          next={next}
          identifier={identifier}
          confirm={step === "confirm"}
          expired={step === "confirm" ? errorCode === "link" : errorCode === "reset"}
        />
      ) : null}

      {step === "create" ? (
        <form className="auth-form auth-step" action={signUp}>
          <input type="hidden" name="next" value={next} />
          <div className="auth-field">
            <label htmlFor="signup-email">Email</label>
            <input
              id="signup-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              autoFocus
              value={signupEmail}
              onChange={(event) => setSignupEmail(event.target.value)}
              readOnly={signingUp}
            />
          </div>
          <div className="auth-field">
            <label htmlFor="signup-username">Username</label>
            <input
              id="signup-username"
              value={signupUsername}
              onChange={(event) => setSignupUsername(event.target.value)}
              readOnly={signingUp}
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              minLength={3}
              maxLength={30}
              aria-describedby="signup-username-hint"
              pattern="[A-Za-z0-9_.]{3,30}"
            />
            <small id="signup-username-hint">3 to 30 letters, numbers, dots or underscores.</small>
          </div>
          <div className="auth-field">
            <label htmlFor="signup-password">Password</label>
            <PasswordField id="signup-password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} />
            <small id="signup-password-hint">At least {PASSWORD_MIN_LENGTH} characters.</small>
          </div>
          {signUpState.error ? (
            <p className="auth-error" role="alert">
              {signUpState.error}
            </p>
          ) : null}
          <p className="auth-fine">
            OpenAI may use conversations to improve its models when sharing is enabled.{" "}
            <a href="/privacy#ai-processing">How Cece handles your data</a>
          </p>
          <button type="submit" className="auth-pill auth-primary" disabled={busy}>
            {signingUp ? "Creating your account" : "Create account"}
          </button>
        </form>
      ) : null}

      {(step === "identifier" || step === "create") && providers.length > 0 ? (
        <>
          <p className="auth-divider">
            <span>or</span>
          </p>
          <div className="auth-actions">
            {providers.map((provider) => (
              <button
                key={provider}
                type="button"
                className="auth-pill"
                onClick={() => void signInWith(provider)}
                disabled={busy}
              >
                <ProviderMark provider={provider} />
                {oauthPending === provider ? "Opening sign-in" : PROVIDER_LABEL[provider]}
              </button>
            ))}
          </div>
        </>
      ) : null}

      {oauthError && (step === "identifier" || step === "create") ? (
        <p className="auth-error" role="alert">
          {oauthError}
        </p>
      ) : null}

      <p className="auth-fine">
        {step === "create" || step === "forgot" || step === "confirm" ? (
          <>
            {step === "forgot" ? "Remembered it?" : step === "confirm" ? "Already confirmed?" : "Already have an account?"}{" "}
            <button type="button" className="auth-text-button" onClick={() => setStep("identifier")}>
              Sign in
            </button>
          </>
        ) : (
          <>
            New here?{" "}
            <button type="button" className="auth-text-button" onClick={() => setStep("create")}>
              Create an account
            </button>
            {step === "identifier" ? (
              <> · <button type="button" className="auth-text-button" onClick={() => setStep("forgot")}>Forgot password?</button></>
            ) : null}
          </>
        )}
      </p>
      <p className="auth-fine">
        By continuing you agree to the <a href="/terms">terms</a> and the <a href="/privacy">privacy policy</a>.
      </p>
    </div>
  );
}
