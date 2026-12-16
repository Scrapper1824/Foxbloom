# Styled Subtitles on Android TV Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Android/Google TV app draws text subtitles with JASSUB (as the website does), over the video, falling back to today's plain text when the engine can't start or can't keep up.

**Architecture:** A separate modern bundle (`tv/dist/styled/`) holds JASSUB; the ES5 TV bundle loads it at run time only inside the Android app, through an injected module script. Pure ES5 helpers (clock, video rectangle, too-slow check, support/loader) drive it from the player screen; the Android bridge gains `videoSize()`. The server lets the TV's stream token fetch fonts.

**Tech Stack:** Preact + Vite (legacy plugin for the main bundle, plain Vite for the styled bundle), JASSUB 2.5.23, Kotlin/Media3 ExoPlayer, Fastify, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-tv-styled-subtitles-design.md`

## Global Constraints

- `npm run build -w tv` must still print `CSS ok for Chromium 47` and `JS ok for ES5 (2 files)`; the ES5 check covers `tv/dist/assets/` only, and nothing in `tv/src/` may import `jassub` (only the styled bundle does).
- Main bundle code stays ES5-safe at run time on Chromium 47: no `includes`, `startsWith`, `Object.entries`, `?.`, `??`, `async/await`, `Promise.allSettled`, `URLSearchParams`, `import()`; CSS: no `gap`, `grid`, `inset`, `backdrop-filter`, custom properties only on `:root`.
- Styled subtitles only when `androidBridge()` is non-null; Samsung behaviour unchanged.
- Render height ≤ 720; JASSUB memory limits at defaults or lower.
- Start timeout 10 s. Too slow: average render > 250 ms over any 5 s of playback, or > 1/3 of frames in those 5 s skipped; paused, buffering and the first 3 s after start/seek don't count; never start a render while one is in flight.
- Any failure or too-slow switches styled subtitles off for the rest of the app run (module-level flag), plain text takes over, no error shown.
- Plain text keeps showing until the engine has drawn its first frame; never both after that.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit `data/` or `.superpowers/`.

## Review Focus

1. Jumping while paused: the sign at the new spot must show without pressing play (clock resync + forced repaint on seek) — Task 4 test.
2. Switching subtitle track quickly, or turning it off and on: only one engine/canvas alive, the old one destroyed — Task 5 test.
3. Leaving the player while the engine is still loading: the engine that arrives late is destroyed, nothing keeps rendering — Task 5 test.
4. App pauses playback itself (Home button, `onPaused`) or buffering: the subtitle clock stops and doesn't run ahead — Task 4 test.
5. A 4:3 or 21:9 video: subtitles map to the picture area, not the full screen — Task 3 test.

---

### Task 1: Server — stream token opens the font list and fonts

**Files:**
- Modify: `server/src/auth/security.ts` (the `?st=` route list, ~line 264)
- Test: `server/src/auth/streamTokens.test.ts`

**Interfaces:**
- Produces: `GET|HEAD /api/play/:kind/:id/fonts?st=` and `/api/play/:kind/:id/fonts/:name?st=` authorise as the token's user for the token's own title only.

- [ ] **Step 1: Failing tests** in `describe('stream tokens')`:
  - `"stream token opens its own title's font list"`: `get('/api/play/movie/${movieId}/fonts?st=${st}')` → status 200 (the test movie has no fonts: body `[]`); with a token for `otherId` → 401.
  - `"stream token opens its own title's font file route"`: `get('/api/play/movie/${movieId}/fonts/x.ttf?st=${st}')` → status is not 401 (404 is fine: no such font); with the other title's token → 401.
- [ ] **Step 2:** `npx vitest run src/auth/streamTokens.test.ts` in `server/` → the new tests FAIL with 401.
- [ ] **Step 3:** Add `'/api/play/:kind/:id/fonts'` and `'/api/play/:kind/:id/fonts/:name'` to the same branch as `/subtitle/:track` (title `${kind}:${id}`); update the comment above it ("video, subtitle, font and preview-thumbnail loads").
- [ ] **Step 4:** Run the server suite: `npm test -w server` → all pass.
- [ ] **Step 5: Commit** `Server: the TV's stream token also opens the title's subtitle fonts`.

### Task 2: Android — `videoSize()` bridge call and an inspectable test build

**Files:**
- Modify: `android/app/src/main/java/org/foxbloom/tv/PlayerBridge.kt`, `android/app/src/main/java/org/foxbloom/tv/MainActivity.kt`, `android/app/build.gradle.kts`, `tv/src/platform.ts`
- Create: `android/app/src/main/java/org/foxbloom/tv/VideoSize.kt`
- Test: `android/app/src/test/java/org/foxbloom/tv/VideoSizeTest.kt`

**Interfaces:**
- Produces (Kotlin): `fun videoSizeText(width: Int, height: Int, pixelRatio: Float): String` → `"w,h"` with `w = round(width * pixelRatio)`, `h = height`; `"0,0"` when width or height ≤ 0.
- Produces (bridge): `@JavascriptInterface fun videoSize(): String` = `videoSizeText(player.videoSize.width, player.videoSize.height, player.videoSize.pixelWidthHeightRatio)` on the main thread (`fromMain("0,0")`), `"0,0"` with no player.
- Produces (TS): `AndroidBridge.videoSize(): string` in `tv/src/platform.ts`.
- Produces (build): Gradle property `foxbloomInspect` (`-PfoxbloomInspect=true`) sets `BuildConfig.INSPECT = true` (default false; enable `buildFeatures { buildConfig = true }`); `MainActivity` turns on `WebView.setWebContentsDebuggingEnabled(true)` when debuggable **or** `BuildConfig.INSPECT`.

- [ ] **Step 1: Failing test** `VideoSizeTest`: `videoSizeText(1920, 1080, 1f) == "1920,1080"`, `videoSizeText(1440, 1080, 1.333f) == "1920,1080"` (anamorphic), `videoSizeText(0, 0, 1f) == "0,0"`.
- [ ] **Step 2:** `./android/gradlew.bat -p android testDebugUnitTest` (JAVA_HOME = the Adoptium JDK 21) → FAIL (unresolved reference).
- [ ] **Step 3:** Implement the three Kotlin pieces and the TS interface line (update any TS test doubles of `AndroidBridge` so `tsc` passes).
- [ ] **Step 4:** Unit tests pass; `npx tsc --noEmit -p tv` clean.
- [ ] **Step 5: Commit** `Android TV: videoSize() for the page, and an inspectable test build`.

### Task 3: TV helpers — video rectangle, subtitle clock, too-slow check

**Files:**
- Create: `tv/src/player/styled/fit.ts`, `tv/src/player/styled/clock.ts`, `tv/src/player/styled/slow.ts`
- Test: `tv/src/player/styled/fit.test.ts`, `clock.test.ts`, `slow.test.ts`

**Interfaces:**
- `fitVideo(screenW: number, screenH: number, videoW: number, videoH: number): { x: number; y: number; w: number; h: number }` — "contain"; unknown size (0) → the full screen.
- `parseVideoSize(text: string): { w: number; h: number }` — `"1920,1080"` → `{w:1920,h:1080}`; anything else → `{w:0,h:0}`.
- `createSubClock(read: () => number): SubClock` where `read` returns seconds from the player and
  `interface SubClock { now(atMs: number): number; resync(atMs: number): void; setRunning(on: boolean, atMs: number): void }`.
  `now` re-reads when ≥ 250 ms have passed since the last read (and on `resync`), and in between returns `last + (atMs - lastAt)/1000` while running, `last` while not.
- `createSlowCheck(): SlowCheck` with
  `interface SlowCheck { grace(atMs: number): void; counting(on: boolean): void; rendered(atMs: number, tookMs: number): void; skipped(atMs: number): void; tooSlow(): boolean }`.
  Window 5000 ms, average limit 250 ms, skipped limit 1/3 of frames (rendered + skipped) in the window, grace 3000 ms after `grace()`; nothing counts while `counting(false)` or in grace; `tooSlow()` latches true.

- [ ] **Step 1: Failing tests** (pin these exact cases):
  - fit: `fitVideo(1920,1080,1920,1080)` → `{x:0,y:0,w:1920,h:1080}`; `fitVideo(1920,1080,1440,1080)` → `{x:240,y:0,w:1440,h:1080}`; `fitVideo(1920,1080,2560,1080)` → `{x:0,y:135,w:1920,h:810}`; `fitVideo(1920,1080,0,0)` → full screen. `parseVideoSize('1920,1080')`, `parseVideoSize('')`, `parseVideoSize('x')`.
  - clock: running, read returns 10 at t=0 → `now(100)` is 10.1 without a second read; at t=300 it reads again; `setRunning(false, 400)` then `now(900)` returns the last value, not 10.9; `resync(1000)` re-reads immediately (a seek while paused shows the new time).
  - slow: renders of 300 ms each for 5 s after grace → `tooSlow()` true; renders of 100 ms → false; 1 skipped per 2 rendered (exactly 1/3) → false, 2 skipped per 2 rendered → true; slow renders inside 3 s grace or while `counting(false)` → false.
- [ ] **Step 2:** `npx vitest run src/player/styled` in `tv/` → FAIL (modules missing).
- [ ] **Step 3:** Implement the three modules (plain functions/closures, ES5-safe).
- [ ] **Step 4:** Tests pass.
- [ ] **Step 5: Commit** `TV: clock, picture area and too-slow check for styled subtitles`.

### Task 4: Styled engine bundle and its loader

**Files:**
- Create: `tv/styled/engine.ts` (the only file importing `jassub`), `tv/vite.styled.config.ts`, `tv/src/player/styled/load.ts`, `tv/src/player/styled/types.ts`
- Modify: `tv/package.json` (`build` script), `tv/tsconfig.json` if needed so `tv/styled/` type-checks
- Test: `tv/src/player/styled/load.test.ts`

**Interfaces:**
- `tv/src/player/styled/types.ts`:
  ```ts
  export interface StyledOptions { canvas: HTMLCanvasElement; subUrl: string; fonts: string[]; }
  export interface StyledEngine { ready: Promise<void>; render(mediaTime: number, width: number, height: number, repaint: boolean): Promise<void>; destroy(): void; }
  export interface StyledFactory { create(o: StyledOptions): StyledEngine; }
  ```
- Engine bundle: `tv/dist/styled/engine.js` (ES module) sets `window.__foxbloomStyled: StyledFactory` and dispatches `new Event('foxbloom-styled')` on `window`. `create` makes `new JASSUB({ canvas, subUrl, fonts, maxRenderHeight: 720 })`; `render` calls `manualRender({ mediaTime, width, height, expectedDisplayTime: performance.now() }, repaint)`.
- Styled Vite build: `build.outDir = 'dist/styled'`, `emptyOutDir: false`, `build.target = 'es2020'`, lib/entry `styled/engine.ts` → `engine.js`, worker format `es`, JASSUB's worker/WASM/default font emitted as files beside it. `tv/package.json` build: `tsc --noEmit && vite build && vite build -c vite.styled.config.ts && node scripts/check-css.mjs && node scripts/check-es5.mjs`.
- Loader (ES5): `loadStyled(win: Window, doc: Document, src?: string, timeoutMs?: number): Promise<StyledFactory>` — default `src = 'styled/engine.js'`, timeout 10000; returns the same promise on later calls; rejects on script error, timeout, or unsupported (`!win.WebAssembly || !win.OffscreenCanvas || !HTMLCanvasElement.prototype.transferControlToOffscreen`).
- Run-wide flag (same file): `styledBroken(): boolean`, `markStyledBroken(): void`, `canUseStyled(win: Window): boolean` (= Android bridge present, features present, not broken).

- [ ] **Step 1: Failing tests** (`load.test.ts`, jsdom): injects one `script[type=module][src$="styled/engine.js"]`; resolves with the factory when the test sets `window.__foxbloomStyled` and dispatches `foxbloom-styled`; second call returns the same promise and injects no second script; script `error` event → rejects; no event within 10 s (fake timers) → rejects; missing `OffscreenCanvas` → rejects without injecting; `canUseStyled` false without the bridge, false after `markStyledBroken()`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement loader, types, engine entry and the styled Vite config.
- [ ] **Step 4:** `npm run build -w tv` → `dist/styled/engine.js` plus worker/wasm files exist, and the output still ends with `CSS ok for Chromium 47` / `JS ok for ES5 (2 files)`; `grep -r jassub tv/dist/assets` finds nothing. Unit tests pass.
- [ ] **Step 5: Commit** `TV: the styled subtitle engine as its own modern bundle, loaded only on Android`.

### Task 5: Player — draw styled subtitles, fall back to text

**Files:**
- Create: `tv/src/player/styled/useStyledSubtitles.ts`
- Modify: `tv/src/screens/Player.tsx`, `tv/src/types.ts` (`PlayInfo.hasFonts?: boolean`), `tv/src/styles.css`
- Test: `tv/src/player/styled/useStyledSubtitles.test.tsx`

**Interfaces:**
- Consumes: Tasks 2–4.
- `useStyledSubtitles(args: { session: Session; info: PlayInfo; order: number | null; streamToken: string | null; pb: Playback; canvas: RefObject<HTMLCanvasElement>; bridge: AndroidBridge | null; load?: () => Promise<StyledFactory> }): { drawing: boolean }`
  - Does nothing (drawing false) when `order` is null, the track isn't text, `streamToken` is null, or `canUseStyled(window)` is false.
  - Font URLs: `session.get<string[]>(base + '/fonts')` when `info.hasFonts` (failure → `[]`), each `session.streamUrl(base + '/fonts/' + encodeURIComponent(name), token)`; subtitle URL `session.streamUrl(base + '/subtitle/' + order, token)`; `base = '/api/play/' + info.kind + '/' + info.id`.
  - Canvas placed with `fitVideo(1920, 1080, parseVideoSize(bridge.videoSize()))` (re-read every 2 s until non-zero), as CSS `left/top/width/height` in page px.
  - Each animation frame: `clock.now(performance.now())`; skip (and `slow.skipped`) if a render is in flight; else `render(t, rect.w, rect.h, repaint)` and `slow.rendered(...)`. Clock `setRunning(pb.playing && !pb.buffering)`; `resync` + `slow.grace` + repaint when `pb.time` jumps by more than 1.5 s from the clock or after `pb.seek`; `slow.counting(pb.playing && !pb.buffering)`.
  - `engine.ready` not resolved within 10 s of `create` counts as failed (a worker that never loads).
  - `drawing` becomes true after the first render resolves. On any rejection, timeout or `slow.tooSlow()`: `markStyledBroken()`, destroy, `drawing` false.
  - Order change, unmount or broken → `destroy()` the engine; an engine created after unmount is destroyed when its `create` returns.
- Player.tsx: `<canvas class="player-styled" ref={…} />` before `.player-subs`; render `.player-subs` only when `!styled.drawing`. CSS: `.player-styled { position: absolute; pointer-events: none; }` (positions set inline).

- [ ] **Step 1: Failing tests** with a fake factory (`load` arg) and a fake bridge returning `'1920,1080'`:
  - text track on → one `create` with `subUrl` ending `/subtitle/2?st=tok` and font URLs with `?st=tok`; `.player-subs` still shown until the first render resolves, then hidden.
  - order → null destroys the engine; order 2 → 3 destroys the first before creating the second (only one alive).
  - unmount while `create`'s `ready` is pending → engine destroyed once it resolves, no renders after.
  - `ready` never resolves → after 10 s (fake timers) treated as failed, like a rejection.
  - `ready` rejects → `drawing` false, `.player-subs` shown, and a later track change doesn't try the engine again (`markStyledBroken`).
  - a seek while paused → next render has `repaint: true` and the new time.
  - no bridge (Samsung) → `load` never called.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement the hook and wire it into Player.tsx and CSS.
- [ ] **Step 4:** `npm test -w tv` all pass; `npm run build -w tv` prints both OK lines.
- [ ] **Step 5: Commit** `TV: styled subtitles on Android TV, plain text when they can't run or keep up`.

### Task 6: Check on the emulator, then on the owner's Hisense (run in the main session, not a subagent)

- [ ] **Emulator:** build debug APK, start AVD `foxbloom_tv`, connect the app to the owner's server (owner signs in on request), play *Chillin' in Another World…* S1E1 at 4:04 and a dialogue scene: picture box over the Japanese one, dialogue styled; subtitles off → nothing; seek while paused → right sign. Afterwards wipe the emulator app (`pm clear`).
- [ ] **Hisense (192.168.1.149:5555, owner allowed):** first back up the installed release APK (`adb shell pm path org.foxbloom.tv` → `adb pull`). Build the test APK signed with the release key and `-PfoxbloomInspect=true` (`gradlew assembleRelease` with `FOXBLOOM_ANDROID_KEY_DIR`), `adb install -r` (keeps profiles). Check the same scenes; read render times and whether the too-slow switch fired (via WebView inspection). Then restore the backed-up APK with `adb install -r` (use `-d` only if the version code differs).
- [ ] Report findings; release only when the owner says so.
