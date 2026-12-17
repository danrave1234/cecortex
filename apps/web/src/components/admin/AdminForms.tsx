"use client";

import { useActionState, useRef } from "react";
import { addCreditsAction, createAccountAction, type AdminFormState } from "../../app/admin/actions";
import { OverviewTools } from "./OverviewTools";

const INITIAL: AdminFormState = { error: null };

function Result({ state }: { state: AdminFormState }) {
  if (state.error) return <span className="adm-msg adm-msg-error" role="alert">{state.error}</span>;
  if (state.notice) return <span className="adm-msg" role="status">{state.notice}</span>;
  return null;
}

/** Adds credits to one workspace after its owner pays. */
export function AddCreditsForm({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useActionState(addCreditsAction, INITIAL);
  return (
    <form action={action} className="adm-inline">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input name="credits" type="number" step="0.01" placeholder="500" aria-label="Credits to add" required />
      <input name="reference" placeholder="Provider-reference" aria-label="Payment or correction reference" required minLength={6} maxLength={64} autoComplete="off" />
      <input name="reason" type="text" maxLength={200} placeholder="Customer-visible note" aria-label="Note" />
      <label className="adm-verify"><input name="verified" type="checkbox" value="yes" required />Verified amount and workspace</label>
      <button type="submit" className="adm-pill" disabled={pending}>
        {pending ? "Applying…" : "Apply"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function CreateAccountForm() {
  const form = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(createAccountAction, INITIAL);
  return (
    <form ref={form} action={action} className="adm-create">
      <OverviewTools anchor={form} />
      <label>
        Email
        <input name="email" type="email" required maxLength={254} autoComplete="off" />
      </label>
      <label>
        Name
        <input name="fullName" type="text" maxLength={120} autoComplete="off" />
      </label>
      <label>
        Username <small>optional</small>
        <input name="username" type="text" maxLength={30} autoComplete="off" autoCapitalize="none" />
      </label>
      <label>
        Temporary password
        <input name="password" type="password" required minLength={8} maxLength={200} autoComplete="new-password" />
      </label>
      <label>
        Their role <small>optional</small>
        <input name="role" type="text" maxLength={120} autoComplete="off" placeholder="Owner" />
      </label>
      <label>
        Business name <small>creates their workspace</small>
        <input name="businessName" type="text" maxLength={120} autoComplete="off" />
      </label>
      <p className="adm-note">New workspaces receive 25 starter credits. Record any paid top-up separately in Workspaces using its payment reference.</p>
      <label className="adm-wide">
        What the business does
        <textarea
          name="businessProfile"
          rows={4}
          maxLength={4000}
          placeholder="What they sell or offer, where, hours, prices, policies. Cece answers from this."
        />
      </label>
      <label className="adm-wide">
        What they will use Cece for
        <textarea name="assistantPurpose" rows={3} maxLength={2000} placeholder="Remember customers, answer questions about the services, keep notes." />
      </label>
      <button type="submit" className="adm-pill adm-primary" disabled={pending}>
        {pending ? "Creating" : "Create account"}
      </button>
      <Result state={state} />
    </form>
  );
}
