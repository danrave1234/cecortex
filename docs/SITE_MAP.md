# CeCortex site map

Every page, API route, module, table and setting, as of 15 December 2026. [AGENTS.md](../AGENTS.md)
says how they fit together and which rules must hold. Paths under "Web app" are relative to
`apps/web/src`.

## Pages

| Address | File | Who | What it is |
| --- | --- | --- | --- |
| `/` | `app/page.tsx` | Everyone | Homepage (`components/CeCortexLandingPage.tsx`) |
| `/ai-business-assistant`, `/ai-assistant-philippines`, `/voice-assistant`, `/customer-memory` | `app/[slug]/page.tsx` | Everyone | Product information and examples |
| `/for-online-sellers`, `/for-freelancers`, `/for-salons`, `/for-catering` | `app/[slug]/page.tsx` | Everyone | Business-specific examples and draft walkthroughs |
| `/pricing`, `/guides` | `app/[slug]/page.tsx` | Everyone | Prepaid credits, email requests and practical guides |
| `/robots.txt`, `/sitemap.xml` | `app/robots.ts`, `app/sitemap.ts` | Everyone | Discovery rules and canonical public URLs in `lib/publicSite.ts`. See [launch checks](ORGANIC_LAUNCH.md). |
| `/login` | `app/login/page.tsx` | Signed out | Email or username and password, Google, Facebook |
| `/login/reset` | `app/login/reset/page.tsx` | From a reset link | Choose a new password |
| `/app` | `app/app/page.tsx` | Signed in | Cece and the desks, for the user's own workspace |
| `/app/setup` | `app/app/setup/page.tsx` | Signed in, no workspace yet | Names the business and creates its workspace |
| `/app/account` | `app/app/account/page.tsx` | Signed in | Name, username, password |
| `/admin` | `app/admin/page.tsx` | Emails in `ADMIN_EMAILS` | Accounts, credits, usage, costs, readiness |
| `/admin/voices` | `app/admin/voices/page.tsx` | Admins | The voice lab |
| `/download` | `app/download/page.tsx` | Everyone | Android download with a QR code, phone instructions |
| `/privacy`, `/terms`, `/data-deletion` | `app/*/page.tsx` | Everyone | Legal pages (`components/legal`) |

`/demo` and `/mobile` redirect to `/app` (`apps/web/next.config.ts`). Anyone else asking for
`/admin` gets a 404.

## The app at `/app`

`components/WorkspaceFoundationConsole.tsx` is the whole signed-in screen: Cece on the stage, the
conversation bar, the cards beside her and, when a desk is open, `components/StudioDesk.tsx` next
to her. `executeActions` there carries out what a chat turn returns. Chat and Settings share
`WorkspaceBrand.tsx` (the official CeCortex logo) and `SettingsWaves.tsx` (silent motion).
The desktop rail becomes a compact ribbon on smaller screens. The email, meeting and note
starters only fill the empty composer. They do not send a request until the user submits it.

Desks (lenses, defined in `lib/studioLenses.ts`). Typing `/` lists them; an exact slash command or
one of the phrases in `lib/businessCommands.ts` opens one without a model call.

| Desk | Component | Data |
| --- | --- | --- |
| `today` | `OwnerToday.tsx` | Follow-ups, deadlines, collections (owner) |
| `leads` | `LeadPanel.tsx` | `/api/cece/leads` (owner) |
| `boards`, `calendar` | `BoardDesk.tsx` | `/api/cece/boards` (owner) |
| `tasks` | `TaskDesk` in `ReviewDesk.tsx` | `/api/cece/tasks`: scheduled reviews (owner) |
| `reports` | `ReportDesk` in `ReviewDesk.tsx` | A spreadsheet read in the browser (`lib/reports.ts`, `lib/reportReader.ts`) |
| `notes`, `brief`, `strategy` | `NotesPanel.tsx`, with `BusinessBrief.tsx` | `/api/cece/notes`; the briefing and strategy views are built from notes |
| `memory` | `ClientMemoryPanel.tsx` | `/api/cece/memory` |
| `connections` | `ConnectionsPanel.tsx` | `/api/connections` |
| `settings` | Full-screen Settings → Appearance (`SettingsAppearance.tsx`, `SettingsWaves.tsx`) | Theme and look saved on this device. Silent previews respect reduced motion. Cards remain mounted, accessible from Cards, with pending Undo always available. Back restores the prior desk and chat draft. |
| `voice`, `profile` | Voice & language and Business profile in `StudioDesk.tsx` | `/api/cece/workspace-settings`, `/api/cece/config` |
| `microphone` | Microphone in `StudioDesk.tsx` | Input device, conversation mode, wake phrase and call setup information |
| `accountSettings` | Settings → Account & app in `StudioDesk.tsx` | Account, app links, admin access when authorized and sign out |
| `usage` | `CreditHistory.tsx` | `/api/cece/usage` |
| `notifications` | `NoticePanel` in `OwnerNotifications.tsx` | `/api/cece/notifications` (owner) |

Other components: `ActionCards.tsx` (the cards a turn shows), `CeceLook.tsx` with `lib/ceceLooks.ts`
(how she is drawn), `CeceCall.tsx` (an incoming call from her), `AppUpdateSettings.tsx` and
`NativeAppFlag.tsx` (inside the phone app), `auth/*` (sign-in, setup, paywall), `admin/*`.

## API routes (web app)

Every `/api/cece/*` route starts with `authorizeCeceRequest(request, kind)`, which requires a
signed-in user, refuses cross-site requests, limits body size and rate per account, then
`resolveWorkspace`. "Owner" means `ownsDesks`: the owner with memory management.

| Route | Methods | Who | What it does |
| --- | --- | --- | --- |
| `/api/cece/chat` | POST | Member | One turn with Cece. See AGENTS.md |
| `/api/cece/tts` | POST | Member | Speaks one line |
| `/api/cece/transcribe` | POST | Member | Turns an uploaded clip into text, in English |
| `/api/cece/stream-token` | POST | Member | A single-use token for streamed listening; charges the prepaid seconds |
| `/api/cece/stream-usage` | POST | Member | Reports listening time beyond the prepaid part |
| `/api/cece/config` | GET | Member | The server's default voice and model and which voice services it can reach |
| `/api/cece/workspace-settings` | GET, POST | Member; model: admins | Voice, listening engine, credit saver, business profile, chat model |
| `/api/cece/credits` | GET | Member | Balance and credit-saver state |
| `/api/cece/usage` | GET | Member | Where the credits went: this month by kind, recent activity, top-ups |
| `/api/cece/memory` | GET, POST, DELETE | Memory read or manage | Saved client facts: list, search, add, remove one by id |
| `/api/cece/notes` | GET, POST, PATCH, DELETE | Member | Workspace notes |
| `/api/cece/notifications` | GET | Owner | The notice feed: urgent events, due reviews, low credits, follow-ups |
| `/api/cece/leads` | GET, POST | Owner | Leads and campaign spend, encrypted |
| `/api/cece/boards` | GET, POST | Owner | Board tasks, and calendar sync with a preview and approval |
| `/api/cece/tasks` | GET, POST | Owner | Scheduled reviews: create, edit, pause, resume, done, cancel |
| `/api/connections` | GET | Signed in | Whether Google and Facebook are set up and connected |
| `/api/connections/settings` | GET, POST | Signed in | What Cece may do without a press (`lib/autoActions.ts`) |
| `/api/connections/google/start`, `/callback`, `/disconnect` | GET, GET, POST | Signed in | Connects a Google account (PKCE, state in an HttpOnly cookie) |
| `/api/connections/google/draft`, `/event`, `/send` | POST | Signed in | Carries out one approved Google write (`lib/connections/googleApprovals.ts`) |
| `/api/connections/facebook/start`, `/callback`, `/disconnect` | GET, GET, POST | Signed in | Connects Facebook Pages |
| `/api/calls` | GET, POST | Member | Recent calls; "call me now" |
| `/api/calls/[callId]` | GET, POST | The called user | Reads a call; answer, decline, end |
| `/api/calls/devices` | POST, DELETE | Signed in | Registers or removes a phone that can ring |
| `/api/calls/event` | POST | Bearer `CECORTEX_CALLS_SECRET` | The Worker asks for a member to be rung about an urgent event |
| `/api/internal/reviews` | POST | Bearer `CECORTEX_REVIEW_SECRET` | Runs due scheduled reviews (called every 15 minutes) |
| `/api/admin/voice-test` | POST | Admins | Tries a voice in the lab |
| `/auth/callback`, `/auth/confirm`, `/auth/signout` | GET, GET, POST | Sign-in flow | Session exchange, email links, sign-out |
| `/download/android` | GET | Everyone | Forwards to the newest Android build |

## Modules (web app, `lib/`)

Access and accounts

| Module | What it holds |
| --- | --- |
| `ceceAccess.ts` | Who may call a route and for which workspace; request limits; `guardActions` |
| `session.ts`, `supabase/*` | The signed-in user; Supabase clients for the browser, the session and the service role |
| `userWorkspaces.ts`, `loadWorkspaces.ts` | A user's workspaces and what the page is given about them |
| `ownerDesks.ts` | `OWNER_DESKS` and `ownsDesks` |
| `admin/*` | Who is an admin, dashboard data, readiness checks |
| `accountProfile.ts`, `signInSteps.ts`, `siteUrl.ts` | Account page, sign-in steps, the public address |

A turn with Cece

| Module | What it holds |
| --- | --- |
| `chat/localAnswers.ts` | Rules that answer without the model; what she says when it is away |
| `chat/guardrails.ts`, `boundedText.ts` | Bounded input, tool arguments and reply checks |
| `chat/agentContext.ts` | Selected facts, standing instructions, notes, linked pages and prompt assembly |
| `chat/agentRuntime.ts`, `chat/toolGateway.ts` | [Chat runtime](CHAT_RUNTIME.md), read permissions, tool rounds, usage and stopping conditions |
| `chat/modelCall.ts` | One streamed OpenAI round |
| `chat/replySchema.ts` | The reply's JSON schema and its conversion to actions |
| `chat/turnOutcome.ts` | Which actions may go on, what runs without a press, what she finally says |
| `chat/turnEffects.ts` | Saving facts and notes, setting schedules |
| `chat/schedules.ts` | Reminders and recurring reviews asked for in chat |
| `cecePersona.ts` | Assembles the prompt from `packages/domain/src/cece-context.ts` |
| `ceceActions.ts` | Every action and card type shared by server and page |
| `ceceClientMemory.ts`, `memoryRequests.ts` | Saved facts; recognising recall, save and forget requests |
| `standingInstructions.ts` | How the workspace asked her to work, sent on every turn |
| `businessSnapshot.ts` | The `business_snapshot` tool: counts and totals from the owner's records |
| `turnNotes.ts`, `pageReader.ts` | The notes a turn carries; reading a linked page safely |
| `autoActions.ts` | What may run without a press, and when an address is trusted |
| `assistantUsage.ts` | Credits: allowance before a paid call, usage after |
| `workspaceSettings.ts`, `ceceServerConfig.ts` | A workspace's voice, model and profile; the server's defaults |

Voice

| Module | What it holds |
| --- | --- |
| `ceceTtsServer.ts`, `voiceOptions.ts` | Speaking: ElevenLabs, Edge, local Voicebox; which clips cost money |
| `speechEngine.ts` | The page's listening and speaking state machine |
| `streamingStt.ts`, `onDeviceSpeech.ts`, `wakeWord.ts`, `speechSilenceGuard.ts` | Streamed listening, browser recognition, "Hey Cece", silence handling |
| `ceceConversation.ts` | Dropping a turn the user cancelled |

Connected accounts (`connections/`)

| Module | What it holds |
| --- | --- |
| `google.ts`, `googleTools.ts`, `googleApprovals.ts` | Google sign-in and tokens, read tools, approved writes |
| `mcpReference.ts` | Optional owner-only MCP resource reader |
| `facebook.ts`, `facebookGraph.ts`, `facebookTools.ts`, `facebookMessenger.ts` | Pages, Graph calls, read tools, the Page inbox |
| `secretBox.ts` | AES-256-GCM sealing with `INTEGRATIONS_ENCRYPTION_KEY` |
| `calendarTime.ts`, `routes.ts`, `appReturn.ts` | Date checks, shared route helpers, returning to the phone app |

The owner's records

| Module | What it holds |
| --- | --- |
| `leadDesk.ts`, `leadStore.ts`, `leadCsv.ts` | Lead rules and reports, encrypted storage, CSV import |
| `boards.ts`, `boardStore.ts`, `boardCalendar.ts` | Board tasks, their storage, calendar sync |
| `reviewTasks.ts`, `reviewStore.ts`, `reviewCalendar.ts` | Scheduled reviews: timing rules, storage and sweep, calendar files |
| `reports.ts`, `reportReader.ts`, `reportArchive.ts`, `reportExport.ts` | Reading and analysing a spreadsheet in the browser |
| `businessBrief.ts`, `ownerNotices.ts` | The business briefing and the notice feed |
| `businessCommands.ts`, `studioLenses.ts`, `workspaceGuidance.ts` | Typed commands, the desks, guidance text |
| `localTime.ts` | The day and minute in a user's time zone |

Calls and the phone app

| Module | What it holds |
| --- | --- |
| `calls/calls.ts`, `calls/push.ts`, `calls/routes.ts`, `calls/client.ts` | Call records, ringing through FCM and APNs, route helpers, the page's side |
| `nativeShell.ts`, `androidRelease.ts` | Running inside the phone app; the newest Android build |

Other: `ceceLooks.ts` (her looks), `viewTransition.ts`, `googleCard.ts`, `creditTopUps.ts`,
`emailAddress.ts`.

## Shared packages

`packages/domain/src` (pure, no I/O)

| Module | What it holds |
| --- | --- |
| `cece-context.ts` | Cece's rules, the workspace and turn blocks, fact selection, the novelty check |
| `cece-quick-replies.ts` | Whole-message turns answered without the model |
| `heard-speech.ts`, `spoken-text.ts` | Redaction and mis-heard speech; rewriting text for a voice |
| `ai-guard.ts` | Length limits, history cleaning, safe addresses, `isUuid`, rate limiting, cross-site checks |
| `tenant-memory.ts` | `TenantContext`, fact storage rules, document chunking |
| `roles-permissions.ts`, `tenant-schemas.ts`, `branding-assistant.ts` | Roles and permissions, tenant input schemas, branding |
| `credits.ts`, `usage-accounting.ts`, `assistant-limits.ts` | Credits, the usage ledger, allowances |
| `cece-calls.ts`, `proactive-call-policy.ts` | Call lifecycle; when she may ring |
| `events-integrations.ts`, `ai-routing.ts`, `audit.ts`, `sign-in.ts` | Inbound events, model routing settings, audit entries, sign-in identifiers |

`packages/ai/src`: `router.ts` (the Worker's model router with failover), `providers/openai.ts`,
`providers/workers-ai.ts`, `pricing.ts` (prices per model, including cached input),
`memory-embeddings.ts`.

`packages/db/src`: `repository.ts` and `supabase-repository.ts` (tenants, members, usage, events),
`tenant-memory-repository.ts` and `supabase-tenant-memory-repository.ts` (facts and documents),
`memory-repository.ts` (in-memory twin for tests).

## The Worker (`apps/api`)

`src/index.ts` wires three handlers: `fetch` (the routes below, in `src/app.ts`), `queue`
(`src/event-processor.ts`: triage and analysis of inbound events, and ringing a member through the
web app), and `scheduled` (every 15 minutes: the review sweep and the event retry sweep).

| Route | What it does |
| --- | --- |
| `GET /health` | Liveness |
| `GET /webhooks/facebook`, `POST /webhooks/:provider`, `POST /webhooks/custom/:integrationId` | Webhook verification and signed inbound events (`src/webhook-security.ts`) |
| `POST /v1/tenants`, `GET /v1/tenants`, `GET /v1/tenants/:tenantId` | Create and read tenants |
| `GET .../members`, `POST .../invitations`, `PATCH .../members/:userId` | Membership |
| `PATCH .../branding`, `PATCH .../assistant` | Branding and assistant identity |
| `GET`, `PUT .../preferences/me` | A member's delivery and call preferences |
| `POST .../calls/evaluate` | Whether a call would be placed for an event |
| `GET`, `POST .../usage` | Usage ledger (writes need `CECORTEX_INTERNAL_API_KEY`) |
| `GET .../audit-logs` | Audit log |
| `GET`, `POST .../integrations` | Inbound integrations |
| `GET .../events`, `GET .../events/:eventId`, `POST .../events/:eventId/replay` | Cloud events |
| `GET`, `PATCH .../ai-routing` | Per-tenant model routing |

`apps/api/review-clock` is a separate Worker with only a cron: it posts to the web app's
`/api/internal/reviews`.

## Database (`supabase/migrations`)

Row-level security is enabled and forced. A signed-in user's tenant comes from the JWT; server
code uses the service role and filters every query by the tenant it resolved.

| Table | Holds |
| --- | --- |
| `tenants`, `tenant_memberships`, `tenant_invitations` | Workspaces and who belongs to them |
| `tenant_branding`, `tenant_assistant_settings` | Colours and names; voice, model, business profile, listening engine, credit saver, speech language |
| `tenant_quotas`, `usage_ledger`, `credit_grants` | Limits, every charged use, credit top-ups |
| `tenant_integrations`, `tenant_ai_routing_settings` | Inbound integrations; the Worker's model routing |
| `profiles`, `user_delivery_preferences` | A user's name, username and auto-actions; quiet hours and call preferences |
| `user_connections` | Connected Google and Facebook accounts, tokens sealed |
| `google_action_approvals` | Proposed Google writes awaiting a single claim |
| `memory_facts` | Saved facts, including standing instructions |
| `knowledge_documents`, `knowledge_chunks` | Uploaded documents in chunks. Built, not yet used by the web chat |
| `workspace_notes` | Notes. Also the owner's lead and campaign-spend records, sealed, under reserved titles |
| `owner_review_tasks` | Scheduled reviews and board tasks, sealed |
| `cloud_events`, `event_processing_attempts` | Inbound events and their processing |
| `cece_calls`, `push_devices` | Calls from Cece and the phones that can ring |
| `audit_logs` | Audit trail |

## Settings

Names only. Values live in Vercel, in the Worker's secrets, or in `apps/web/.env.local`, which
agents do not read. `.env.example` describes most of them.

| Purpose | Names |
| --- | --- |
| Sign-in and database | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`), `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_AUTH_PROVIDERS`, `SITE_URL`, `ADMIN_EMAILS` |
| The model | `OPENAI_API_KEY`, `OPENAI_PRIVATE_API_KEY` (needed for any turn with history), `OPENAI_MAIN_MODEL` |
| Voice | `ELEVENLABS_API_KEY`, `CECE_TTS_PROVIDER`, `CECE_VOICE`, `VOICEBOX_URL` (local only) |
| Credits | `CREDITS_PHP_PER_USD`, `CREDITS_MARKUP` |
| Connected accounts and sealed records | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_LOGIN_CONFIG_ID`, `FACEBOOK_MESSENGER_LOGIN_CONFIG_ID`, `INTEGRATIONS_ENCRYPTION_KEY` (also needed for leads, boards and scheduled reviews) |
| Optional [business reference](CHAT_RUNTIME.md) | `CECE_MCP_TENANT_ID`, `CECE_MCP_OWNER_ID`, `CECE_MCP_ENDPOINT`, `CECE_MCP_RESOURCE`, `CECE_MCP_TOKEN` |
| Calls | `CECORTEX_CALLS_SECRET`, `FCM_SERVICE_ACCOUNT_JSON`, `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` |
| Scheduled reviews | `CECORTEX_REVIEW_SECRET` (web app and the Worker that calls it) |
| Worker only | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `CECORTEX_INTERNAL_API_KEY`, `CF_AI_GATEWAY_BASE_URL`, `CF_AI_GATEWAY_ID`, `FACEBOOK_WEBHOOK_VERIFY_TOKEN`, `CUSTOM_WEBHOOK_SECRET`, `CECORTEX_WEB_URL` |
| Building | `NEXT_DIST_DIR` (a second dev server's build folder), `CECORTEX_APP_URL` and `CECORTEX_RELEASE` (the phone app) |

`scripts/compare-transcription.mjs` compares speech-to-text providers on recordings (see `docs/NOTES.md`).
`scripts/push-vercel-env.ps1` and `scripts/push-worker-secrets.ps1` copy settings to Vercel and to
the Worker without printing them.

## Tests

| Where | What they cover |
| --- | --- |
| `apps/web/test` (44 files) | Routes driven through their handlers with providers mocked; the rules of leads, boards, reviews, reports, memory, connections |
| `apps/web/test/chat.test.ts`, `chat-assistant.test.ts` | The chat route end to end with the model's reply supplied |
| `apps/web/test/chat-runtime.test.ts`, `agent-runtime.test.ts`, `mcp-reference.test.ts` | Turn boundaries, provider failures, tool budgets and the MCP client |
| `apps/web/test/chat-turn-outcome.test.ts` | The decisions of a turn, each where it is made |
| `apps/api/test` | The Worker's API, webhooks, event processing, security |
| `packages/domain/test` | The prompt, quick replies, redaction, limits, calls |
| `packages/db/test` | Migrations and row-level security in PGlite; repositories |
| `packages/ai/test` | The router and prices |

## Releases

The web app deploys from Vercel (`apps/web/vercel.json`). The Android app is built by
`.github/workflows/mobile-release.yml`; see `apps/mobile/README.md`.
