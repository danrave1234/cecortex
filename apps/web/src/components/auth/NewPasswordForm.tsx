"use client";

import { PASSWORD_MIN_LENGTH } from "@cecortex/domain";
import { useActionState } from "react";
import { updatePasswordAction, type PasswordFormState } from "../../app/login/actions";

const INITIAL: PasswordFormState = { error: null };

export function NewPasswordForm() {
  const [state, action, pending] = useActionState(updatePasswordAction, INITIAL);
  return (
    <form className="auth-form auth-step" action={action}>
      <div className="auth-field">
        <label htmlFor="new-password">New password</label>
        <input
          id="new-password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={200}
          autoFocus
        />
        <small>At least {PASSWORD_MIN_LENGTH} characters.</small>
      </div>
      <div className="auth-field">
        <label htmlFor="confirm-password">Type it again</label>
        <input
          id="confirm-password"
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={200}
        />
      </div>
      {state.error ? (
        <p className="auth-error" role="alert">
          {state.error}
        </p>
      ) : null}
      {state.resetExpired ? (
        <a href="/login?error=reset" className="auth-pill auth-primary">Request a new link</a>
      ) : (
        <button type="submit" className="auth-pill auth-primary" disabled={pending}>
          {pending ? "Saving" : "Save new password"}
        </button>
      )}
    </form>
  );
}
