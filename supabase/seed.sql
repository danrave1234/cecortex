-- CeCortex Phase 1 Local Development Seed
-- Creates two isolated tenants (Independent Agent + Brokerage) with realistic
-- branding, Cece voice/proactive-call settings, quotas, usage ledger, and audit logs.

do $$
declare
  v_maria_id uuid := '11111111-1111-4111-8111-111111111111';
  v_elena_id uuid := '22222222-2222-4222-8222-222222222222';
  v_marco_id uuid := '33333333-3333-4333-8333-333333333333';
  v_tenant_ind_id uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_tenant_brk_id uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
begin
  -- Seed auth.users only when running in local dev where users do not exist yet
  insert into auth.users (id, email, raw_user_meta_data)
  values
    (v_maria_id, 'maria@santosrealty.ph', '{"full_name":"Maria Santos"}'::jsonb),
    (v_elena_id, 'elena@harborstone.realty', '{"full_name":"Elena Vance"}'::jsonb),
    (v_marco_id, 'marco@harborstone.realty', '{"full_name":"Marco Reyes"}'::jsonb)
  on conflict (id) do nothing;

  insert into public.tenants (id, slug, name, tenant_type, default_timezone, default_currency, created_by)
  values
    (v_tenant_ind_id, 'maria-santos-realty', 'Maria Santos Realty', 'independent_agent', 'Asia/Manila', 'PHP', v_maria_id),
    (v_tenant_brk_id, 'harborstone-realty', 'Harborstone International Realty', 'brokerage', 'America/New_York', 'USD', v_elena_id)
  on conflict (id) do nothing;

  insert into public.tenant_memberships (tenant_id, user_id, role, status, joined_at)
  values
    (v_tenant_ind_id, v_maria_id, 'owner', 'active', now()),
    (v_tenant_brk_id, v_elena_id, 'owner', 'active', now()),
    (v_tenant_brk_id, v_marco_id, 'agent', 'active', now())
  on conflict (tenant_id, user_id) do nothing;

  insert into public.tenant_branding (tenant_id, product_name, primary_color, accent_color, custom_domain, hide_powered_by, updated_by)
  values
    (v_tenant_ind_id, 'CeCortex Realty', '#0F172A', '#2563EB', null, false, v_maria_id),
    (v_tenant_brk_id, 'Harborstone Concierge', '#111827', '#0D9488', 'concierge.harborstone.realty', true, v_elena_id)
  on conflict (tenant_id) do nothing;

  insert into public.tenant_assistant_settings (tenant_id, assistant_name, communication_style, default_language, voice_provider, voice_id, speaking_rate, updated_by)
  values
    (v_tenant_ind_id, 'Cece', 'warm_consultative', 'en-PH', 'elevenlabs', 'cece_warm_v1', 1.00, v_maria_id),
    (v_tenant_brk_id, 'Harbor AI', 'direct_executive', 'en-US', 'elevenlabs', 'harbor_exec_v1', 1.05, v_elena_id)
  on conflict (tenant_id) do nothing;

  insert into public.user_delivery_preferences (tenant_id, user_id, timezone, quiet_hours_enabled, quiet_hours_start, quiet_hours_end, proactive_calls_enabled, call_min_urgency, call_cooldown_seconds)
  values
    (v_tenant_ind_id, v_maria_id, 'Asia/Manila', true, '22:00:00', '07:00:00', true, 'urgent', 300),
    (v_tenant_brk_id, v_elena_id, 'America/New_York', true, '21:30:00', '07:30:00', true, 'urgent', 600),
    (v_tenant_brk_id, v_marco_id, 'America/New_York', true, '22:30:00', '08:00:00', true, 'important', 180)
  on conflict (tenant_id, user_id) do nothing;

  insert into public.tenant_quotas (tenant_id, plan_tier, monthly_ai_tokens_limit, monthly_voice_call_seconds_limit, monthly_events_limit, monthly_budget_usd_micros, alert_threshold_percent, hard_stop_on_limit)
  values
    (v_tenant_ind_id, 'pro', 2500000, 7200, 100000, 49000000, 80, false),
    (v_tenant_brk_id, 'brokerage', 15000000, 36000, 500000, 249000000, 85, false)
  on conflict (tenant_id) do nothing;

  insert into public.usage_ledger (tenant_id, actor_user_id, category, provider, model, quantity, input_tokens, output_tokens, estimated_cost_usd_micros, idempotency_key)
  values
    (v_tenant_ind_id, v_maria_id, 'ai_tokens', 'model_router', 'fast-triage', 18400, 14200, 4200, 42000, 'seed-ind-tokens-1'),
    (v_tenant_ind_id, v_maria_id, 'voice_call_seconds', 'elevenlabs', 'conversational-v1', 245, 0, 0, 310000, 'seed-ind-call-1'),
    (v_tenant_brk_id, v_marco_id, 'ai_tokens', 'model_router', 'reasoning-standard', 124500, 96000, 28500, 680000, 'seed-brk-tokens-1'),
    (v_tenant_brk_id, v_marco_id, 'voice_call_seconds', 'elevenlabs', 'conversational-v1', 1180, 0, 0, 1490000, 'seed-brk-call-1')
  on conflict (tenant_id, idempotency_key) do nothing;

  insert into public.audit_logs (tenant_id, actor_type, actor_user_id, action, resource_type, resource_id, approval_channel, summary)
  values
    (v_tenant_ind_id, 'user', v_maria_id, 'tenant.created', 'tenant', v_tenant_ind_id::text, 'ui', 'Created independent agent workspace Maria Santos Realty'),
    (v_tenant_ind_id, 'assistant', v_maria_id, 'call.action_executed', 'lead_reply', 'demo-inquiry-01', 'voice_call', 'Verbally confirmed and queued grounded reply for Oakwood 3BR cash-buyer inquiry'),
    (v_tenant_brk_id, 'user', v_elena_id, 'tenant.created', 'tenant', v_tenant_brk_id::text, 'ui', 'Created brokerage workspace Harborstone International Realty'),
    (v_tenant_brk_id, 'user', v_elena_id, 'branding.updated', 'tenant_branding', v_tenant_brk_id::text, 'ui', 'Configured Harborstone Concierge white-label domain and theme');

  insert into public.tenant_integrations (tenant_id, provider, external_account_id, display_name, status, scopes, last_webhook_at, last_sync_at, last_sync_status, created_by)
  values
    (v_tenant_ind_id, 'facebook_page', 'fb_page_maria_santos_01', 'Maria Santos Realty — Official Page', 'active', array['pages_messaging', 'pages_manage_metadata']::text[], now() - interval '12 minutes', now() - interval '15 minutes', 'ok', v_maria_id),
    (v_tenant_brk_id, 'facebook_page', 'fb_page_harborstone_01', 'Harborstone International Luxury', 'active', array['pages_messaging', 'pages_manage_metadata']::text[], now() - interval '4 minutes', now() - interval '10 minutes', 'ok', v_elena_id)
  on conflict (tenant_id, provider, external_account_id) do nothing;

  insert into public.tenant_ai_routing_settings (tenant_id, triage_provider, triage_model, main_provider, main_model, reasoning_model, embedding_provider, embedding_model, enable_workers_ai_fallback, escalate_to_reasoning_on_urgent, updated_by)
  values
    (v_tenant_ind_id, 'cloudflare_workers_ai', '@cf/meta/llama-3.1-8b-instruct', 'openai', 'gpt-4.1-mini', 'gpt-4.1', 'cloudflare_workers_ai', '@cf/baai/bge-base-en-v1.5', true, false, v_maria_id),
    (v_tenant_brk_id, 'cloudflare_workers_ai', '@cf/meta/llama-3.1-8b-instruct', 'openai', 'gpt-4.1-mini', 'gpt-4.1', 'cloudflare_workers_ai', '@cf/baai/bge-base-en-v1.5', true, true, v_elena_id)
  on conflict (tenant_id) do update
    set escalate_to_reasoning_on_urgent = excluded.escalate_to_reasoning_on_urgent;
end $$;
