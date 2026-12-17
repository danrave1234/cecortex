# CeCortex production audit

13 December 2026 · Asia/Manila

The web app and API are live. The public address remains [cecortex.vercel.app](https://cecortex.vercel.app). No DNS, registrar, payment, or native app distribution settings changed.

| Service | Production release | Previous release |
| --- | --- | --- |
| Vercel web | `dpl_4bz4upN4WwzqVzrAJxGDH16azM5Q` | `dpl_8aXGsSuZkmG6t4poqK6qxZBM1Hw5` |
| Cloudflare `cecortex-api` | `1c67c59e-2ac8-46b0-9af9-ce0b33d7a288` | `bb769c18-a7af-4656-9391-076e56a67f78` |

## Account update

[Account](https://cecortex.vercel.app/app/account) lets signed-in users edit their display name and optional username and set or change a CeCortex password. The email address is read-only. The API preserves saved display names when creating workspaces. The database already had the required profile fields.

The account forms were exercised with a simulated Google user and mocked authentication responses at 1366, 390 and 320 pixels wide. Checks included rejected usernames, password mismatch, first password, a verification code challenge and an unavailable profile. The local production server redirected an anonymous request to sign-in and rendered the email reset form. No real credentials were changed. Live Google sign-in and verification email delivery still need an owner test.

## Evidence

- Vercel completed its production build and promotion. A separate inspection of the public hostname resolved to the new deployment ID with status Ready. The web release used 194 staged files, including project linkage. Local memory, environment files, mobile builds and signing keys were excluded.
- Cloudflare reported 100% of traffic on the new version. The [API health check](https://cecortex-api.danravekeh123.workers.dev/health) returned HTTP 200 and service status `ok`. The producer, consumer and 15-minute schedule were registered. There were zero outstanding events before rollout.
- The production build and workspace type checks passed. All 425 automated tests passed across domain (157), AI (13), database (73), API (35) and web (147).
- A local production build displayed the homepage at 1366 × 820 and 390 × 844 without horizontal overflow. On the phone layout, scrolling revealed the first example and Start free opened account creation. All four pricing contact links target `danravekeh123@gmail.com`. No signup or payment was submitted.

## Open database work

The signed-in Supabase CLI account could not access the [CeCortex project](https://supabase.com/dashboard/project/izkzpygerzehjwceefal), and the dashboard required sign-in. No production SQL was applied. A read-only schema check after promotion confirmed the memory table was present and the signup function, approval table and claim function were absent. The foreign key's deletion behavior cannot be verified through that check.

| Migration awaiting an authorized connection | Current behavior |
| --- | --- |
| [Memory revisions](../supabase/migrations/20261212000100_forget_memory_revisions.sql) | The web app checks earlier revisions in the same workspace and removes up to 64 verified records in one delete. It refuses incomplete or oversized histories. A concurrent change after verification still needs database protection. |
| [First workspace](../supabase/migrations/20261212000200_create_first_workspace.sql) | Signup uses the older sequence of writes with a membership check and a stable slug. A partial failure may require repair until the transaction is available. |
| [Google approvals](../supabase/migrations/20261213000100_google_action_approvals.sql) | Cece blocks saving Gmail drafts, sending email and adding Calendar events when it cannot record or claim an approval. After migration, regenerate approval cards and test with a consenting account. |

## Still unverified

External confirmation and reset emails, provider permissions, real Google and Messenger operations, provider data-sharing settings, device calls, and the public Android package need separate checks. Vercel's production configuration did not list a dedicated Messenger login configuration or the calls secret. No native binary was released. See the [release checklist](RELEASE_CHECKLIST.md) for acceptance tests.
