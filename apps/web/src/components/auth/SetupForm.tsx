"use client";

import { useActionState, useEffect, useState } from "react";
import { createWorkspaceAction, type SetupFormState } from "../../app/app/setup/actions";

const INITIAL: SetupFormState = { error: null };

export function SetupForm() {
  const [state, action, pending] = useActionState(createWorkspaceAction, INITIAL);
  const [details, setDetails] = useState({
    name: "", assistantName: "Cece", role: "", businessProfile: "", assistantPurpose: "",
  });
  const [size, setSize] = useState("solo");
  const ready = Boolean(state.createdWorkspaceId);
  function field(name: keyof typeof details) {
    return {
      name,
      value: details[name],
      readOnly: pending,
      onChange: (event: { target: { value: string } }) => {
        setDetails({ ...details, [name]: event.target.value });
      },
    };
  }
  // Read in the browser after mount, so the server and the first client render agree.
  const [timezone, setTimezone] = useState("UTC");
  useEffect(() => {
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  }, []);

  return (
    <form className="auth-form" action={action}>
      {!ready ? (
        <>
          <div className="auth-field">
            <label htmlFor="setup-name">Business name</label>
            <input id="setup-name" {...field("name")} type="text" required maxLength={120} autoComplete="organization" placeholder="Northwind Dental" />
          </div>
          <div className="auth-field">
            <label htmlFor="setup-assistant">Assistant name</label>
            <input id="setup-assistant" {...field("assistantName")} type="text" maxLength={60} autoComplete="off" />
          </div>
          <fieldset className="auth-field auth-choice" disabled={pending}>
            <legend>Who will use it?</legend>
            <label>
              <input type="radio" name="size" value="solo" checked={size === "solo"} onChange={() => setSize("solo")} />
              <span>Just me</span>
            </label>
            <label>
              <input type="radio" name="size" value="team" checked={size === "team"} onChange={() => setSize("team")} />
              <span>My team</span>
            </label>
          </fieldset>
        </>
      ) : null}

      <div className="auth-field">
        <label htmlFor="setup-role">Your role</label>
        <input id="setup-role" {...field("role")} type="text" maxLength={120} autoComplete="organization-title" placeholder="Owner" />
      </div>

      <div className="auth-field">
        <label htmlFor="setup-business">What does your business do?</label>
        <textarea
          id="setup-business"
          {...field("businessProfile")}
          rows={4}
          maxLength={4000}
          placeholder="What you sell or offer, where you are, your hours, prices and policies. Cece answers from this."
        />
      </div>

      <div className="auth-field">
        <label htmlFor="setup-purpose">What will you use Cece for?</label>
        <textarea
          id="setup-purpose"
          {...field("assistantPurpose")}
          rows={3}
          maxLength={2000}
          placeholder="For example: remember customer details, answer questions about our services, keep notes."
        />
        <small>You can change both later in settings.</small>
      </div>

      <input type="hidden" name="timezone" value={timezone} />

      {state.error ? (
        <p className="auth-error" role="alert">
          {state.error}
        </p>
      ) : null}

      <button type="submit" className="auth-pill auth-primary" disabled={pending}>
        {pending ? "Saving" : ready ? "Save details" : "Create workspace"}
      </button>
      {ready ? <a className="auth-text-button" href="/app">Open workspace</a> : null}
    </form>
  );
}
