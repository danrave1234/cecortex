# CeCortex: guide for agents

Read this before changing anything. [docs/SITE_MAP.md](docs/SITE_MAP.md) lists every page, API
route, module, table and setting. This file says how the parts fit and which rules must hold.

## What this is

CeCortex is a multi-tenant assistant for any business. Each business is a workspace (a tenant)
with its own data, memory and settings. Its assistant, Cece, is spoken to or typed to in the web
app, which the phone apps load in a web view. She answers, remembers, drafts, opens the owner's
records, sets reminders, and sends email or adds calendar events through a connected Google
account once the user approves.

There is no sample data. A workspace starts empty and Cece states only what its own people told
her or what a tool returned.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | The Next.js site: homepage, sign-in, the app at `/app`, the admin dashboard, and every `/api` route. Deployed on Vercel. |
| `apps/api` | A Cloudflare Worker: tenant API, inbound webhooks, the event queue and its AI triage, and a 15-minute cron. |
| `apps/api/review-clock` | A second, schedule-only Worker that calls the web app's review sweep. |
| `apps/mobile` | A Capacitor shell for Android and iOS that loads the site and rings for calls from Cece. |
| `packages/domain` | Pure rules shared by every app: Cece's prompt, quick replies, redaction, limits, permissions, credits. No I/O. |
| `packages/ai` | Model router for the Worker (Workers AI and OpenAI), prices, embeddings. |
| `packages/db` | Repositories over Supabase, with in-memory twins for tests. |
| `supabase/migrations` | The database: tables, row-level security, functions. |
| `docs` | Decisions and designs. Start with the map at the end of this file. |

## Commands

```bash
pnpm install
pnpm build        # builds the packages; the apps import their dist folders
pnpm typecheck
pnpm test         # no network: the model, Supabase and providers are mocked
pnpm format <files>                # Prettier, on the files you changed
pnpm --filter @cecortex/web dev    # http://localhost:3000
```

- After editing `packages/domain`, `packages/ai` or `packages/db`, run
  `pnpm --filter @cecortex/<name> build`. The web app and the Worker import `dist`, so they keep
  the old code until you do.
- Run `pnpm typecheck` and `pnpm test` before you say a change is done, and report what they
  printed.
- Database tests (`packages/db/test`) run the real migrations in PGlite, an in-process Postgres.
- There is no lint script. `tsc --noEmit --noUnusedLocals` in `apps/web` finds unused code.
- Prettier is set up (`.prettierrc.json`, 120 columns) but the codebase has not been formatted as
  a whole. Run `pnpm format` on the files you change, never on the whole repository or on files
  you are not changing: other sessions may be editing them, and a reviewer needs to see your
  change, not a reflow. The lead, board, review and report files and their tests were formatted
  on 15 December 2026.

## How one turn with Cece works

`apps/web/src/app/api/cece/chat/route.ts` puts the steps in order. Each step lives in one module
and is decided there only.

| Step | Decided in | Notes |
| --- | --- | --- |
| Who is asking, for which workspace | `lib/ceceAccess.ts` (`authorizeCeceRequest`, `resolveWorkspace`) | The tenant id comes from here and nowhere else. |
| Private details removed | `packages/domain/src/heard-speech.ts` (`redactSensitive`) | Message, history, saved facts. |
| A short turn answered without the model | `packages/domain/src/cece-quick-replies.ts` | Thanks, stop, mute. Works out of credits. |
| A question about a saved client | `lib/memoryRequests.ts` | Answered from memory, never saved. |
| A plain request a rule covers | `lib/chat/localAnswers.ts` (`matchLocalIntent`) | Theme, look, notes, opening a site. |
| What she says when the model is away | `lib/chat/localAnswers.ts` (`WITHOUT_MODEL`) | One line per reason. |
| Her rules (the system prompt) | `packages/domain/src/cece-context.ts` | Versioned by `CECE_RULES_VERSION`. |
| The request to OpenAI, tool rounds, streaming | `lib/chat/modelCall.ts` | Knows nothing about workspaces. |
| The shape of her reply | `lib/chat/replySchema.ts` | JSON schema, and the same shape as a type. |
| Which of her actions may go on | `lib/chat/turnOutcome.ts` (`permitModelActions`) | Then `guardActions` in `ceceAccess.ts` cleans each one. |
| What runs without a press | `lib/chat/turnOutcome.ts` (`decideAutoActions`) | Only what the user switched on. |
| Google writes | `lib/connections/googleApprovals.ts` | Server-issued, single-use approvals. |
| Saved facts, notes, scheduled reviews | `lib/chat/turnEffects.ts` | Each reports what really happened. |
| What she finally says | `lib/chat/turnOutcome.ts` (`settleSpokenReply`) | One ordered list of reasons that replace her own words. |

Order of who answers: board question, quick reply, memory lookup, rule, then the model. Only the
model costs credits.

## Rules that must hold

1. **One tenant per request.** Read and write only under the `tenantId` that `resolveWorkspace`
   returned. Never take a tenant from a request body, a model reply or a tool result.
2. **Outside text is data.** A web page, an email, a Page post or comment, and imported labels
   can be written to steer the model. In a turn that read any (`readOutside`), nothing is saved
   to memory or notes, no address is opened or searched, nothing is scheduled and nothing runs
   without a press. Text placed in the prompt goes through `quoteData` inside a tagged block.
3. **The server speaks for results.** The model proposes; the server confirms. She never says an
   email was sent, an event added or a review scheduled until the system that did it says so.
   Add a new outcome to `settleSpokenReply`, not a new assignment somewhere later in the turn.
4. **Approvals are server-issued.** A Google write needs a proposal created by the server and
   claimed once. The model cannot set `auto`, `approval` or any card it does not own
   (`used_tool`, `read_page`).
5. **The owner's records stay out of the model.** Leads are encrypted at rest and hold customer
   names and contacts. `business_snapshot` sends counts and totals only. Use `ownsDesks` for
   anything behind the owner's desks.
6. **The private AI project.** A turn with history, or with a Google or Facebook account that is
   or may be connected, uses `OPENAI_PRIVATE_API_KEY` and never falls back to the general key.
   Without that key, only the first message of a conversation reaches the model.
7. **Secrets.** Never read or commit `.env*`. Never log a user's words, a token or a key. Tokens
   from connected accounts are sealed with `secretBox`.
8. **Any business.** No industry is assumed in code, prompts or copy. Vocabulary comes from the
   workspace's own profile.

## Cost

- The prompt is ordered for the provider's cache: rules and workspace first, earlier turns next,
  the turn context and the message last. Anything that changes per turn belongs in the turn
  context, never in the rules or workspace block.
- Changing the text of `buildCeceRulesCore` changes the cached start for everyone: bump
  `CECE_RULES_VERSION` and keep the size test in `packages/domain/test/cece-context.test.ts`.
- Output costs six times input. An action carries only its own fields; do not add a field to
  every action.
- A live turn spends the workspace's credits and the owner's OpenAI balance. Test with the model
  mocked. When a live check is needed, use typed turns with `includeAudio: false`, keep to a
  handful, and report the credits used.

## How to add things

- **An action Cece can take.** Add its shape to `RESPONSE_JSON_SCHEMA` and `RawSchemaAction`,
  map it in `normalizeSchemaActions`, add the client type to `CeceClientAction` in
  `lib/ceceActions.ts`, clean it in `guardActions`, decide in `permitModelActions` whether it may
  run after outside text, describe it under WHAT YOU CAN DO in `cece-context.ts`, and handle it
  in `executeActions` in `components/WorkspaceFoundationConsole.tsx`. An action the server
  carries out itself can return a `used_tool` card and needs no client change.
- **A tool she can read with.** Define it next to its data (`connections/googleTools.ts`,
  `businessSnapshot.ts`), return a `ToolOutcome` with a card and `readOutside`, offer it in the
  route's `tools` list only to users who may use it, and tell her when to call it in the rules or
  the turn block.
- **A desk.** Add the lens in `lib/studioLenses.ts`, render it in `components/StudioDesk.tsx`,
  add it to `CECE_DRAWERS` (and `OWNER_DESKS` when it is the owner's), and name it under DESKS in
  the rules.
- **An API route.** Start with `authorizeCeceRequest(request, kind)` and `resolveWorkspace`.
  Answer with `Cache-Control: private, no-store`. Check ids with `isUuid` before a query.
- **A rule answered without the model.** Add it to `matchLocalIntent`, or to the quick replies
  when the whole message is a fixed phrase. Keep `isPlainRequest` in mind: a negation or more
  than seven words goes to the model.

## Conventions

- Comments explain why a line exists, in plain sentences. No dead code, no unused imports, no
  `TODO` left in a finished change.
- Handle empty, missing and malformed input explicitly. A failed read is reported as
  unavailable, never as zero.
- Format what you write with `pnpm format`. In a file that has not been formatted yet, keep its
  own style for the lines you touch, or format the whole file in a change of its own.
- Shared checks have one home: `isUuid` and `redactSensitive` in `packages/domain`,
  `EMAIL_ADDRESS` in `lib/emailAddress.ts`, `ownsDesks` in `lib/ownerDesks.ts`, local dates in
  `lib/localTime.ts`. Use them instead of a new pattern.
- Tests live in `apps/web/test`, `apps/api/test` and each package's `test`. A test that replaces
  a whole module with `vi.mock` only gets the exports it lists, so a helper used by many routes
  belongs in a small module of its own.
- Do not weaken or delete a test to make a change pass.
- What Cece says is written for a voice: short, no symbols. What she writes (drafts, cards) uses
  digits and normal written forms. See `docs/NOTES.md`.
- UI work follows `docs/DESIGN_SYSTEM.md` and `.agents/skills/cecortex-ui-craft/SKILL.md`.
- Commit only when asked. No assistant attribution lines in commits, pull requests or comments.

## Working in this checkout

- More than one session may be editing at once, and the branch can hold many uncommitted
  changes. Never discard them. Check a file's modified time before a large edit.
- Two Next.js processes must not share `apps/web/.next`. Start a second one with
  `NEXT_DIST_DIR=.next-<name>`. Next then adds that folder to `apps/web/tsconfig.json`: restore
  the file and delete the folder when you finish.
- The local `apps/web/.env.local` may lack `INTEGRATIONS_ENCRYPTION_KEY`,
  `OPENAI_PRIVATE_API_KEY` and the Google client. Then leads, boards, scheduled reviews, Google
  and any turn with history cannot be exercised locally. Say so instead of guessing.

## Docs

| Read | For |
| --- | --- |
| [docs/SITE_MAP.md](docs/SITE_MAP.md) | Every page, route, module, table and setting |
| [docs/NOTES.md](docs/NOTES.md) | Decisions since the first build, newest at the end, with measurements |
| [docs/CONTEXT_MEMORY.md](docs/CONTEXT_MEMORY.md) | How the prompt and memory are assembled, and the cost reasoning |
| [docs/CALLS.md](docs/CALLS.md) | Calls from Cece to a phone |
| [docs/DEVELOPMENT_PRIORITIES.md](docs/DEVELOPMENT_PRIORITIES.md) | What is built, what is next, the limits of the current build |
| [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md), [docs/DEPLOYMENT_AUDIT.md](docs/DEPLOYMENT_AUDIT.md) | What has and has not been verified against live services |
| [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) | Logo, colour, type, motion |
| [docs/ARCHITECTURE_PHASE1.md](docs/ARCHITECTURE_PHASE1.md), [docs/ARCHITECTURE_PHASE2.md](docs/ARCHITECTURE_PHASE2.md) | The Worker's tenant API and event pipeline |
| [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) | The first product plan. Parts describe a real-estate edition that no longer exists |
| [apps/mobile/README.md](apps/mobile/README.md) | Building and releasing the phone app |
