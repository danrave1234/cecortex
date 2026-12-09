-- The trial is a one-time allowance, not a monthly budget. An admin can give one workspace a
-- larger or smaller trial; null means the plan's own numbers (ASSISTANT_PLAN_LIMITS.starter).
alter table public.tenant_quotas add column trial_model_replies integer
  constraint tenant_quotas_trial_replies_chk check (trial_model_replies is null or trial_model_replies >= 0);
alter table public.tenant_quotas add column trial_listening_seconds integer
  constraint tenant_quotas_trial_listening_chk check (trial_listening_seconds is null or trial_listening_seconds >= 0);
