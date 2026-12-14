content = """
# 🎸 Live Worship Performance Engine

A stage-ready, ultra-low latency setlist manager and teleprompter engine built for modern worship teams. Designed to keep the entire band in perfect sync during live performances with real-time WebSockets, zero-latency audio guide cues, and a hardware-accelerated 60fps rendering timeline.

---

## ✨ Core Features

* **⚡ Real-Time Stage Sync:** Powered by Supabase WebSockets. The Music Director (MD) drives the setlist, instantly synchronizing the lyrics, metronome, and section jumps across all band members' devices (iPads, phones, displays).
* **🧠 Smart Audio Cues:** Zero-latency vocal guide cues (e.g., "Chorus", "Verse 1", "Bridge") are intelligently preloaded into device RAM by scanning the setlist AST tree. Cues fire automatically 4 beats before section transitions.
* **🏎️ Hardware-Accelerated Teleprompter:** Custom `requestAnimationFrame` timeline loop decoupled from React state to eliminate layout thrashing. Features $O(1)$ memoized lyric rendering to ensure buttery smooth 60fps scrolling on older stage devices.
* **🎼 Dynamic AST Transposer:** Chords are parsed into an Abstract Syntax Tree and transposed in memory—eliminating the need for heavy regex calculations during the render cycle. Change keys instantly without dropping frames.
* **📅 Event & Roster Management:** Multi-campus workspace architecture. Admins can schedule events, assign volunteers to specific roles (VAST, Pastor, Dancer, Musician, Backup, Music Leader), and manage cross-team access.
* **🧱 Drag & Drop Setlist Builder:** Construct unique song structures on the fly. Reorder sections, override section timings, and instantly deploy updates to the team.

## 🛠️ Tech Stack

* **Framework:** Next.js 14+ (App Router)
* **Language:** TypeScript
* **Styling:** Tailwind CSS
* **Database & Auth:** Supabase (PostgreSQL, Row Level Security)
* **Real-Time:** Supabase Channels (WebSockets)

## 🚀 Getting Started

### 1. Clone & Install

```bash
git clone <repository-url>
cd worship-engine
npm install
```

### 2. Environment Variables
Create a .env.local file in the root directory and add your Supabase credentials:

```bash
NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key

# Vercel origin used by the installed Android app for API calls and public links
NEXT_PUBLIC_API_BASE_URL=https://onpraise.online
NEXT_PUBLIC_WEB_APP_URL=https://onpraise.online

# Native OAuth callback registered in android/app/src/main/AndroidManifest.xml
NEXT_PUBLIC_NATIVE_OAUTH_REDIRECT_URL=onpraise://auth-callback

# Optional self-hosted OTA manifest
NEXT_PUBLIC_OTA_MANIFEST_URL=https://onpraise.online/ota/manifest.json
```

### 3. Database Setup (Supabase)
Ensure the following tables are created in your Supabase SQL Editor with appropriate RLS policies:

- profiles (User registry, multi-campus IDs, ministries)
- teams (Workspace teams for multi-campus isolation)
- events (Service dates, descriptions, service types)
- event_rosters (Role assignments per event)
- songs (Global song library, default BPM, keys, section timings)
- setlists (Groups of songs attached to an event)
- setlist_songs (Songs mapped to a setlist with custom structures and keys)

Note: For local development, you may need to temporarily open RLS policies to allow inserts/deletes without constraint blockers.

### 4. Run the Development Server

```bash
npm run dev
```

Open http://localhost:3000 with your browser to see the result.

### Sign-in and onboarding

The root URL redirects to the dashboard. A restored Supabase session goes directly there when
account setup is complete; signed-out users are sent to `/login`, and accounts needing setup
are sent to `/onboarding`. A Google session alone does not replace a valid app session: users
without one must sign in on the login page.

Invitation links retain their root URL format and take precedence over the normal dashboard
redirect. Invites and account-switch requests are preserved through Google sign-in and onboarding.
Configure `/auth/callback` for each application origin in the Supabase OAuth redirect allowlist.

### Preparing for offline use

While connected, sign in, choose **Install App**, and wait for offline files to finish preparing.
Chromium requires a second click to open its install prompt. On iOS, use Safari's Share menu and
choose **Add to Home Screen**; embedded social-media browsers cannot install the app. Open the
installed app online and use **Prepare Offline Files**, then download the songs and setlists you
need. Safari and the installed app can have separate storage.

Offline access requires a previously verified account snapshot. A matching locally stored
Supabase session is used when available; if the session has expired or is unavailable while
disconnected, the snapshot alone permits offline use. Offline data is stored on the device, can be evicted by the browser, and is
cleared on sign-out. It is not a substitute for server-side authorization: account changes or
revocation cannot be verified until connectivity returns. Test the exact songs, setlists, and
hardware on the performance device before going on stage. Offline setlist playback is local to
that device; live synchronization and YouTube require a connection. After a disconnection, reload
the live page when online to rejoin live synchronization.

### Capacitor Android

The repository contains a Capacitor 8 Android target at `android/`. It targets Android 7.0+
(`minSdkVersion 24`) while compiling and targeting Android 16 (`36`).

```bash
npm run build:capacitor
npm run cap:sync
npm run android:open
```

`CAPACITOR_BUILD=1` emits the static `out/` bundle and excludes server-only Next.js route
handlers. Native `/api/*` requests use `NEXT_PUBLIC_API_BASE_URL` and forward the active
Supabase access token. The Vercel deployment keeps the normal `npm run build` server output.

### Self-hosted OTA updates

Configure `NEXT_PUBLIC_OTA_MANIFEST_URL` to a public JSON document with this shape:

```json
{
  "version": "1.4.2",
  "minNativeVersion": "1.0.0",
  "bundleUrl": "https://cdn.example.com/onpraise/1.4.2.zip",
  "apkUrl": "https://cdn.example.com/onpraise/worship-matrix.apk",
  "changelog": ["Bluetooth MIDI improvements", "Faster offline stem loading"]
}
```

The bundle zip must contain the exported web files with `index.html` at its root. OTA bundles
are downloaded silently and only prompted for application when live playback has stopped or the
user is on the dashboard. `notifyAppReady()` is called after hydration, enabling Capgo's
automatic rollback if a new bundle cannot boot.

### Live and solo MIDI EQ

In MIDI Setup, pair a controller and learn **EQ / Light Show Mode**, **Shuffle Light Show Preset**, and
**Stop and Return to 0:00**. Light show mode exclusively controls MCU channel-one notes 0–31. The mode
toggle, preset encoder, mapped faders, and mapped knobs remain usable; other MIDI button actions are
blocked. It cycles through 24 animated presets, selecting a
new one when playback starts and every four measures. The preset encoder selects a preset until playback
restarts or the HUD shuffle is pressed. The HUD can shuffle or exit the show.
Exiting restores normal MIDI feedback. Play / Stop pauses at the current position; the separate stop
action returns to YouTube 0:00. Scrubbing before the first section is limited by the song's sync offset.
In live and solo modes, the **Local Click Offset** MIDI encoder shifts only this device's click by 10 ms per
step (clockwise later, counter-clockwise earlier), up to 1,000 ms either way. A floating value appears
while adjusting. It resets on stop and
does not change the song, guide cues, other devices, or the saved sync offset.
MIDI Setup also offers transpose and reset, click-sound selection, and timeline zoom. Live transpose
is shared for the current session by the music director; solo transpose is local. Reset returns to
the setlist key in live or the original song key in solo. Relearn the light-show preset control as an
MCU encoder if it was previously assigned to a button.

🏗️ Architecture Highlights
The Engine Loop
The performance teleprompter bypasses React's traditional state management for high-frequency updates. The metronome and progress bars are mutated via direct DOM Ref manipulation, ensuring the engine never triggers a re-render cascade during a song.

Intersection Observer Sync
Scroll-tracking is offloaded to the browser's GPU using the IntersectionObserver API. If a musician manually scrolls away from the active lyric line, a non-blocking "Sync Back" button appears instantly, allowing them to snap back to the MD's playhead without interrupting the background clock.

Smart Garbage Collection
When a performance is halted or transitioning tracks, the engine executes a strict local reset sequence—destroying old animation frames, clearing network locks, and resetting the metronome UI to prevent memory leaks and ghost beats.

Built with precision for worship ministries that demand excellence.