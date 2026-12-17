-- The language a workspace speaks to Cece in, which every speech-to-text path follows.
--
-- 'en': English. Transcription is fixed to English.
-- 'fil': Filipino with English mixed in (Taglish). Each provider is told Filipino, or left to
-- detect the language, so Tagalog words are written down instead of dropped or translated.

alter table public.tenant_assistant_settings
  add column speech_language text not null default 'en'
    constraint tenant_assistant_speech_language_chk check (speech_language in ('en', 'fil'));
