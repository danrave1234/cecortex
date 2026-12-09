-- Server transcription is paid by the second, so it gets its own usage category. The web app
-- checks a workspace's seconds for the day before sending speech to a paid transcription service.
alter table public.usage_ledger drop constraint usage_ledger_category_chk;
alter table public.usage_ledger add constraint usage_ledger_category_chk check (
  category in ('ai_tokens', 'tts_characters', 'voice_call_seconds', 'webhook_events', 'push_notifications', 'stt_seconds')
);

-- Every new workspace starts on the trial plan with a small monthly budget ($5) and a hard stop.
alter table public.tenant_quotas alter column monthly_budget_usd_micros set default 5000000;

-- The daily checks read a workspace's rows since midnight.
create index if not exists usage_ledger_tenant_occurred_idx on public.usage_ledger (tenant_id, occurred_at);
