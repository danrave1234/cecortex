# CeCortex working notes

Decisions and deferred items from design sessions. This is not a spec. Move an item into
`IMPLEMENTATION_PLAN.md` when it is scheduled.

## Positioning (decided 2026-12-09)

- CeCortex is for every business. It is not a real estate product, and it has no sample data.
- That is the reason the platform is tenant-based: each client is a tenant with its own data,
  memory, settings and branding.
- Onboarding a new tenant should collect data about that business: what it does, what it sells,
  how it works, who its customers are. Cece then learns from the actual tenant and has knowledge
  prepared before the first event arrives.
- Cece should act like an assistant: she does things for the user, not only reports them.

Documents and code that still describe a real estate product and need a decision:

- `docs/IMPLEMENTATION_PLAN.md` section 5 (real-estate intelligence), section 14 (lists "a universal
  personal assistant for every industry" as a non-goal) and section 15 ("Initial edition: CeCortex Realty").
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
- With no model key, `answerWithoutModel` in `apps/web/src/lib/chat/localAnswers.ts` answers in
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
- Removed in the 2026-12-09 cleanup: the design prototypes under `apps/web/public/` (they remain
  in git history at commit `afd8a9e`), the old three.js orb, the unused surface components, the
  duplicate `/web` route and the `three` dependency.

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
- Drafts she writes (emails, messages) open in a side panel with Copy and Open in email app;
  she never sends them. Inquiry panels were removed with the sample data and return with channels.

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
   (2026-12-16: an English-only model would undo Taglish listening; see "Taglish listening".)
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

## AI security and tenant isolation (decided 2026-12-09)

Rule: the model is never the security boundary. It only receives one workspace's data, so there
is nothing from another workspace for it to reveal, whatever it is told.

Web assistant routes (`apps/web/src/app/api/cece/*`):

- Every route starts with `authorizeCeceRequest` in `apps/web/src/lib/ceceAccess.ts`: refuses
  requests made by another site, refuses anyone not signed in, caps body size, and rate-limits
  per account (in one process; several servers need a shared store).
- The workspace comes from `resolveWorkspace`, which accepts only a workspace the signed-in user
  is an active member of. The
  assistant's name and the business name in the prompt come from that record, not from the caller.
  Memory is read and written only under that workspace's key.
- Input: message, history and context are rebuilt into fixed shapes with length caps. History
  keeps only `user` and `assistant` turns, so a caller cannot add a `system` turn.
- Output: `guardActions` checks every action from the model or the rules before it is applied:
  inquiries must be on screen, `open_url` must be an http(s) page or an in-app path, and "forget"
  needs a name or phrase of three characters or more.
- Changing the provider key or voice service address is limited to a local development server;
  the voice service address must be on the same machine.
- What the microphone heard is no longer written to the server log.
- The checks themselves are in `packages/domain/src/ai-guard.ts` with tests.

Not done:

- A confirmation step in the interface for actions that reach a customer. Today the rules tell
  the model when to ask first; once real customer messages feed the prompt, approval should not
  depend on the model alone.
- `zod` stays on v3: v4 changes types used by `packages/ai/src/router.ts`. The open advisory is
  about oversized input, which the API's 64 KiB body limit bounds.

## API and database hardening (decided 2026-12-09)

- Custom webhooks: `POST /webhooks/custom/:integrationId`, one signing secret per integration
  (derived from `CUSTOM_WEBHOOK_SECRET` and the integration id, shown once when the integration is
  created), signature over `<timestamp>.<body>` with a 5-minute window. The tenant comes from the
  integration row; an account id in the body is ignored. The shared `/webhooks/custom_webhook`
  endpoint is gone. Webhook responses no longer return tenant or event ids.
- Facebook and Instagram accounts cannot be connected through `POST .../integrations` any more.
  A page id is public, so accepting one unproven let any workspace claim another's page. They
  return 403 `VERIFIED_CONNECTION_REQUIRED` until a Meta sign-in flow exists that proves the
  caller administers the page. Existing integration rows keep working.
- Usage and quotas: only the platform (internal key) writes the usage ledger. A workspace with no
  quota row gets no model calls. Usage is keyed per processing run, so a retry or replay is
  billed. The allowance is read again before the second model call. Each stored webhook event is
  counted. New quota rows default to `hard_stop_on_limit = true`.
- Models: workspaces choose from `ALLOWED_AI_MODELS` in `packages/domain/src/ai-routing.ts`; the
  router falls back to the default for anything else, including values written straight to the
  database.
- Direct database writes (`supabase/migrations/20261209000200_security_hardening.sql`): triggers
  stop a signed-in user from changing their own role, assigning or inviting to a role at or above
  their own, granting or restoring a permission they do not hold, changing a workspace's type or
  creator, marking a custom domain verified, changing their profile email, or changing what the
  assistant may do on another member's calls.
- Errors: database and provider error text stays in server logs. Callers get fixed messages;
  malformed ids get 404.

Not done:

- Meta sign-in flow (see above), so new Facebook and Instagram connections are blocked.
- Quota reservation: two events processed at the same moment can both pass the check before
  either is recorded. No rate limiting on the Workers API.
- An owner can still delete their workspace through the database, which removes its usage and
  audit rows with it. Whether to keep those after deletion is a product decision.
- The auth verifier still falls back to the service-role key when `SUPABASE_PUBLISHABLE_KEY` is
  unset (`apps/api/src/index.ts`). Set the publishable key in every environment.
- Existing quota rows keep their current `hard_stop_on_limit` value.

## Sign-in and tenant-based app (decided 2026-12-09)

- Sign-in is Supabase Auth: email or username with a password, plus Google, and Facebook when
  listed in `NEXT_PUBLIC_AUTH_PROVIDERS`.
- The password form works like Google's: one field for email or username, then the password
  takes its place. The first step only checks the shape of what was typed; whether an account
  exists is never said before the password is checked, and every failure gets the same message.
- Usernames live in `profiles.username` (migration `20261209000300_profile_usernames.sql`). The
  server looks a username up with the service role and signs in with its email, so the browser
  never sees which email belongs to a username. Attempts are limited per account name (8 in 10
  minutes) and per address (30), in one server process.
- Creating an account asks for email, username and password (8 to 72 bytes). The reply is the
  same whether or not the email is already registered. Same accounts the Workers API verifies and the database policies
  use. The session lives in cookies set on the server (`apps/web/src/lib/supabase/`,
  `apps/web/src/middleware.ts`); `/auth/callback` exchanges the provider's code.
- Routes: `/login`, `/auth/callback`, `/auth/signout` (POST, same site only), `/app` (signed-in,
  the user's own workspaces), `/app/setup` (first workspace). `/demo` and `/mobile` redirect to
  `/app`. Without Supabase settings `/app` redirects to the homepage.
- A workspace reaches the page and the assistant routes only through the user's active
  memberships (`apps/web/src/lib/userWorkspaces.ts`, `resolveWorkspace` in `ceceAccess.ts`).
  Memory is keyed by the workspace's database id. Workspaces start with no notes.
- An account can create up to three workspaces.
- `/app` has the testing controls (model, voice, look, voice
  provider) are there. Changing the model or voice is still limited to a local development
  server, because that setting is shared by the whole server, not one workspace.

Not done:

- There is no sample data anywhere in the app (removed 2026-12-09: Cece read sample customers
  as real ones). Inquiries start empty until a channel is connected.
- Memory is kept in Supabase (`memory_facts`, through `SupabaseTenantMemoryRepository`); there
  is no local file store.
- The phone apps open `/mobile`, which now redirects to `/app`. The dedicated phone screen was
  built on sample data and was removed; it needs rebuilding on real workspace data.
- Sign-in has not been run against a real Supabase project or a real Google account.
- Forgot password: "Forgot password?" on the password step takes an email or username and sends a
  reset link (same reply whether or not the account exists; 3 per account name and 10 per
  address in 10 minutes). The link signs the person in through `/auth/callback` and lands on
  `/login/reset` to choose a new password; without that session the page sends them back to
  sign-in with "link expired".
- Emails come from Supabase's built-in mailer, which only delivers to members of the Supabase
  organisation (currently danravekeh1234@gmail.com). Real users need a custom SMTP sender.
- The email confirmation link must be opened in the same browser that created the account
  (the default PKCE flow keeps a code verifier in that browser's cookies).

## Logo (decided 2026-12-09)

- The logo is the Tall Eye wink: Cece's Glyph look winking. See `docs/DESIGN_SYSTEM.md`.
- `docs/brand/make_logo.py` draws the SVGs; `docs/brand/export_logo.mjs` renders the favicon,
  web manifest icons, Android launcher, adaptive, themed and splash images, and the iOS icon and
  splash from them. Run both after changing the logo.

## Trial and paywall (decided 2026-12-09, replaces the monthly cap)

- Every new workspace starts on `starter`, the free trial: 30 model replies and 10 minutes of
  server transcription in total. It speaks with ElevenLabs Flash (voice Sarah) for its first
  6,000 characters, about $0.24, then the free voice (decided 2026-12-09: ElevenLabs is cheaper
  than running a Voicebox server below about 11,000 spoken replies a month, and was the fastest
  and steadiest voice measured).
- ElevenLabs is only the trial's default. OpenAI, ElevenLabs, Voicebox and Edge all stay
  available: once a voice engine is picked in the app's settings (or `CECE_TTS_PROVIDER`), it is
  used for every workspace, trial included. Paid voices still count toward the trial's 6,000
  characters. When the replies are used up the workspace is
  locked: `/app` shows the paywall and the assistant routes answer 402 `trial_ended`. The
  workspace, its notes and settings are kept. There is no monthly cap.
- Paid plans (`pro`, `brokerage`, `enterprise`) have daily limits instead (see
  `ASSISTANT_PLAN_LIMITS` in `packages/domain/src/assistant-limits.ts`) and never lock.
- The app shows "Free trial · N of 30 replies left"; settings, notes and the rundown do not use replies.
- Usage is read from `usage_ledger` before each paid call and recorded after it
  (`apps/web/src/lib/assistantUsage.ts`). Anything unreadable allows nothing paid. Admins (ADMIN_EMAILS,
  confirmed address) have no limits; their use is still recorded. One workspace per account.
- There is no online payment yet: the paywall's plan buttons start an email, and an admin moves
  the workspace to a paid plan in `/admin`.
- Two requests at the same moment can both pass the check, so a trial can end one reply late.

## Admin dashboard (decided 2026-12-09)

- `/admin`, for emails listed in `ADMIN_EMAILS` (server-only). Everyone else gets a 404.
- Shows totals, every workspace (owner, plan, replies and listening used against the limit,
  paywall status, estimated provider cost this month and in total, last activity) and every
  account. An admin can change a workspace's plan, set its trial size
  (`tenant_quotas.trial_model_replies`; empty means the default), and create confirmed
  email-and-password accounts. Plan and trial changes are written to the workspace's audit log.
- It reads at most 5,000 rows per table and says so when it hits that.

## Voices and the voice lab (measured 2026-12-09)

- Voice engines: OpenAI `gpt-4o-mini-tts` (paid), ElevenLabs Flash v2.5 (paid, `ELEVENLABS_API_KEY`,
  chosen in the app's settings as "ElevenLabs Flash"), Microsoft Edge neural (free; the trial's
  voice and the fallback), Voicebox (free, only on a machine running it).
- `/admin/voices` speaks one line with every voice in turn and times each from request to the
  whole clip, with playback.
- Two runs on this machine, line of 92 characters, time to full audio:
  - ElevenLabs Flash: 805 to 4,396 ms in the first run, 372 to 563 ms in the second.
  - OpenAI gpt-4o-mini-tts: 1,409 to 2,453 ms, then 1,649 to 2,214 ms.
  - Edge neural: 838 to 1,304 ms when it worked; 3 of 8 requests failed.
- List prices per 1,000 characters: OpenAI about $0.017, ElevenLabs Flash $0.05 (its API price page, 2026-12-10), Edge free.
- The trial uses Edge, so a failed Edge request means a silent reply; worth retrying or adding a
  second free engine before real users rely on it.

## Voicebox (installed 2026-12-09)

- Voicebox 0.7.2 is installed on this PC (`%LOCALAPPDATA%\Voicebox`, MIT, from
  github.com/jamiepine/voicebox, checksum checked against the release). Its server listens on
  `http://127.0.0.1:17493` while the app is open. The Kokoro 82M model is downloaded.
- CeCortex uses its OpenAI-style routes: `GET /v1/audio/voices` (saved profiles first, then
  built-in voices such as `kokoro:af_heart`), `POST /v1/audio/speech` (MP3) and
  `POST /v1/audio/transcriptions` (local Whisper, free; needs a Whisper model downloaded).
- Without a saved profile Cece uses Kokoro "Heart". The trial's free voice tries Voicebox first,
  then Edge.
- Voice lab, same 92-character line, on the CPU (the CUDA add-on is not installed):
  Kokoro 1.5 to 2.8 s, no failures; OpenAI 1.9 to 3.0 s; ElevenLabs 0.3 to 0.7 s;
  Edge 1.2 s with 1 of 4 failing. The first Kokoro request after loading took 5.2 s.
- Voicebox only exists on a machine that runs it. A deployed server needs its own Voicebox
  (Voicebox ships a standalone CUDA server build) or falls back to Edge.

## Deployments

- Web app: Vercel project `cecortex` (root directory `apps/web`), https://cecortex.vercel.app.
  Settings are copied from `apps/web/.env.local` with `scripts/push-vercel-env.ps1`; Voicebox stays local.
- API worker: Cloudflare `cecortex-api` on the danravekeh123 account,
  https://cecortex-api.danravekeh123.workers.dev, with queues `cecortex-events` and `cecortex-events-dlq`.
  Secrets come from `scripts/push-worker-secrets.ps1`; the generated webhook tokens are kept in
  `apps/api/.dev.vars` (git-ignored). `FACEBOOK_APP_SECRET` is not set until a Facebook app exists,
  so Facebook event posts are refused until then.

## Sign-in providers in production (2026-12-09)

- Google: OAuth consent screen "In production" (project `cecortex`), home page, privacy and terms
  links set, authorized domains `cecortex.vercel.app` and the Supabase project domain. Basic
  scopes only, so no Google review is needed.
- Facebook: Meta app "CeCortex" (ID 1955477088772296), Facebook Login with `email` and
  `public_profile`, redirect `https://izkzpygerzehjwceefal.supabase.co/auth/v1/callback`, privacy,
  terms and data deletion links. The app is unpublished: only people with a role on the app can
  sign in until Meta's business verification and App Review are done. The app icon (1024 px) still
  has to be uploaded on App settings > Basic before submitting for review.
- Vercel: `NEXT_PUBLIC_AUTH_PROVIDERS=google,facebook`, `SITE_URL=https://cecortex.vercel.app`.
- Not done: custom SMTP in Supabase. Until it is set, sign-up confirmation and password reset
  emails only reach the project's own team. Then switch the Supabase email templates to
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup` (and `type=recovery&next=/login/reset`).

## Prepaid credits (2026-12-10)

- The trial and plan limits are replaced by prepaid credits: 1 credit = 1 peso of usage. Usage
  cost (`usage_ledger.estimated_cost_usd_micros`) becomes credits at `CREDITS_PHP_PER_USD` (58)
  times `CREDITS_MARKUP` (2); free Edge voices cost nothing. Logic: `packages/domain/src/credits.ts`.
- Balance = sum of `credit_grants` minus usage since `tenant_quotas.credits_started_at`, read with
  the `credit_summary` database function. Every workspace gets 25 starter credits from a trigger.
- At zero the app shows the top-up screen (`Paywall.tsx`); requests return 402 `out_of_credits`.
  Customers request top-ups by email; an admin adds them under Add credits in `/admin` (negative
  amounts correct mistakes). Admins themselves are unlimited.
- Measured: a short spoken reply (GPT-5.4 Mini + ElevenLabs) used about 0.13 credits.
- Online payment is not connected. PayMongo needs a registered business (DTI + BIR) after 30
  days; a merchant of record (Paddle, Lemon Squeezy) can pay out to an individual.
- `tenant_quotas.plan_tier` and the trial columns are no longer used by the web app.
- Prices corrected 2026-12-10 from the providers' pages: GPT-5.4 Mini $0.75 / $4.50 per 1M tokens
  (was $0.40 / $1.60), GPT-5.4 $2.50 / $15, GPT-5.5 $5 / $30, GPT-5.5 Pro $30 / $180 (sources
  disagree), ElevenLabs Flash $0.05 per 1,000 characters, ElevenLabs realtime listening about
  $0.22 an hour. Re-check them whenever providers change prices: credits are billed from them.
- Customers see where credits go in the Credits drawer (click the credits pill): balance, this
  month by kind (replies, premium voice, listening, "Hey Cece" checks, streaming), recent activity
  and top-ups (`/api/cece/usage`). "Hey Cece" checks are labelled `web_wake` in usage_ledger.

## Decision pending: OpenAI data sharing and the privacy policy (noted 2026-12-10)

- The OpenAI organization is enrolled in complimentary daily tokens, with "Share inputs and
  outputs with OpenAI" enabled for all projects. Chat models cost $0.00 so far (Dec 3-9: $0.14
  total, all of it the old OpenAI voice and transcription).
- In exchange OpenAI may use that traffic, including customers' conversations with Cece, to
  improve and train its models. `/privacy` currently says providers process data only to provide
  their service, which is not accurate while sharing is on.
- To decide later: (a) keep sharing and say so in `/privacy` and at sign-up, or (b) move customer
  traffic to a project that does not share (customer replies then billed normally) and keep the
  free tokens for testing.

## Cards beside Cece, Notes and link reading (2026-12-10)

- Every action shows as a card beside her (`apps/web/src/components/ActionCards.tsx`): drafts,
  written answers and saved notes on the right and stay until dismissed; pages read or opened,
  memory saved and settings changed on the left, fading after 12 seconds unless they need a
  click. On narrow screens the cards stack under her.
- Spoken replies stay short. A longer answer goes in a `show_answer` card, and a reply that still
  runs past `TURN_LIMITS.speechChars` is cut at a sentence end, never mid-word.
- Drafts carry a kind (email, message, post, document). Only email drafts offer "Open in email app".
- Notes live in `public.workspace_notes` (migration `20261210000200_workspace_notes.sql`). They
  are read and written only by the web server with the service role, after the workspace check.
  The limits are 500 notes per workspace, 120-character titles and 4,000-character bodies. "Note
  this down: ..." is answered by a local rule without the model; the 12 newest notes go in her
  prompt.
- Links in a message (at most two) are read on the server by `apps/web/src/lib/pageReader.ts`
  before she answers. It allows only http and https on ports 80 and 443. Private, loopback and
  link-local addresses are refused, and they are checked again after every redirect (up to
  three). Reads time out after 6 seconds and stop at 1.5 MB, and only HTML or text is read.
  Facebook, Instagram, X and LinkedIn are not fetched, because they show a sign-in wall; reading
  those needs a connected account.

## Google connection: Calendar and Gmail (2026-12-10)

- Each person connects their own Google account inside a workspace from **Connections**
  (`/api/connections/google/start`, then `/callback`). This is an OAuth sign-in with PKCE, and
  its state is kept in an HttpOnly cookie for ten minutes. Tokens are AES-256-GCM encrypted
  (`lib/connections/secretBox.ts`) in `public.user_connections`, which only the service role can
  read. Disconnecting also revokes the token at Google.
- Scopes: `calendar.events`, `gmail.readonly`, `gmail.compose`. The Gmail scopes are
  *restricted*. Until Google verifies the app (which, for restricted scopes, includes a security
  assessment), people see an "unverified app" warning, and at most 100 people can connect.
- During a turn Cece may call the read-only tools `calendar_events`, `email_search` and
  `email_read`, for up to three rounds. Each call shows as a card. Adding an event
  (`propose_event`) or saving a Gmail draft happens only when the person presses the button on
  the card. Once an email has been read in a turn, open/search/maps/copy actions are dropped, so
  an email cannot get its contents sent out through a link.
- Google's user data policy forbids using this data to train AI models. Turns for anyone with
  Google connected therefore use `OPENAI_PRIVATE_API_KEY`, from an OpenAI project with data
  sharing off. Those turns do not get the free shared tokens.
- To switch it on, set these in Vercel: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
  `INTEGRATIONS_ENCRYPTION_KEY` (32 random bytes, base64) and `OPENAI_PRIVATE_API_KEY`. Also
  enable the Calendar and Gmail APIs in the Google Cloud project, and add the callback URLs to the
  OAuth client.

## Facebook Page connection (2026-12-10)

- People connect their Pages from **Connections** through Facebook Login
  (`/api/connections/facebook/start`, then `/callback`), on Graph API `v25.0`. The scopes are
  read-only: `pages_show_list`, `pages_read_engagement`, `pages_read_user_content` and
  `read_insights`. The long-lived user token and each Page token are sealed in
  `user_connections` (`provider = 'facebook'`, Pages in `metadata.pages`), and every call sends an
  `appsecret_proof`. Disconnecting deletes the app's permissions on Facebook as well.
- Tools: `page_posts` lists recent posts with their reactions, comments and shares, plus views
  for the five most engaged. `page_post` reads one post with its top comments. Views use Meta's
  newer `post_media_view` and `post_total_media_view_unique`; the old `post_impressions*`
  metrics were removed in 2026. When Meta reports no views, they show as null instead of failing.
  As with Google, turns use `OPENAI_PRIVATE_API_KEY`, and open/search/copy actions are dropped
  after Page content is read.
- Setup: the Page connection uses its own Meta app, "CeCortex Pages" (ID 1878034639856921, Facebook Login for Business), because the sign-in app cannot hold Page permissions. Vercel needs `FACEBOOK_APP_ID` (1878034639856921), `FACEBOOK_APP_SECRET` (that app's secret) and `FACEBOOK_LOGIN_CONFIG_ID` (1153367777290477, the "Cece read Pages" configuration). The Meta app
  needs the Pages use case with those permissions, and
  `https://cecortex.vercel.app/api/connections/facebook/callback` as a valid OAuth redirect URI.
  While the app is unpublished, only people with a role on the app can connect. Everyone else
  needs App Review and business verification first.

## Acting without a press (2026-12-10)

- Each person chooses in Connections → "When Cece acts" whether Cece may send emails, add
  calendar events and save Gmail drafts without them pressing the button (`profiles.auto_actions`,
  all off by default).
- Sending and adding wait ten seconds, with a countdown bar and Undo on the card. Saying "stop" or
  "cancel" stops every countdown without calling the model. Drafts save straight away.
- The server decides when an action runs on its own (`decideAutoActions` in the chat route).
  It never does when the turn read outside content (an email, a Facebook Page, a linked page),
  and an email goes out on its own only to an address that appears in the person's own message,
  notes or client memory. Otherwise the card waits for a press.
- Sending needs the new `gmail.send` scope, so people already connected see "Connect again".
  Cece sends at most 25 emails per person per day (`AUTO_SEND_DAILY_LIMIT`), counted on the
  Google connection.

## Planned: move to cecortex.com (noted 2026-12-10)

The owner plans to buy `cecortex.com`. Everything currently points at `cecortex.vercel.app`.
When the domain is bought, change these together, keep `cecortex.vercel.app` redirecting to it,
and test each sign-in and connection afterwards:

1. **Vercel:** add `cecortex.com`, with `www` redirecting to it, and set
   `SITE_URL=https://cecortex.com`. `apps/web/src/lib/siteUrl.ts` falls back to the old address only
   when `SITE_URL` is unset. Update the wording on `/privacy`, which names `cecortex.vercel.app`.
2. **Supabase Auth:** set the Site URL to `https://cecortex.com` and add `https://cecortex.com/**`
   to the redirect URLs. When custom SMTP is set up, send from an `@cecortex.com` address (still
   pending, see above).
3. **Google Cloud (project `cecortex`):**
   - Add `cecortex.com` to the consent screen's authorized domains, and update its home page,
     privacy and terms links.
   - Add `https://cecortex.com/api/connections/google/callback` to the "CeCortex connections"
     client.
   - The sign-in client uses Supabase's callback, which does not change.
4. **Meta:**
   - In both apps ("CeCortex" for sign-in, "CeCortex Pages" for Pages), update the app domains,
     site URL, and the privacy, terms and data-deletion links.
   - In CeCortex Pages, add `https://cecortex.com/api/connections/facebook/callback` to Facebook
     Login for Business → Valid OAuth Redirect URIs.
   - Sign-in still goes through Supabase's callback.
5. **Phone app:** release builds take the site address at build time (`apps/mobile/capacitor.config.ts`).
   Rebuild with the new address. Installed apps keep loading the old address, which then redirects.
6. **Cloudflare Worker:** if calls are merged, set `CECORTEX_WEB_URL` to the new address.
7. **Email:** CeCortex's own contact address (`LEGAL_CONTACT`) can then move to `@cecortex.com`.

## Cece as an assistant, not a chat window (2026-12-15)

Rules version `2026-12-15.1`, then `2026-12-15.2` (a desk is closed only when asked). Tested on `localhost` with the QA workspace, typed turns, voice muted.

What was wrong, measured with the previous rules (`2026-12-12.1`):

- "Walk me through what needs my attention first today" (a button on the Today desk) got "I do not
  have today's queue to hand. Paste the leads." She could not see leads, collections, board tasks
  or scheduled reviews, although the app holds them.
- "Remind me every Monday at nine" got "I cannot set recurring reminders here".
- "From now on, sign my emails as ..." was saved as a fact about a client named after the user,
  so it came back only when a later message shared a word with it.
- Advice was an eight-point generic list, spoken as "I have a concise plan ready".
- `cachedInputTokens` was 0 on five consecutive turns: the prompt cache never hit.

What changed:

- **Rules** (`packages/domain/src/cece-context.ts`). She is told what the job is (finish the
  request in the turn, close the loop, offer one real next step, put money and waiting customers
  first), how to advise (recommendation first, from the business's own profile and numbers) and
  how to write drafts (greeting, the fact, one ask, no padding, digits in writing).
- **Business numbers** (`apps/web/src/lib/businessSnapshot.ts`). The `business_snapshot` tool is
  offered to an owner with memory management when `INTEGRATIONS_ENCRYPTION_KEY` is set. It returns
  counts and totals only: no customer name, contact or task title is sent to the model. Source and
  campaign labels are sent, so the turn is treated as one that read outside text. It is read once
  per turn.
- **Desks.** `set_drawer` can open today, leads, boards, calendar, tasks, reports, brief and
  strategy. The first five are dropped for anyone but the owner.
- **Schedules** (`apps/web/src/lib/chat/schedules.ts`). `schedule_review` creates the same scheduled
  review the Automation desk does, for the owner only, never in a turn that read outside text. A
  briefing needs the word in the user's own message. The scheduler's answer decides what she says.
- **Standing instructions** (`apps/web/src/lib/standingInstructions.ts`). Facts saved under the
  subject "Standing instructions" are sent on every model turn inside `<preferences>` in the
  workspace block. They show in the memory drawer and are removed there. They cannot grant a
  permission: approvals stay with the server.
- **Cost.** Each action now carries only its own fields (`RESPONSE_JSON_SCHEMA` uses `anyOf`),
  earlier turns sit before the turn context, and requests carry `prompt_cache_key`.
- **Honest failures.** A model call that fails says the connection dropped, and a turn that needs
  `OPENAI_PRIVATE_API_KEY` says the key is missing. Both used to say "I didn't catch that".

Measured after, same questions, `gpt-5.4-mini`:

| | Before | After |
| --- | --- | --- |
| Input tokens per turn | about 2,540 | about 3,750 |
| Cached input tokens | 0 on 5 of 5 turns | 3,584 and 2,688 on the 2 turns whose start was unchanged |
| Output tokens, save one fact | 212 | 85 |
| Output tokens, draft plus one fact | 499 | 177 |
| Credits, the same five questions | 2.00 | 1.60 |

Three of the five "after" turns were cold: the rules were edited twice during the run and saving a
standing instruction changes the workspace block. A cold turn costs more than before (about 0.40
credits against 0.28), a warm one less (0.09 and 0.21 against 0.33 and 0.49).

Not verified, and still open:

- `business_snapshot` with real records. The local machine has no `INTEGRATIONS_ENCRYPTION_KEY`;
  the live check used a throwaway key, so leads and boards were reported as unreadable. The
  figures are covered by `apps/web/test/businessSnapshot.test.ts` only.
- `schedule_review` against the real scheduler, for the same reason. Locally it answered
  "Scheduled reviews are unavailable right now".
- Sending email. Google is not configured locally.
- **A conversation needs `OPENAI_PRIVATE_API_KEY`.** Every turn with history uses the private
  project (`needsPrivateProject` in the chat route), so without that key only the first message
  of a conversation reaches the model. Set it wherever the app runs.
- Two dev servers must not share `apps/web/.next`: start the second with `NEXT_DIST_DIR`, and
  restore `apps/web/tsconfig.json` afterwards, because Next adds the folder to `include`.

## Cleanup: one owner per decision (2026-12-15)

No behaviour was changed on purpose except the two items marked below. `AGENTS.md` at the
repository root is now the guide for agents, and `docs/SITE_MAP.md` lists every page, route,
module, table and setting.

- The chat route was 1,230 lines. It is now about 330 and only orders the steps, which live in
  `apps/web/src/lib/chat/`: `localAnswers.ts`, `modelCall.ts`, `replySchema.ts`, `turnOutcome.ts`,
  `turnEffects.ts`, `schedules.ts`.
- What she finally says was assigned in four places, each able to overwrite the last. It is
  decided once, in `settleSpokenReply`, from one ordered list of reasons.
- Which model actions may go on was an inline filter in the route. It is `permitModelActions`.
- Four functions for "the model is not answering" became one table, `WITHOUT_MODEL`.
- Nine copies of the database-id pattern became `isUuid` in `packages/domain`. The owner check
  written out in five places became `ownsDesks`. The address pattern in `guardActions` uses
  `EMAIL_ADDRESS`. Dates in a user's time zone go through `lib/localTime.ts`.
- Changed: tokens the provider counted are now recorded when a later tool round fails, not only
  when the turn completes. Changed: a turn with no tokens counted writes no usage row.
- Left alone: the dense modules for leads, boards and reviews (formatted afterwards; see the next
  section), the stricter address check at the Gmail boundary in `connections/google.ts`, and the
  `Cache-Control` header repeated in each route.

## Formatting the lead, board and review code (2026-12-15)

Prettier 3 is a root dev dependency, set by `.prettierrc.json` (120 columns, line endings left as
they are) and `.prettierignore`. `pnpm format <files>` writes and `pnpm format:check <files>`
checks. The repository has not been formatted as a whole: at 120 columns about 50 other files
would change, several of them being edited by another session.

Formatted: the 40 most compact files, all about leads, boards, scheduled reviews and reports.

- Code: `leadDesk.ts`, `leadStore.ts`, `leadCsv.ts`, `boards.ts`, `boardStore.ts`,
  `boardCalendar.ts`, `reviewTasks.ts`, `reviewStore.ts`, `reviewCalendar.ts`, `reports.ts`,
  `reportReader.ts`, `reportArchive.ts`, `reportExport.ts` in `apps/web/src/lib`; the leads,
  tasks, boards and internal reviews routes; `BoardDesk.tsx`, `LeadPanel.tsx`, `ReviewDesk.tsx`;
  `apps/api/review-clock`.
- Tests: the 18 test files for those modules in `apps/web/test`, `apps/api/test` and
  `packages/db/test`.
- Also the files written in the two changes above: the chat route, `lib/chat/*`,
  `businessSnapshot.ts`, `localTime.ts` and their tests, checked the same way.

3,070 lines became 6,329. Lines past 120 columns went from 337 to 29; the rest are long strings
and template literals, which Prettier does not break.

How it was checked to be layout only: each file's TypeScript syntax tree was compared with its
saved copy, node by node, with literal values, parentheses removed, comments in order, and JSX
text compared the way React renders it (so `{" "}` and a space on one line count as the same).
All 40 matched. The check was first shown to catch a changed string, number, comment and JSX
space. Then `pnpm typecheck` passed and all 677 tests passed.

## Taglish listening (2026-12-16)

Most owners mix Filipino and English, and every speech path was fixed to English, so Tagalog was
dropped or translated. A workspace now chooses its speech language in the Voice desk: English or
Taglish (`speech_language`, migration `20261216000100_speech_language.sql`).

`packages/domain/src/speech-language.ts` holds what each provider is told, so the paths cannot
disagree:

| Path | English | Taglish |
| --- | --- | --- |
| Browser recognition | `en-US` | `fil-PH`; anything that must stay on the device keeps `en-US`, because the on-device packs are English |
| Uploaded clips (OpenAI, Voicebox) | `language=en` | no language, and a prompt written in Taglish; OpenAI's docs do not list Tagalog |
| Streamed speech (ElevenLabs Scribe) | `language_code=en` | `language_code=fil`, sent by the server with the token |

Also:

- The wake phrase stays "Hey Cece" in English.
- Her rules tell her to answer in the user's own mix and never translate it
  (`CECE_RULES_VERSION` 2026-12-16.1). Drafts still follow the recipient's language.
- Edge's Filipino voices, Blessica and Angelo, are in the voice list. A three-letter language
  code such as `fil-PH` used to fall back to Ava.
- Common Tagalog is answered without the model: thanks ("salamat po"), stop ("wag", "teka",
  "tama na"), done ("wala na"). A trailing "po" is dropped like "please". "Oo" and "po" are no
  longer thrown away as noise.
- Tagalog words that change a request ("huwag", "hindi", "pero", "kung", "teka", "muna") send it
  to the model instead of a rule, and stop an email or event from running without a press.

Not measured: which provider writes Taglish best. No independent Taglish accuracy figure exists.
`scripts/compare-transcription.mjs` compares OpenAI (`gpt-4o-mini-transcribe` in both modes, and
`gpt-transcribe`), ElevenLabs Scribe (v2 with `fil`, v3 with `fil` plus English) and Soniox
(`stt-async-v6`) on recordings with what was said written next to each. It reports word error
rate, failures, time and cost. About 100 short requests from real owners would settle it.

Found while checking the docs:

- OpenAI says `whisper-1`, `gpt-4o-transcribe` and `gpt-4o-mini-transcribe` shut down on
  26 February 2027. The upload path uses the last two, and `gpt-transcribe` is the named
  successor. Its price was not confirmed, and `SERVER_LISTENING_USD_MICROS_PER_SECOND` would
  need it before switching.
- ElevenLabs' recorded-audio docs now recommend `scribe_v3`. Only v3 takes a second language.

## Payments are recorded by hand (decided 2026-12-18)

CeCortex does not take payments or connect a payment provider. The owner receives money their own
way and records it. A sale with a balance has a Record payment button on the Leads desk: the
owner enters what they received, and it is added to what was collected (`recordPayment` in
`apps/web/src/lib/leadDesk.ts`). Collected never goes past the sale amount, and an amount over it
is reported, not counted. A PayMongo payment-link version was built and removed the same day at
the owner's request.
