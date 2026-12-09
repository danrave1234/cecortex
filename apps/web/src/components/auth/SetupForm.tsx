"use client";

import { useActionState, useEffect, useState } from "react";
import { createWorkspaceAction, type SetupFormState } from "../../app/app/setup/actions";

const INITIAL: SetupFormState = { error: null };

export function SetupForm() {
  const [state, action, pending] = useActionState(createWorkspaceAction, INITIAL);
  // Read in the browser after mount, so the server and the first client render agree.
  const [timezone, setTimezone] = useState("UTC");
  useEffect(() => {
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  }, []);

  return (
    <form className="auth-form" action={action}>
      <div className="auth-field">
        <label htmlFor="setup-name">Business name</label>
        <input id="setup-name" name="name" type="text" required maxLength={120} autoComplete="organization" placeholder="Northwind Dental" />
      </div>

      <div className="auth-field">
        <label htmlFor="setup-assistant">What should your assistant be called?</label>
        <input id="setup-assistant" name="assistantName" type="text" maxLength={60} defaultValue="Cece" autoComplete="off" />
        <small>You can change this later.</small>
      </div>

      <div className="auth-field">
        <label htmlFor="setup-role">Your role</label>
        <input id="setup-role" name="role" type="text" maxLength={120} autoComplete="organization-title" placeholder="Owner" />
      </div>

      <div className="auth-field">
        <label htmlFor="setup-business">What does your business do?</label>
        <textarea
          id="setup-business"
          name="businessProfile"
          rows={4}
          maxLength={4000}
          placeholder="What you sell or offer, where you are, your hours, prices and policies. Cece answers from this."
        />
      </div>

      <div className="auth-field">
        <label htmlFor="setup-purpose">What will you use Cece for?</label>
        <textarea
          id="setup-purpose"
          name="assistantPurpose"
          rows={3}
          maxLength={2000}
          placeholder="For example: remember customer details, answer questions about our services, keep notes."
        />
        <small>You can change both later in settings.</small>
      </div>

      <fieldset className="auth-field auth-choice">
        <legend>Who will use it?</legend>
        <label>
          <input type="radio" name="size" value="solo" defaultChecked />
          <span>Just me</span>
        </label>
        <label>
          <input type="radio" name="size" value="team" />
          <span>My team</span>
        </label>
      </fieldset>

      <input type="hidden" name="timezone" value={timezone} />

      {state.error ? (
        <p className="auth-error" role="alert">
          {state.error}
        </p>
      ) : null}

      <button type="submit" className="auth-pill auth-primary" disabled={pending}>
        {pending ? "Creating your workspace" : "Create workspace"}
      </button>
    </form>
  );
}
