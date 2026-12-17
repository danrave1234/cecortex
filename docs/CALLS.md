# Calls from Cece

Cece rings the user's phone through the CeCortex app, like a WhatsApp call. It is an app call,
not a phone number or SMS. The phone rings even when the app is closed. The user answers and
talks with Cece live; she opens with what the call is about.

## How a call works

1. **Something urgent arrives.** The events worker (`apps/api`) triages it and checks the
   owner's call preferences (`evaluateProactiveCallDecision`). If they allow a call, it posts to
   the web app's `/api/calls/event`, signed with `CECORTEX_CALLS_SECRET`.
   **Call me now** in the app posts to `/api/calls` instead, as a test call.
2. **The web app decides again and rings** (`apps/web/src/lib/calls/calls.ts`):
   - It applies `planCeceCall` (`packages/domain/src/cece-calls.ts`): the urgency threshold,
     allowed categories, quiet hours in the user's time zone, the cooldown since the last call,
     and the "calls on" switch.
   - A test call skips those rules but still needs a phone that can ring.
   - It stores a `cece_calls` row (her opening line, ring window 45 s), then pushes to every
     phone in `push_devices`. Android gets a high-priority FCM data message; iPhone gets an
     APNs VoIP push over HTTP/2.
   - Tokens the push service rejects are deleted. If no phone took the push, the call is marked
     failed.
3. **The phone rings.**
   - **Android:** `CeceMessagingService` → `CallController.ring` posts a CallStyle incoming-call
     notification. It has a ringtone that repeats until the call is answered or declined, and a
     full-screen intent to `IncomingCallActivity`, a ringing screen over the lock screen. It
     stops after the ring window.
   - **iPhone:** `CeceCallCenter` reports the push to CallKit, as iOS requires for every VoIP
     push, and the system call screen rings.
4. **The user answers.** The app opens on `/app` (over the lock screen on Android). The page
   (`components/CeceCall.tsx`) does four things:
   - marks the call answered (`/api/calls/[id]`);
   - tells the user's other Android phones to stop ringing;
   - adds her opening line to the conversation, speaks it, and listens;
   - starts `OngoingCallService` on Android, a microphone foreground service that keeps the
     call going with the screen off.

   A green in-call bar shows the time and **End**.
5. **The call ends** in one of these ways: the user taps End (in the bar, the message bar, or
   the ongoing-call notification), Cece ends the conversation, or nobody speaks for a while.
   The call is marked ended. A declined call is reported from the ringing screen with the web
   view's own session cookies. A call nobody answers counts as missed when the ring window
   passes.

### The voice path: Cece's existing listening, thinking and speaking

The live call reuses the console's own conversation: streaming speech-to-text, `/api/cece/chat`
and her TTS voice. It does not use a realtime speech-to-speech API.

Costs per minute of talk, at list prices on 2026-12-10:

| Option | Cost per minute | Notes |
| --- | --- | --- |
| This pipeline with Edge voices | about $0.01 | |
| This pipeline with ElevenLabs Flash | about $0.025–0.03 | |
| OpenAI `gpt-realtime-mini` | about $0.015 and up | The whole conversation is billed again each turn, so long calls cost more. |
| OpenAI `gpt-realtime` | about $0.05 and up | |

The pipeline also keeps four things a realtime API would not:
- Cece's chosen voice;
- her tools (calendar, email, Facebook, notes, cards);
- credit accounting;
- Credit saver, which falls back to free browser listening.

Latency is about 1–1.5 s per turn, against under a second for realtime. If that gap matters,
`gpt-realtime-mini` is the option to try first. It would need its own voice and its own copy of
the tools.

### Why the Android ring does not use Telecom (ConnectionService)

A self-managed ConnectionService, or Jetpack `core-telecom`, would put the call in the system's
call list and route it to Bluetooth and the car. It also switches the phone into call audio
mode, where the web view's speech playback can go to the earpiece. That could not be tested
here. `core-telecom` also needs Kotlin coroutines, and this app is Java. The ring therefore uses
the CallStyle notification with a full-screen intent, which Android requires a calling app to
have anyway. Adding Telecom is a follow-up to try on a device.

### iPhone: CallKit rings, the app talks

A web view cannot use the microphone while a CallKit call holds the audio session. On iPhone,
CallKit therefore only rings:
- **Phone unlocked:** after Answer, the app comes forward, the CallKit call is closed, and the
  page talks.
- **Phone locked:** the user answers on the call screen, then taps the CeCortex button and
  unlocks.

Lock-screen talk without unlocking would need native audio (AVAudioEngine) in Swift, streamed
to the server.

The iOS code (`apps/mobile/ios/App/App/Cece*.swift`) has not been built: it needs a Mac with
Xcode. Expect to fix small compile errors on the first build.

## What the owner sets up

None of this was done from here. Each step needs your own accounts.

### 1. Database

Apply `supabase/migrations/20261210000600_cece_calls.sql` to the Supabase project. It adds
`push_devices` and `cece_calls`, readable only by the service role.

### 2. Firebase (Android ringing)

1. In the Firebase console (console.firebase.google.com), create a project, or use an existing
   one.
2. Add an Android app with package name `com.cecortex.app`.
3. Download `google-services.json`:
   - Local builds: put it in `apps/mobile/android/app/google-services.json`. It is gitignored.
   - Release builds: in GitHub, add the repository secret
     `CECORTEX_ANDROID_GOOGLE_SERVICES_JSON_BASE64`, the file base64-encoded. PowerShell:
     `[Convert]::ToBase64String([IO.File]::ReadAllBytes("google-services.json"))`.
4. In Project settings > Service accounts, generate a new private key (a JSON file). Set it in
   Vercel as `FCM_SERVICE_ACCOUNT_JSON`, either the raw JSON or base64. It is a secret: paste
   it yourself, and keep the file out of the repository.
5. Cloud Messaging must use the HTTP v1 API, which is the default for new projects.

### 3. Apple (iPhone ringing)

These steps need an Apple Developer Program membership and a Mac.

1. In Certificates, Identifiers & Profiles, open identifier `com.cecortex.app` and enable
   **Push Notifications**.
2. Under Keys, create a key with **Apple Push Notifications service (APNs)**. Download the
   `.p8` file; Apple shows it only once. Note the **Key ID** and your **Team ID**.
3. In Vercel set:
   - `APNS_KEY_P8`: the `.p8` text, or base64
   - `APNS_KEY_ID`
   - `APNS_TEAM_ID`
   - optionally `APNS_BUNDLE_ID`, which defaults to `com.cecortex.app`
4. In Xcode, the target's Signing & Capabilities should show **Push Notifications**, from
   `App/App.entitlements`, and **Background Modes** with *Voice over IP* and *Audio*, from
   `Info.plist`.
5. CallKit is not allowed in China. When the app is submitted, leave the China mainland
   storefront out, or replace calls there with ordinary notifications.

### 4. The events worker → web app link

Generate a random secret of at least 32 characters and set it in two places:
- Vercel: `CECORTEX_CALLS_SECRET`
- The Cloudflare Worker (`apps/api`): `CECORTEX_CALLS_SECRET`, and
  `CECORTEX_WEB_URL=https://cecortex.vercel.app`

Until both are set, urgent events do not ring. "Call me now" works without them.

### 5. Google Play (when the app is published there)

These declarations are under **App content**:
- **Full-screen intent:** since 22 Jan 2025, Play grants `USE_FULL_SCREEN_INTENT` only to
  calling and alarm apps. Declare calling as core functionality. Whether an assistant's calls
  count is Play's decision. If it is refused, the call still rings as a heads-up notification.
- **Foreground service, microphone:** describe the live call with Cece and attach a short video.
- On Android 14+ users may need to allow full-screen calls. The app offers the setting under
  Calls from Cece.

The current GitHub-release APK needs none of this.

### 6. Facebook and Google sign-in from the app

No new setup is needed. The app opens the sign-in in the system browser, and the server's
existing callback addresses hand the answer back to the app at `com.cecortex.app://oauth/…`.
