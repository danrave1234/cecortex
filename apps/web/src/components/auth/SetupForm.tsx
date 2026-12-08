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
