# TV app: the new look and everything the website does

Date: 2026-12-10. Status: draft for approval.

## Why

Foxbloom's website (v0.12.0) has a new look, a cinema layout with frosted glass and one orange accent, and many more
features than the TV app. The owner wants the TV app (Samsung and Android TV, `tv/`) to look like the website and
to do everything the website does, so a household can run Foxbloom from the couch without reaching for a phone.

## Goals

- The TV app looks like the website: same colours, the cinema layout (full-width artwork, big titles, white Play),
  orange for what is selected, the same corner sizes.
- Every website feature has a TV screen built for a remote: Discover, Watchlist, finding new things to request,
  Requests, Downloads, History, Statistics, Settings, managing a title, notifications, and watch parties.
- It ships in three stages, each a normal Foxbloom release the owner tries before the next.
- It keeps working on every TV it works on today, including Samsung TVs from 2017 (Tizen 3).

## Non-goals

- No change to how the TV app is installed (FoxbloomTVSetup.exe), signed in, or how it plays video.
- No redesign of the website.
- No new features that the website doesn't have.

## Anti-goals (would count as failure even if it works)

- Old Samsung TVs stop opening Foxbloom, or become slow to move around.
- Screens that only work with a mouse: everything must be reachable and usable with arrows, OK and Back.
- A TV that looks like a different product from the website (the old navy and pink left anywhere).
- Ordinary people seeing admin screens they can't use, or missing screens the website gives them.

## Constraints

- **Old browser.** Tizen 3 runs Chromium 47. The TV build already enforces this: no CSS variables, `inset`, grid or
  `gap` (`tv/scripts/check-css.mjs`), and ES5 output (`check-es5.mjs`). `backdrop-filter` doesn't exist there, so
  "glass" on the TV is a dark see-through fill (about rgba(20,20,23,.86)) with a hairline edge, without blur.
  Android TV's WebView could blur, but both platforms use the same look so they don't differ.
- **Speed.** TVs have weak processors: no blur, no big shadows on lists, and only the visible rows animate.
- **Screen.** 1920×1080, nothing important in the outer 5% (current `.screen-root` padding 54px 96px).
- **Remote only.** Arrows, OK, Back, Play/Pause; typing through the existing on-screen keyboard (`keyboard.tsx`).
- **Same server.** The TV signs in with a bearer token that carries the person's own rights, so admins get admin
  screens and others get the "Only an admin can do that" answer. Two server changes are needed: (1) the CORS
  preflight (`server/src/auth/security.ts`, `Access-Control-Allow-Methods`) allows GET, POST, PUT and DELETE but not
  PATCH, and several features use PATCH (monitoring, users): add PATCH, with a test. (2) A sign-in for the watch-party
  sync socket (stage 3, described there).
- **App framework.** The TV app is Preact with its own screen stack (`app.tsx`: push/pop/replace/reset), focus
  movement (`focus.ts`, `[data-focusable]`, `[data-scroll-area]`), `useLoad` for data, and `PosterRow` / `PosterGrid`
  for tiles. New screens use the same pieces. Code is not shared with the website's React app (different framework
  and browser target); the TV copies the behaviour, calling the same `/api` routes.

## Approaches considered

1. **A TV screen for every website page, in stages (chosen).** Each page gets a remote-friendly version in the TV
   app. Works on every supported TV and feels like a TV app. Costs the most, and every future website feature needs a
   TV version too.
2. **Show the website on the TV with a "TV mode".** Every feature at once and new ones for free, but the website can't
   run on Chromium 47, so 2017–2019 Samsung TVs would lose Foxbloom, and mouse-built pages stay clumsy.
3. **A mix:** TV screens for watching and requesting, the website for management. Quicker, but has the old-Samsung
   problem for half the app and two different feels.

The owner chose 1, in stages.

## The look (all stages; done first in stage 1)

Colours and type, mapped from the website's tokens (written as plain values, since CSS variables aren't allowed):

| Use | Value |
| --- | --- |
| Background | #07070a, with a soft glow from the artwork on screen (a large blurred copy of the poster or backdrop behind everything, the way the website does it; as an image at low opacity, not `filter: blur` on old TVs if that is slow, see "left to the builder") |
| Text / muted / faint | #ececef / #9b9ba4 / #616169 |
| Accent | #ff5c1a (lighter #ff7536); soft fill rgba(255,92,26,.14) |
| Done / failed | #3ccf74 / #ff5a5f |
| Sections | rgba(255,255,255,.035) fill with a 1px rgba(255,255,255,.07) edge |
| Glass (bars, menus, dialogs, popups) | rgba(20,20,23,.86) fill, 1px rgba(255,255,255,.08) edge, big soft shadow |
| Corners | 28px cards and dialogs, 20px buttons and tiles, 14px chips (the website's 14/10/7 doubled for TV distance) |
| Font | Segoe UI on Samsung falls back to the TV's own sans; keep `'Segoe UI', Arial, sans-serif` and set weights like the website (titles 700–750, body 400) |

- **Focus** is the thing that most needs to look right on a TV: the focused tile gets an orange 4px ring and grows
  slightly (transform: scale(1.06)); focused buttons turn orange with white text, except Play, which stays white and
  gets the orange ring. Nothing else is orange.
- **Home** becomes the cinema banner: full-width backdrop, big title, a short line, white Play / Resume and an "i"
  (more info) round button, then rows. Rows match the website's Home (Continue watching, Recently added, per-library
  rows) and keep their random order where the website does.
- **Title pages** get the website's title layout: artwork behind, poster on the left, big title, facts, Play, and
  the overview; seasons as a segmented row; episodes as a list.
- **The top bar** is see-through over the banner and turns glass once the page scrolls, like the website. Its menu
  grows (see Navigation).

## Who sees what (my call: exactly the website's rules)

The TV shows each person what the website shows them, by the same rules (`web/src/App.tsx`, `web/src/pages/Detail.tsx`,
and the server's `USER_ALLOWED` list in `server/src/auth/security.ts`):

- **Everyone:** Home, Library, Watchlist, Discover, Search, History, Downloads (read-only for non-admins), Statistics
  where the website shows it, and the title page's manage bar (Keep looking for it, Search again, Choose a release,
  Refresh info, mark watched).
- **Non-admins' Settings** is the website's Account page: Simkl/AniList linking, password, two-step sign-in, sign out
  other devices.
- **Requests** appears for admins and for people whose requests need approval, as on the website.
- **Admins only:** the rest of Settings, Remove (with or without files), the folder path, Users, System.

### The PIN guards admin actions on the TV (the owner's decision)

Anyone on the couch can pick an admin's profile, so admin-only actions on the TV ask for that profile's TV PIN first
(the existing 4-digit profile PIN, `tv/src/pin.ts`, with its lock-out after 5 wrong tries). This covers: Remove,
approving and denying requests, cancelling downloads, every admin Settings change (Users, System, update install,
library, connections, downloading, playback), and starting a library scan. My calls on the details:

- Once entered, the PIN holds for 10 minutes of that profile's use, so a run of admin tasks doesn't ask each time;
  switching profile or leaving the app ends it.
- An admin profile without a PIN gets "Set a PIN for this profile to use admin actions on the TV" and goes straight
  to setting one (the existing PIN pad). Admin pages can still be looked at without a PIN; only the actions ask.
- Things everyone may do (requesting, watchlist, mark watched, Search again, Choose a release, their own Account
  settings) don't ask.

## Navigation

The top bar: Logo, **Home, Library, Watchlist, Discover, Search**, then icon buttons for **Requests, Downloads,
History, Statistics, Settings** (shown per "Who sees what"), the **notifications bell** with its count (stage 3), and the person (switch profile). Left/right moves along the bar; down enters
the page. Back from any page goes to the page under it, Back from Home asks to exit (as today).

## Stage 1: the look, Discover, Watchlist, finding things to request

- **The new look** across every existing screen (Connect, Profiles, PIN, Add person, Home, Library, Search, Title,
  Player controls).
- **Discover**: Movies / Shows / Anime tabs (segmented), a banner, and the same rows as the website (trending,
  popular, in theaters, …) from `/api/discover/browse`. Each row ends with a **See all** tile opening a grid
  (`/api/discover/row`, loading more as you scroll). The website's filters (`DiscoverFilters`: genres, years, …) are a
  "Filters" button opening a TV panel of chips and choices (`/api/discover/filter`).
- **Details for something you don't have**: a TV version of the website's details sheet (`/api/discover/info`,
  `/api/discover/details`): art, facts, ratings, overview, trailer (the server only gives YouTube trailers: shown full screen
  in a YouTube embed where the TV can play it; if it won't load, the Trailer button hides: my call), and buttons: **Request** (or **Add** for admins), **Add to watchlist**, and
  **Go to title** when it's already in the library.
- **Requesting / adding**: a TV version of the website's add dialog (`/api/media` POST, with the same choices the
  website asks: seasons for shows, sub/dub for anime, library folder for admins). People who need approval see
  "Requested" instead of "Added", as on the website.
- **Search** finds both your library and new things: library results first, then "Not in your library" results from
  `/api/discover/search` that open the details above.
- **Watchlist**: the website's Watchlist page (`/api/watchlist`) with its status tabs and the per-title menu (move to
  another list, remove: `/api/watchlist/item`). Linking Simkl / AniList stays in Settings (stage 3).

## Stage 2: Requests, Downloads, History, managing a title

- **Requests** (`/api/requests`): admins see everyone's with Approve / Deny / Delete; others see their own.
- **Downloads** (`/api/queue`): each download's name, progress, speed and state; Cancel (with or without deleting
  files) and Retry import, as on the website. Refreshes every few seconds while open.
- **History** (`/api/history`): the timeline as a scrolling list.
- **Managing a title**, on the title page under the episodes, like the website's manage bar: Keep looking for it
  (monitored), Search again, **Choose a release** (the releases list as a scrolling list with Grab,
  `/api/media/:id/releases`, `/grab`), Refresh info, Remove (with or without files; admins), monitor per season and
  per episode, and mark watched / unwatched. Search alerts (why nothing was found) appear here as on the website.
- **Remove from Continue watching** on Home tiles (`/api/continue/:id` DELETE), from a long-press-free menu: the
  tile's "i"/more button or the remote's menu key where it exists.

## Stage 3: Statistics, Settings, watch parties and notifications

- **Statistics** (`/api/stats`): the totals, the per-day charts redrawn simply for the TV (bars, no hover), most
  watched, people, and the storage bars.
- **Settings**: every section of the website's Settings page as TV pages: Library, Connections (with Test buttons),
  Downloading, Playback, Watchlists (Simkl linking shows its code and link to finish on a phone; AniList needs a long
  token pasted, which a remote can't realistically type, so the TV says to link AniList on the website: my call), Users (add, edit role/approval, remove), System (update check and install, GPU test,
  library scan and identify), My account (password, two-step sign-in setup with its QR code, sign out others). Typing
  is through the on-screen keyboard. **Profile picture upload** isn't possible from a TV (no files to pick); the TV
  says to change it on the website.
- **Watch parties**: join a party you're invited to and watch in sync in the TV player, start a party from a title
  and invite people, leave. Uses the same `/api/party` routes as the website's Watch page. **Server change (my
  call):** the sync socket (`server/src/party/socket.ts`) can't sign in the TV today: a browser WebSocket can't send
  the bearer header, and the cross-site check rejects the TV app's origin. The TV first asks the server (signed in,
  POST) for a one-time socket ticket that lasts about a minute and is tied to that person and that party; it opens the
  socket with the ticket in the address; the server accepts a valid unused ticket in place of the cookie and the origin
  check, and refuses everything else as today. Tests cover no ticket, wrong party, used twice, and expired.
  **Guest links** are shown as a QR code (the website copies them to the clipboard).
- **Notifications** (they're watch-party invites, so they come with parties): the bell shows the count; OK opens the
  list (`/api/notifications`) with Join, dismiss and mark read. As on the website, a new invite pops up for 30 seconds,
  over the player too, with Join and Dismiss.

## Testing and release

- Each new screen gets tests in the TV app's existing style (Vitest with a routed fake fetch, as in
  `Home.test.tsx`): it loads, shows what the server returns, moves focus sensibly, and sends the right request on OK.
- The TV build's own checks (`check-css.mjs`, `check-es5.mjs`) must pass for every stage.
- Each stage is checked visually in a desktop browser at 1920×1080 against a throwaway local server with sample data,
  moving with the arrow keys only.
- Each stage is released with `npm run release` (FoxbloomTVSetup.exe carries the TV app) only when the owner says so.
  It is not tested on a real TV by us; the owner tries each stage on their TVs.

## Left to the builder

- How to draw the artwork glow on Chromium 47 cheaply (for example a tiny copy of the artwork scaled up, or a colour
  worked out in the app like the website's `web/src/ambient.ts`), as long as it doesn't slow movement on an old TV.
- Exact sizes, spacing and the order of rows, following the website.
- How screens are split into components and files, and shared TV pieces (glass panel, segmented row, list row,
  dialog, chip row) to keep the look consistent.
- Refresh intervals for live screens (Downloads, Requests, notifications).
