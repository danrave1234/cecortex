"use client";

import { PLAN_TIERS, type PlanTier } from "@cecortex/domain";
import { useActionState } from "react";
import {
  createAccountAction,
  setPlanAction,
  setTrialRepliesAction,
  type AdminFormState,
} from "../../app/admin/actions";

const INITIAL: AdminFormState = { error: null };

const PLAN_LABEL: Record<PlanTier, string> = {
  starter: "Free trial",
  pro: "Pro",
  brokerage: "Team",
  enterprise: "Enterprise",
};

function Result({ state }: { state: AdminFormState }) {
  if (state.error) return <span className="adm-msg adm-msg-error" role="alert">{state.error}</span>;
  if (state.notice) return <span className="adm-msg" role="status">{state.notice}</span>;
  return null;
}

export function PlanForm({ tenantId, plan }: { tenantId: string; plan: PlanTier }) {
  const [state, action, pending] = useActionState(setPlanAction, INITIAL);
  return (
    <form action={action} className="adm-inline">
      <input type="hidden" name="tenantId" value={tenantId} />
      <select name="plan" defaultValue={plan} aria-label="Plan">
        {PLAN_TIERS.map((tier) => (
          <option key={tier} value={tier}>
            {PLAN_LABEL[tier]}
          </option>
        ))}
      </select>
      <button type="submit" className="adm-pill" disabled={pending}>
        {pending ? "Saving" : "Set"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function TrialForm({ tenantId, replies, defaultReplies }: { tenantId: string; replies: number | null; defaultReplies: number }) {
  const [state, action, pending] = useActionState(setTrialRepliesAction, INITIAL);
  return (
    <form action={action} className="adm-inline">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input
        name="replies"
        type="number"
        min={0}
        max={100000}
        defaultValue={replies ?? ""}
        placeholder={String(defaultReplies)}
        aria-label="Trial replies"
      />
      <button type="submit" className="adm-pill" disabled={pending}>
        {pending ? "Saving" : "Set"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function CreateAccountForm() {
  const [state, action, pending] = useActionState(createAccountAction, INITIAL);
  return (
    <form action={action} className="adm-create">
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
      <button type="submit" className="adm-pill adm-primary" disabled={pending}>
        {pending ? "Creating" : "Create account"}
      </button>
      <Result state={state} />
    </form>
  );
}
