# CeCortex working notes

Decisions and deferred items from design sessions. This is not a spec. Move an item into
`IMPLEMENTATION_PLAN.md` when it is scheduled.

## Positioning (decided 2026-12-09)

- CeCortex is for every business. It is not a real estate product. Real estate is the first demo.
- That is the reason the platform is tenant-based: each client is a tenant with its own data,
  memory, settings and branding.
- Onboarding a new tenant should collect data about that business: what it does, what it sells,
  how it works, who its customers are. Cece then learns from the actual tenant and has knowledge
  prepared before the first event arrives.
- Cece should act like an assistant: she does things for the user, not only reports them.

Documents and code that still describe a real estate product and need a decision:

- `README.md` lines 5-7 ("helps real estate agents and brokerages", "initial market").
- `docs/IMPLEMENTATION_PLAN.md` section 5 (real-estate intelligence), section 14 (lists "a universal
  personal assistant for every industry" as a non-goal) and section 15 ("Initial edition: CeCortex Realty").
- Plan names in `apps/web/src/components/CeCortexLandingPage.tsx` lines 23-27: Solo Agent,
  Pro Producer, Brokerage Team.
- The chat prompt in `apps/web/src/app/api/cece/chat/route.ts` (around line 627) is built from
  leads, buyers and properties.

## Integrations (deferred, notes only)

Goal, in the owner's words: connect accounts such as Gmail so Cece can do things on the user's
behalf instead of asking every time, the way ChatGPT's connected apps work.

Where the code is today:

- `packages/domain/src/events-integrations.ts` lines 8-12 define three providers:
  `facebook_page`, `instagram_professional`, `custom_webhook`. They bring events in. Nothing
  sends actions out through an integration.
- `packages/domain/src/proactive-call-policy.ts` already has a per-action permission level
  (`disabled`, `verbal_confirmation`, `pre_authorized`) for four actions: `create_task`,
  `add_note`, `update_lead_status`, `send_customer_reply`. "Stop asking" corresponds to
  `pre_authorized` for a given action.

Open questions (raised by the assistant, not decided):

- Which integrations come first (Gmail, calendar, others).
- Which actions may be pre-authorized and which always need a confirmation.
- `docs/IMPLEMENTATION_PLAN.md` section 9 requires explicit approval before sending customer
  messages. Acting on the user's behalf changes that rule, so it needs rewriting first.
- What each integration action writes to the audit log.

## How she responds (decided 2026-12-09)

Her replies are read aloud by local or free voices (Voicebox, Edge), so they are written for the ear.

- Manner, defined once in `apps/web/src/lib/cecePersona.ts` and used by the chat route:
  answer first; one or two short sentences; plain words; no openers or sign-offs; no markdown,
  symbols, dashes or abbreviations; numbers and money written as they are said; at most one
  question per reply.
- Acting: she does what an available action can do in the same turn and says it is done.
  For anything that reaches a customer she acts at once on a direct request, and asks one
  yes-or-no question when it is her own suggestion.
- She states only what is in saved memory, the open inquiries or the conversation, and says so
  when she does not know.
- With no model key, `runLocalFallback` in `apps/web/src/app/api/cece/chat/route.ts` answers in
  the same manner. A bare "yes" no longer approves a customer reply unless it answers her own
  question about that inquiry.
- Every line sent to a voice passes through `prepareForSpeech` in
  `packages/domain/src/spoken-text.ts` (dashes to pauses, "₱48M" to "48 million pesos", "3BR" to
  "3-bedroom", markdown and emoji removed). Captions keep the original text. Local and free
  voices also get "Cece" respelled as "See-see"; the OpenAI voice already has that instruction.

## To refine next

The owner's list. The voice itself and her capabilities are not started:

- The AI voice (which local or free voice, pacing, pronunciation beyond the rewriter above).
- Her capabilities (what she can do; see Integrations).

Where these live today: speech output in `apps/web/src/lib/ceceTtsServer.ts`, the six voice
presets in `apps/web/src/components/WorkspaceFoundationConsole.tsx` (`VOICE_PRESETS`), and the
actions she can take in `apps/web/src/lib/ceceActions.ts`.

## Cece's look (decided 2026-12-09)

- The look is chosen by the user. Glyph is the default. The options are Halo, Face, Pearl,
  Voiceprint, Bracket and Visor.
- Glyph, Face, Visor and Bracket have nine expressions: hello, happy, wink, curious, surprised,
  alert, done, unsure, sleepy. Halo, Pearl and Voiceprint have no feature that can carry an
  expression, so they have none.
- Glyph's talking state is a full-display level meter with no eyes (owner's preference).
- In the app: `apps/web/src/lib/ceceLooks.ts` (the seven looks and the engine),
  `apps/web/src/components/CeceLook.tsx` (the component) and the Look group in the settings
  drawer of `WorkspaceFoundationConsole.tsx`. The choice is stored in localStorage under
  `cece-look`, the same key the homepage uses.
- `apps/web/public/landing/` keeps the design study (`cece-looks.js`, `halo.html`,
  `cece-look.html` and the earlier explorations). It is a prototype copy; the app does not load it.
- No longer rendered anywhere: `elevenlabs-ui/orb.tsx` (only its `AgentState` type is still
  imported), `CeceVoiceOrb.tsx`, `CeceWebSurface.tsx`, `CeceMobileSurface.tsx`.

## Theme (decided 2026-12-09)

- The app follows the homepage: black canvas, white ink, hairline borders, Urbanist for text and
  Instrument Serif italic for what Cece says. Tokens are at the top of `apps/web/src/app/globals.css`.
- This dark theme is the default (`data-surface="evening"`). Daylight remains as the light option.
- Primary controls are ink on canvas. Workspace brand colours tint Cece and small accents only.

## What she does with what she hears (decided 2026-12-09)

- Noise or nothing intelligible (`isUnintelligibleSpeech`): the first time she keeps listening
  without speaking; the second time in a row she closes the microphone and stands by.
- Private details (`redactSensitive`: card numbers, passwords, PINs, one-time codes, ID and bank
  account numbers, API keys): censored before the text is shown, sent or saved. Heard by voice,
  she also closes the microphone and sends nothing. Typed, the censored text continues.
- The chat route repeats the censoring for the message, the history and any memory it saves.
- Both functions are in `packages/domain/src/heard-speech.ts`, with tests.
- Limit: censoring works on text. When server transcription is used, the audio has already been
  sent to the transcription provider before any text exists to check.

## Conversation flow and manner (decided 2026-12-09)

- Manner: a seasoned butler. One sentence where one will do, about fifteen words, never more
  than two. Short acknowledgements ("Done.", "Very good.") are allowed. Defined in
  `apps/web/src/lib/cecePersona.ts`; the no-model replies in the chat route follow it.
- Tapping one of her suggestions (approve, hold) keeps the conversation open: she replies and
  listens again.
- Fixed: after a server-transcribed listen ended, the "Hey Cece" watcher was never resumed
  (`startStreamingWavListen` in `apps/web/src/lib/speechEngine.ts`), so the wake phrase stopped
  working after the first exchange.
- What she shows (an inquiry, a drafted reply) appears in panels left and right of her on wide
  screens, and stays as a small pill in the phone view. The draft texts are demo copy.

## Speed, cost and English (2026-12-09)

Done:

- Transcription is fixed to English on every path. The Voicebox path sent no language, so fast
  English could be guessed as another language. Transcripts mostly in a non-Latin script are
  dropped as mis-heard (`isUnintelligibleSpeech`). The OpenAI path also gets a short word hint.
- Rules first: a short, plain request that a rule can answer (theme, view, look, hold, approve,
  what's waiting, greeting, goodbye, remember) is answered without the model. Measured on the
  dev server: about 0.03 s for a rule, about 2.4 s for a model reply. Requests with a negation or
  more than seven words always go to the model (`isPlainRequest` in the chat route).

Not done, in the order worth doing (the machine has an RTX 4050 6 GB):

1. Wake phrase on the device: done for Chrome and Edge 139 and later (see below). Other
   browsers still upload sound bursts to check for "Hey Cece". A trained wake-word model
   (openWakeWord via ONNX) would cover them too.
2. Local transcription. An English-only model on the GPU (Parakeet, Moonshine, or
   distil / turbo Whisper through faster-whisper) removes the per-clip cost and the network hop.
   None of these has been benchmarked on this machine; test two or three with real recordings.
3. Speak sooner. Stream the model reply and start the voice on the first sentence, and keep
   pre-made audio for her fixed lines ("Done.", "Very good.") so they play instantly.
4. Local voice as the default. Kokoro through Voicebox is small and fast; OpenAI speech becomes
   the fallback instead of the first choice.

## On-device wake phrase (2026-12-09)

- `apps/web/src/lib/onDeviceSpeech.ts` asks the browser whether it can recognise English on the
  device (Web Speech API `available` / `install` with `processLocally`, Chrome and Edge 139+).
- When it can, the "Hey Cece" watcher in `speechEngine.ts` uses on-device recognition instead of
  uploading sound bursts to `/api/cece/transcribe`. Nothing leaves the machine until she wakes.
  If the on-device session fails for any reason other than silence or a mic problem, it drops
  back to the previous route.
- When the browser has the ability but not the language pack, Settings shows a button to download
  it (about 60 MB, stored by the browser). Nothing is downloaded without that click.
- The wake pill reads `"Hey Cece" on device` while detection runs locally.
- What she hears after waking also uses on-device recognition when it is available (`listen()`
  in `speechEngine.ts`), English only. No audio is uploaded; only the text of a request is sent
  to the chat route. If the on-device session fails, that request falls back to the server
  transcription route. Accuracy of the browser's on-device model versus OpenAI transcription has
  not been compared on real speech.
- A browser listen that ended with nothing heard and no timer now counts as silence, so she no
  longer stays on "Listening".

## Listening patience and interruption (decided 2026-12-09)

- End of speech: a pause must last 1.1 s (1.6 s once the user has talked for over 4 s, 2.2 s when
  the last words trail off on a joining word) before she answers. One listen can run 45 s.
- She keeps the last 24 messages of the conversation per turn (`CONVERSATION_MEMORY_MESSAGES`).
- Interruption: `ceceSpeech.watchForInterruption` in `apps/web/src/lib/speechEngine.ts` keeps a
  voice detector on the microphone while she thinks or speaks. About a third of a second of
  voice stops her, drops the unfinished reply (the request is aborted and removed from history),
  and reopens listening. The earlier words are joined with the new ones and answered once.
  A false alarm (noise, or silence after the interruption) makes her answer the original request.
- Not verified with a real microphone. Known risk: on loudspeakers her own voice can trip the
  detector despite echo cancellation; the bar is higher while she speaks (0.06 RMS against 0.025).
