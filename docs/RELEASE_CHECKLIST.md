# CeCortex release checklist

Reviewed 13 December 2026. An unchecked item still needs evidence from the target environment. Use test accounts and synthetic client data. See [development priorities](DEVELOPMENT_PRIORITIES.md) for the current roadmap.

## What is verified locally

- The public download page recognized the Android `v0.1.0` package from the successful release workflow. The QR code appears on desktop and the download action appears directly on phones.
- Chat tests cover client recall beyond 100 active facts, names shared by clients in different workspaces, ambiguous first names, opt-outs and failed deletions. The drawer searches the workspace and pages through results 25 at a time. A phone-width browser check used 61 synthetic records.
- Database tests cover removal of earlier revisions and isolation between workspaces. Web routes check membership, role and individual permission overrides before reading or changing memory.
- Signup, confirmation, reset and optional setup retries were tested with mocked auth. A local PostgreSQL-compatible test checked duplicate submissions and forced a failure after the starter grant. It verified that the failed transaction left no grant or workspace.
- Web voice tests used synthetic audio and simulated browser permissions. The current Android build passed call handoff tests and a WebView bridge check on a clean Android 16 emulator. The emulator had no microphone input or push credentials.
- Google and Meta provider tests use simulated responses. Approval tests cover account or payload changes, automatic permission revocation, replay, missing confirmation IDs and status checks. Local database tests check role restrictions and claim behavior.
- If either connected account cannot be checked, chat uses the private project or local replies. This safeguard depends on the deployed `user_connections` migrations and project settings. It cannot establish whether sharing is disabled in the provider dashboard.
- A stop command cancels pending countdowns. Ending the conversation discards unfinished speech and pending chat responses. Neither can retract a request already sent to a provider.

## Before deploying the updated web app

- [x] Review and apply [memory revision deletion](../supabase/migrations/20261212000100_forget_memory_revisions.sql) in staging. Check that forgetting a corrected fact removes its superseded versions. Deleted versions cannot be recovered from the app. Applied 18 December 2026 in the SQL editor, inside a transaction; the live check above is still to do.
- [x] Apply [first workspace creation](../supabase/migrations/20261212000200_create_first_workspace.sql) before the new signup code. The service role needs the new function. Run two simultaneous setup requests for one fresh account and check one owner membership, one quota and one 25-credit grant. Applied 18 December 2026 in the SQL editor, inside a transaction; the live check above is still to do.
- [x] Apply [Google action approvals](../supabase/migrations/20261213000100_google_action_approvals.sql) after the existing automatic action settings migration. Review the retention period for approval records and provider IDs. Verify only the service role can access them. Promote all three reviewed migrations before the web build. Old cards must be regenerated after upgrade. Applied 18 December 2026 in the SQL editor, inside a transaction; the live check above is still to do.
- [x] Apply [speech language](../supabase/migrations/20261216000100_speech_language.sql). Applied 18 December 2026 in the SQL editor; saving Taglish and reading it back was checked from the app.

- Note: `supabase_migrations.schema_migrations` lists only migrations up to `20261209000500`, but later ones (listening engine, credit saver, speech language and others) were applied by hand. `supabase db push` would try to run them again. Record the applied versions before using the CLI.

## Before inviting businesses

- [ ] **Confirm provider settings.** [The working notes](NOTES.md#decision-pending-openai-data-sharing-and-the-privacy-policy-noted-2026-12-10) record an unresolved data sharing decision. Check both OpenAI projects, transcription and the event worker. Prefer a project with sharing disabled for customer traffic. Verify what happens if a connected account becomes unavailable during a conversation. Match the privacy notice and sign-up copy to the verified settings before collecting customer data.
- [ ] **Review the public notices.** The local drafts now describe connected Gmail, immediate draft saves, the ten-second cancellation period for automatic sends and calendar additions, call registration and its cookie. Check the sharing disclosure on signup and the connected-account commitments against the live settings. Have the owner approve the notices before publication.
- [ ] **Exercise sign-up outside the project team.** Confirm that an external test account receives both a confirmation and a reset link, reaches setup once, and gets a single grant of 25 credits. See [sign-in notes](NOTES.md#sign-in-providers-in-production-2026-12-09) for SMTP and provider review status. Check ordinary accounts separately from developer accounts.
- [ ] **Test workspace isolation.** Give two test businesses clients with the same name and different preferences. Recall and delete a fact in one workspace. Confirm the other business sees its original data and cannot read the first workspace's notes, connections or calls.

## Before advertising connected features

- [ ] **Verify Messenger access.** If Facebook Login for Business is used, configure a distinct `FACEBOOK_MESSENGER_LOGIN_CONFIG_ID` with Page grants and [Meta’s Messenger permissions](https://developers.facebook.com/docs/graph-api/reference/page/conversations/). Test the pinned API version and both Page-only and inbox connections. Check a Page with messaging access, a Page without access and ambiguous Page names. Confirm disconnect stops all reads and no Page reply is sent.
- [ ] **Verify Google receipts.** Try double submission, closing a card, Undo, revoked consent and switching Google accounts. Simulate a lost response after acceptance. Check status without sending a second request to Google. Verify drafts, the actual receiving mailbox and events in two time zones with a consenting test account.
- [ ] **Check approvals and cancellation.** Use a test calendar and mailbox. Verify manual review by default, immediate cancellation during a countdown and no new automatic action after reading outside content. Recheck permissions for users who connected before the send scope existed.
- [ ] **Verify delivery.** Pass a test event through the deployed queue with a simulated interruption. Observe one receipt and one completed outcome. The scheduled sweep runs every 15 minutes and considers pending events after two minutes and queued or processing events after 30 minutes. A worker lost after a model request can still repeat that request.
- [ ] **Test the public APK on two Android phones.** Verify the QR code while signed out. Confirm push configuration, permissions, quiet hours, answer and decline with the screen locked. Register both devices again after the update, then sign one out. Only the other phone should ring. See [Calls from Cece](CALLS.md).
- [ ] **Use a physical microphone.** In Chrome and the installed app, deny mic access once and check typing still works. Allow access and retry. Say “Remember that Mara prefers mornings” and ask “What do you remember about Mara?” Check the audible reply, then end a conversation mid-reply and confirm no late audio or new listening session. Repeat in Credit saver, on speaker and with a headset. Record the device, OS, browser or WebView version, and any missed or repeated turns.
- [ ] **Build and test iOS in Xcode.** Verify microphone access and the locked-screen handoff before offering a native iPhone download. The website currently offers Safari instructions.

## Local checks

Run `pnpm build` first so workspace packages export current JavaScript and declarations. Then run `pnpm typecheck` and `pnpm test`. The web suite uses mocked services. Native builds, real provider permissions, push delivery and deployed database policies need separate verification.
