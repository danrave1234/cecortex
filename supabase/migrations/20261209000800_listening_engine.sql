-- How a workspace turns speech into text.
--
-- 'standard': short clips are uploaded after you stop talking (OpenAI or Voicebox).
-- 'streaming': audio is streamed to ElevenLabs while you talk, so the text is ready about a
-- third of a second after you stop. The app falls back to 'standard' if streaming fails.

alter table public.tenant_assistant_settings
  add column listening_engine text not null default 'standard'
    constraint tenant_assistant_listening_engine_chk check (listening_engine in ('standard', 'streaming'));
