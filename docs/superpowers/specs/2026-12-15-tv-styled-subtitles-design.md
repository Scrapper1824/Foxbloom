# Styled subtitles on Android / Google TV — design

## Intent

On the website, anime subtitles are drawn as pictures: a translated sign ("Lv. 1 / Strength … 999") appears in a
matching font, placed over the Japanese one, exactly where the subtitle file puts it. The TV app shows the same
words as plain white text in the middle of the screen. The owner wants their Google TV (a Hisense running the Foxbloom
Android TV app) to show subtitles the way the website does.

Success: on the Google TV, the 4:04 stats screen of *Chillin' in Another World with Level 2 Super Cheat Powers* S1E1
shows the translated picture box over the Japanese one, like the website, and ordinary dialogue looks like the
website's subtitles, smoothly, while the video plays.

## Goals

- Android TV app: text subtitle tracks are drawn by the same engine the website uses (JASSUB, libass), over the video.
- The file's embedded fonts are used, as on the website.
- Subtitles stay in time with the video through play, pause, seeking and buffering.
- If the engine can't run on a TV (its built-in browser is too old, it fails to load, or it errors), that TV falls back
  to today's plain text, with no error shown.
- If the engine runs but can't keep up (owner's decision: switch automatically), the TV switches to plain text for the
  rest of the app run, with no error shown. See Pieces 8.

## Non-goals

- Samsung (Tizen) TVs: unchanged, plain text. Their browser (Chromium 47 on the oldest) can't run the engine.
- Any change to which subtitle track is picked, the menu, or the website. (Server: only the font routes, Pieces 3.)
- A setting to choose plain text vs pictures (the automatic too-slow switch covers slow TVs for now).
- Making the engine multi-threaded (needs special page headers; single-threaded first, see Later).

## Anti-goals (a failure even if it "works")

- Anything that breaks or slows the Samsung build: the main TV bundle must stay ES5 and must never load the engine.
- Subtitles visibly out of time (more than ~100 ms behind) or stuttering video.
- Both plain text and pictures on screen at once.

## Constraints

- The TV page is one ES5 bundle (`tv/`, `@vitejs/plugin-legacy`, `renderModernChunks: false`); `npm run build -w tv`
  must still print "JS ok for ES5" for `dist/assets/` and "CSS ok for Chromium 47".
- The Android app shows `tv/dist` from the APK's assets at `https://appassets.androidplatform.net/assets/web/` in a WebView,
  over ExoPlayer (`android/app/src/main/java/org/foxbloom/tv/PlayerBridge.kt`); the page is transparent over the video.
  The page reaches the player through `window.FoxbloomAndroid` (`tv/src/platform.ts`, `tv/src/player/android.ts`).
- The server already serves the subtitle as ASS with the TV's stream token (`?st=`) (`/api/play/:kind/:id/subtitle/:track`;
  SRT tracks come out as ASS too). The font list (`/fonts`) and each font (`/fonts/:name`) exist but do **not** accept
  `?st=` today (the stream-token route list in `server/src/auth/security.ts`): one small server change, Pieces 3.
- The page is not cross-origin isolated, so JASSUB runs one rendering thread.
- Google TV boxes are slow; the engine must not drop video frames. ExoPlayer draws the video natively, so the page's
  work competes only for CPU, not for the video decoder.

## Approaches considered

1. **JASSUB inside the TV page, Android only (chosen by the owner).** Same engine as the website, drawn on a
   transparent canvas over the video, driven by the player's clock. Signs look identical to the website; the video
   still direct-plays; switching subtitles is instant. Risk: slow boxes may struggle with heavy signs; limited by
   drawing at ≤720p and falling back to text on failure.
2. Native libass in the Android player (an ExoPlayer ASS renderer library). Probably faster, but adds per-CPU native
   libraries, needs the subtitle inside the video stream (missing when the server converts the video), and new bridge
   calls for track choice. Rejected for size and the converted-stream gap.
3. Server burns subtitles into the video (ffmpeg). Works on every TV including Samsung, but forces a full video
   conversion for every subtitled anime episode, loads the owner's PC, and restarts the stream to change subtitles.
   Rejected.

## Design

### What the owner sees

On the Android TV app, with a subtitle track on, subtitles look like the website's: positioned signs, styled
dialogue, the show's fonts. With subtitles off, nothing. On a TV where the engine can't run, plain text as today.
Nothing else in the player changes.

### Pieces

1. **A separate, modern "styled subtitles" bundle** built from the TV project (its own small Vite build, modern
   target, not the legacy plugin) into `tv/dist/styled/` — outside `dist/assets/`, so the ES5 check doesn't apply
   to it and the Samsung bundle never references it statically. It contains JASSUB, its worker and WASM files and
   default font, and exposes one entry (an ES module) that the main bundle loads at run time. The APK packs it with
   the rest of `tv/dist`. (`tv/dist/styled/` also ships in the Samsung package, unused; acceptable — builder may
   exclude it from the Tizen package if that is simple.)
2. **Loading it (main bundle, ES5):** only when running in the Android app (`androidBridge()` non-null) and the
   browser has `WebAssembly`, `OffscreenCanvas` and `HTMLCanvasElement.prototype.transferControlToOffscreen`. Loaded
   with an injected `<script type="module">` (no `import()` syntax in the ES5 bundle), once per app run, when a text
   subtitle is first turned on in the player. Any failure (load error, missing feature, engine error at start or
   while running) marks styled subtitles unavailable for the rest of the app run and the player shows plain text.
3. **Drawing:** a full-screen transparent canvas in the player, under the controls and above nothing else (the page is
   already transparent over the video). JASSUB in canvas mode (`canvas` option, no `video`), given the subtitle URL
   (ASS, with `?st=`) and the font URLs (with `?st=`), like the website's `Watch.tsx` does. Render height capped at
   720 (`maxRenderHeight`/prescale) and the canvas CSS-scaled to the screen.
   *Fonts (my call):* the server adds `/api/play/:kind/:id/fonts` and `/fonts/:name` to the stream-token routes (same
   title check as subtitles, GET/HEAD only). JASSUB fetches fonts inside its worker, which can't add the TV's sign-in
   header, so the token is the only way; the alternative (the page downloads every font and passes the bytes) pushes
   possibly tens of MB through the slow main page. A new TV app against an older server gets 401 on fonts and JASSUB
   uses its default font: still pictures, wrong font, no failure. The TV's `PlayInfo` type gains `hasFonts` (the server
   already sends it).
4. **Video area:** subtitles must map onto the picture, not the whole screen, when the video isn't 16:9 (letterbox
   or pillarbox). Add a bridge call `videoSize(): String` returning `"w,h"` (0,0 when unknown) from ExoPlayer's
   `videoSize`; the page fits the canvas to the video's rectangle inside the 1920×1080 screen (same "contain" rule
   ExoPlayer's PlayerView uses). (The page ships inside the APK, so the call always exists.) Until the size is known:
   16:9 full screen.
5. **Clock:** each animation frame while a subtitle is on, render at the player's current time. The bridge's
   `time()` is a blocking call to the app's main thread, so don't call it every frame: read it every ~250 ms and on
   play/pause/seek/buffering changes, and in between extrapolate from the last reading with `performance.now()` while
   playing (not while paused or buffering). Render through JASSUB's `manualRender({ mediaTime, width, height,
   expectedDisplayTime })`; force a repaint after a seek and when the subtitle track changes.
6. **Switching:** turning subtitles off or picking another track destroys/re-creates the JASSUB instance (as the
   website does). Leaving the player destroys it. Plain-text `.player-subs` is not rendered while styled subtitles are
   active and working; it keeps showing until the engine is ready, so nothing is missed while it loads (my call).
7. **Start timeout (my call):** module-worker support can't be feature-detected, and a worker that fails to load
   leaves JASSUB waiting forever. If the engine isn't ready 10 s after starting, it counts as failed (plain text).
8. **Too-slow check (owner's decision; numbers are my call):** while playing, measure how long each
   `manualRender` takes to resolve. If renders take longer than 250 ms on average over any 5 s of playback, or more
   than a third of frames in that 5 s are skipped because the previous render hasn't finished, styled subtitles
   switch off for the rest of the app run and plain text takes over. Paused, buffering and the first 3 s after
   starting or seeking don't count (fonts and the first sign load then). Never render a new frame while one is still
   in flight (skip instead), so a slow TV can't pile up work.

### Builder's calls

- File layout and names of the styled bundle, and how its build is chained into `npm run build -w tv`.
- How the injected module script hands back its entry (e.g. it sets a global, or the main bundle awaits an event).
- Exact frame pacing (every animation frame vs. every second frame) if the emulator shows that matters.
- Tests: unit-test the clock (extrapolation, pause, seek), the feature/fallback decision, and the video-rectangle
  math, and the too-slow check in jsdom; check the real episode against the owner's server (the owner allowed this;
  their account is signed in on demand) at the 4:04 sign and in normal dialogue, first on the Android TV emulator,
  then on the owner's own Hisense Google TV over network debugging (owner allowed; it's at 192.168.1.149:5555 on
  their network). On the Hisense record render times and whether the too-slow switch fires.
- The Hisense (read 2026-12-15): Android 11, 32-bit ARM (armeabi-v7a, MediaTek m7632), 1.8 GB RAM, Android System
  WebView 159 (modern: module workers, OffscreenCanvas, WebAssembly all present), Foxbloom 0.13.2 installed from the
  release (release-signed). A debug-signed build can't be installed over it without uninstalling, which would wipe the
  owner's profiles and sign-ins on that TV, so the test build there must be signed with the release key (with WebView
  inspection turned on for the test only) and installed with `install -r`, keeping the app's data. Afterwards put the
  released app back the same way. Low memory: keep JASSUB's memory limits at their defaults or lower.

## Later (not now)

- Multi-threaded rendering (cross-origin isolation headers on the asset loader).
- A plain-text / pictures choice in the player menu if a TV is too slow.
- Samsung (would need the server to draw subtitles into the video).
