-- Each workspace keeps its own voice and, when an admin sets one, its own chat model.
--
-- Before this, the voice and model were one server-wide setting held in memory, which a
-- serverless host forgets and cannot share between its instances.
--
-- voice_provider: 'device_native' (the default) means "the plan's voice"; the others name a
-- speech engine, with voice_id naming the voice within it.
-- chat_model: null means "the server's default model". Only a CeCortex admin can set it; the
-- web app checks that before writing, and members cannot write this table directly.

alter table public.tenant_assistant_settings
  drop constraint tenant_assistant_voice_provider_chk;

alter table public.tenant_assistant_settings
  add constraint tenant_assistant_voice_provider_chk
  check (voice_provider in ('device_native', 'elevenlabs', 'kokoro', 'openai', 'edge'));

alter table public.tenant_assistant_settings
  add constraint tenant_assistant_voice_id_chk
  check (voice_id is null or voice_id ~ '^[A-Za-z0-9 ._:-]{1,64}$');

alter table public.tenant_assistant_settings
  add column chat_model text
  constraint tenant_assistant_chat_model_chk
  check (chat_model is null or chat_model ~ '^[a-z0-9][a-z0-9.-]{1,63}$');
