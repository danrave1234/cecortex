"use client";

import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "@cecortex/domain";
import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import type { AccountProfile } from "../../../lib/accountProfile";
import { updateProfileAction } from "./profileActions";
import { requestPasswordCode, saveAccountPassword, type PasswordResult } from "./passwordActions";

type Message = { error?: string; success?: string };
const RETRY = { error: "We couldn’t confirm the change. Reload this page and try again." };

function Feedback({ message }: { message: Message }) {
  return (
    <div className="account-feedback" aria-live="polite" aria-atomic="true">
      {message.error ? <p className="account-error" role="alert">{message.error}</p> : message.success}
    </div>
  );
}

function ProfileForm({ profile }: { profile: AccountProfile }) {
  const [name, setName] = useState(profile.fullName);
  const [username, setUsername] = useState(profile.username);
  const [message, setMessage] = useState<Message>({});
  const [pending, start] = useTransition();

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    start(async () => {
      try {
        const result = await updateProfileAction({}, form);
        if (result.success) {
          setName(result.fullName ?? name);
          setUsername(result.username ?? username);
        }
        setMessage(result);
      } catch {
        setMessage(RETRY);
      }
    });
  }

  return (
    <section aria-labelledby="profile-title" className="account-section">
      <h2 id="profile-title">Profile</h2>
      {profile.profileUnavailable ? (
        <p className="account-help" role="alert">We couldn’t load your profile. <a href="/app/account">Try again</a></p>
      ) : (
        <form method="post" onSubmit={save} onChange={() => setMessage({})} aria-busy={pending}>
          <input type="hidden" name="accountId" value={profile.id} />
          <div className="account-fields">
            <div className="auth-field">
              <label htmlFor="account-name">Display name</label>
              <input id="account-name" type="text" name="fullName" value={name} required maxLength={120}
                autoComplete="name" readOnly={pending} onChange={(e) => setName(e.target.value)} />
              <small>What Cece calls you.</small>
            </div>
            <div className="auth-field">
              <label htmlFor="account-username">Username <span>(optional)</span></label>
              <input id="account-username" type="text" name="username" value={username}
                minLength={3} maxLength={30} autoComplete="username" autoCapitalize="none"
                spellCheck={false} readOnly={pending} aria-describedby="username-help"
                onChange={(e) => setUsername(e.target.value)} />
              <small id="username-help">3–30 letters, numbers, dots or underscores.</small>
            </div>
          </div>
          <div className="account-actions">
            <button className="auth-pill auth-primary" type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save profile"}
            </button>
            <Feedback message={message} />
          </div>
        </form>
      )}
    </section>
  );
}

function SecretField({ name, label, pending }: { name: string; label: string; pending: boolean }) {
  const [shown, setShown] = useState(false);
  const current = name === "currentPassword";
  const id = "account-" + name;
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="auth-input-wrap">
        <input id={id} name={name} type={shown ? "text" : "password"} required readOnly={pending}
          minLength={current ? undefined : PASSWORD_MIN_LENGTH} maxLength={current ? 200 : PASSWORD_MAX_LENGTH}
          autoComplete={current ? "current-password" : "new-password"} />
        <button type="button" className="auth-reveal" aria-controls={id} aria-pressed={shown}
          aria-label={(shown ? "Hide " : "Show ") + label.toLowerCase()} onClick={() => setShown(!shown)}>
          {shown ? "Hide" : "Show"}
        </button>
      </div>
    </div>
  );
}

function PasswordForm({ profile }: { profile: AccountProfile }) {
  const [result, setResult] = useState<PasswordResult>({});
  const [needCode, setNeedCode] = useState(false);
  const [needCurrent, setNeedCurrent] = useState(false);
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();
  const [sending, send] = useTransition();
  const [revision, setRevision] = useState(0);
  const google = profile.providers.includes("google");
  const canSave = profile.email && profile.emailConfirmed;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    start(async () => {
      try {
        const response = await saveAccountPassword(form);
        if (response.needCode) setNeedCode(true);
        if (response.needCurrent) setNeedCurrent(true);
        if (response.success) {
          setNeedCode(false);
          setNeedCurrent(false);
          setSent(false);
          // Discard both password fields and their visibility toggles after saving.
          setRevision((value) => value + 1);
        }
        setResult(response);
      } catch {
        setResult(RETRY);
      }
    });
  }

  function requestCode() {
    send(async () => {
      try {
        const response = await requestPasswordCode(profile.id);
        if (response.success) setSent(true);
        setResult(response);
      } catch {
        setResult({ error: "We couldn’t confirm the code was sent. Check your inbox." });
      }
    });
  }

  return (
    <section aria-labelledby="password-title" className="account-section">
      <h2 id="password-title">CeCortex password</h2>
      {canSave ? (
        <>
          <p className="account-help">
            Set or change the password you use with your email.
            {google && " You can still sign in with Google. Your Google password stays the same."}
          </p>
          <form method="post" onSubmit={save} aria-busy={pending || sending}
            onChange={() => { if (result.error || result.success) setResult({}); }}>
            <input type="hidden" name="accountId" value={profile.id} />
            <input type="hidden" name="email" value={profile.email} autoComplete="username" />
            {needCurrent && <SecretField name="currentPassword" label="Current CeCortex password" pending={pending} />}
            <div className="account-fields" key={revision}>
              <SecretField name="password" label="New password" pending={pending} />
              <SecretField name="confirm" label="Confirm password" pending={pending} />
            </div>
            <p className="account-hint">Use at least {PASSWORD_MIN_LENGTH} characters.</p>
            {needCode && (
              <div className="auth-field account-code">
                <label htmlFor="account-code">Email verification code</label>
                <div>
                  <input id="account-code" type="text" name="nonce" inputMode="numeric" required
                    autoComplete="one-time-code" maxLength={12} readOnly={pending || sending} />
                  <button type="button" onClick={requestCode} disabled={sending || pending}>
                    {sending ? "Sending…" : sent ? "Resend code" : "Send code"}
                  </button>
                </div>
              </div>
            )}
            <div className="account-actions">
              <button className="auth-pill auth-primary" type="submit" disabled={pending || sending}>
                {pending ? "Saving…" : "Save password"}
              </button>
              <Feedback message={result} />
            </div>
            {result.expired ? <a className="account-reset" href="/app/account">Reload Account</a> :
              <Link className="account-reset" href="/login?mode=forgot">Reset password by email</Link>}
          </form>
        </>
      ) : (
        <p className="account-help">Confirm your email before setting a password.</p>
      )}
    </section>
  );
}

export function AccountForms({ profile }: { profile: AccountProfile }) {
  return (
    <div className="account-page">
      <h1 className="auth-serif">Your account</h1>
      <p className="account-email">{profile.email}</p>
      <ProfileForm profile={profile} />
      <PasswordForm profile={profile} />
    </div>
  );
}
