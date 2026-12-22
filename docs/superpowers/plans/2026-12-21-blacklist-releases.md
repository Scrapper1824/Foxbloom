# Blacklist a Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin can blacklist a release from the Downloads page (website and TV) and from a title's Recent downloads (website); Foxbloom blocks it for that title, removes it (torrent, or the imported file), and searches for another. Blocked releases can be listed and unblocked on the title page.

**Architecture:** One server function does the blacklisting on top of the existing `release_blocklist` table and `autoSearch`; three admin-only routes expose it; the website and TV add buttons that call them.

**Tech Stack:** Fastify + node:sqlite (server), React + TanStack Query (web), Preact ES5 bundle (TV), vitest.

**Spec:** docs/superpowers/specs/2026-12-21-blacklist-releases-design.md

## Global Constraints

- Admin only: the new routes are NOT added to the user allow-list in `server/src/auth/security.ts`. On the TV the action goes through the screen's existing `admin(key, fn)` PIN wrapper.
- Blocked row reason text: `blacklisted by you`.
- History entry (event `removed` for a removal, as `/api/queue/:id` does): `Blacklisted "<release title>"` plus ` and deleted its file` when a file was deleted, plus `. Looking for another release.` when a search starts.
- The search is `autoSearch(mediaId, { force: true, ...(episodeIds.length ? { episodeIds } : {}) })`, not awaited (as `giveUp` does).
- TV code must pass `npm run build -w tv` ("CSS ok for Chromium 47", "JS ok for ES5"); no `gap:` in TV CSS.

## Review Focus

- Blacklisting an imported download whose file a later download already replaced: nothing deleted, release still blocked, no search for files the title still has.
- Blacklisting a failed download (no torrent in qBittorrent): blocked and searched, no qBittorrent error.
- qBittorrent unreachable while blacklisting an active download: the route fails with a clear error and nothing is blocked (try again later), like `giveUp`.
- A show season pack covering several episodes: every episode in `episode_ids` is searched for again.
- Unblocking: the release can be grabbed again (scoring no longer sees it).

---

### Task 1: Server blacklisting

**Files:**
- Create: `server/src/core/blacklist.ts`
- Modify: `server/src/core/downloads.ts` (extract `forgetFiles` from `giveUp`, behaviour unchanged)
- Test: `server/src/core/blacklist.test.ts` (same setup style as `server/src/core/downloads.test.ts`: `initDb(':memory:')`, stubbed `fetch` for qBittorrent, `vi.mock('./grabber.js')` for `autoSearch`; real temp files under `os.tmpdir()` for the delete cases)

**Interfaces:**
- Consumes: `blockRelease`, `downloadTargets` from `./downloads.js`; `deleteTorrent` from `../clients/qbittorrent.js`; `db`, `logHistory`, `DownloadRow` from `../db.js`.
- Produces:
  - `blacklistDownload(id: number): Promise<{ deletedFiles: number; searching: boolean }>` — throws `HttpError`-style 404 when the download doesn't exist.
  - `listBlocked(mediaId: number): { id: number; title: string; reason: string | null; created_at: string }[]` (newest first)
  - `unblock(id: number): boolean`

Behaviour of `blacklistDownload`:
1. `importing`: throw `new HttpError('This download is being imported right now. Try again in a moment.', 409)`, change nothing (its torrent is already gone from qBittorrent and its files are being moved).
2. Active (`queued` / `downloading`): find the torrent's hash: `qbit_hash`, or when that is null the torrent in `listTorrents()` whose comma-separated `tags` include `dl.tag` (a just-queued download has no hash yet). `deleteTorrent(hash, true)` when there is one; if qBittorrent can't be reached (either call throws), rethrow and change nothing. Then forget half-written files counted as episodes you have, exactly as `giveUp` does today: move that block of `giveUp` in `downloads.ts` into an exported `forgetFiles(mediaId: number, paths: string[]): void` and use it in both places (no copy).
3. Imported: which of the title's current files did this download put there?
   - "Superseded": a later download (higher id, same media, state `queued`/`downloading`/`importing`/`imported`) covers the movie, or for a show the episode (its `episode_ids` includes it). Superseded files are never deleted, even when the path is the same: clean names are reused, so the same path can hold the newer release's file.
   - Movie: `media.file_path`, when not superseded and (`downloadTargets(dl)` is empty or contains it).
   - Show: `episodes.file_path` of each episode in `episode_ids` or in the id lists of `renamed`, when not superseded and (`downloadTargets(dl)` is empty or contains it).
   - Compare paths resolved and lower-cased. A file shared by several episodes is deleted only if none of the title's episodes using it is superseded. Delete with `fs.rm(path, { force: true })`, then `forgetFiles` for it. When a delete fails (Windows: the file is being played), throw an `HttpError` naming the file, status 409, and do not block or remove the row; files already deleted stay forgotten.
4. Failed: nothing to delete, qBittorrent is not asked.
5. Then: `blockRelease(media_id, hash, release_title, 'blacklisted by you')`, delete the `downloads` row, log history.
6. Search when the download was active or failed, or when step 3 deleted at least one file. Episode ids for the search: those of `episode_ids`; for step 3 only the episodes whose file was deleted. `autoSearch` is imported dynamically as in `giveUp` and its rejection is caught and logged.

- [ ] **Step 1: Write failing tests**, one each:
  - `blacklists a downloading release: removes the torrent with its files, blocks it, searches again for its episodes` (asserts a `/torrents/delete` call with `deleteFiles=true`, a blocklist row with reason `blacklisted by you`, the download row gone, `autoSearch` called with `{ force: true, episodeIds: [11] }`).
  - `blacklists a failed release without asking qBittorrent, and searches again`.
  - `blacklists an imported movie: deletes its file, clears it, and searches again` (temp file as `media.file_path` and in `renamed`; file gone, `has_file` 0, `autoSearch(mediaId, { force: true })`).
  - `deletes nothing when a later download already replaced the file, but still blocks the release` (no search).
  - `keeps the file when a later download saved its own under the same name` (same path in `media.file_path`; nothing deleted, no search).
  - `finds a just-queued download's torrent by its tag when it has no hash yet`.
  - `refuses while the download is being imported` (status 409, nothing changed).
  - `searches again only for the episodes whose files it deleted` (season pack, one episode replaced later).
  - `keeps everything when qBittorrent can't be reached` (fetch throws for delete: rejects, no blocklist row, download row kept).
  - `lists a title's blocked releases newest first, and unblocks one` (after `unblock`, `blockedReleases(mediaId).titles` no longer has it).
- [ ] **Step 2: Run** `npx vitest run src/core/blacklist.test.ts` in `server` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `server/src/core/blacklist.ts` as above.
- [ ] **Step 4: Run** the same command — expect PASS; then `npm test -w server` — all pass.
- [ ] **Step 5: Commit** `Server: blacklist a download (block, remove it or its file, search again)`.

### Task 2: Server routes

**Files:**
- Modify: `server/src/routes/api.ts` (next to the `/api/queue` routes)
- Test: `server/src/auth/auth.test.ts` or a new `server/src/routes/blacklist.test.ts` using the same app-building helper style as `server/src/routes/notifications.test.ts`.

**Interfaces:**
- Consumes: Task 1's three functions.
- Produces (all admin-only):
  - `POST /api/queue/:id/blacklist` → `{ ok: true, deletedFiles: number, searching: boolean }`
  - `GET /api/media/:id/blocklist` → `listBlocked(id)`
  - `DELETE /api/blocklist/:id` → `{ ok: true }` (404 when nothing was removed)

- [ ] **Step 1: Write failing tests**: `an ordinary user can't blacklist, list or unblock` (403 on all three) and `an admin blacklists a failed download, sees it in the title's blocked list, and unblocks it` (response shapes above; second `DELETE` of the same id is 404; an unknown download id is 404).
- [ ] **Step 2: Run** them — expect FAIL.
- [ ] **Step 3: Add the routes.**
- [ ] **Step 4: Run** `npm test -w server` and `npx tsc --noEmit -p server` — pass.
- [ ] **Step 5: Commit** `Server: routes to blacklist a download and list/unblock blocked releases`.

### Task 3: Website buttons

**Files:**
- Create: `web/src/components/BlacklistDialog.tsx` (modelled on `web/src/components/CancelDownloadDialog.tsx`; shows the server's error when it fails; used by both pages)
- Modify: `web/src/pages/Queue.tsx` (Blacklist button per row, admins only, beside Cancel/Clear; not on an `importing` row)
- Modify: `web/src/pages/Detail.tsx` (Recent downloads: Blacklist per row, admins only, not on an `importing` row; the dialog; a "Blocked releases" section with Unblock, hidden when empty, admins only)
- Modify: `web/src/api.ts` or the page's query keys only as the existing code needs.

**Interfaces:** Consumes Task 2's routes. After blacklisting, invalidate the queue and the title's queries.

Confirm wording (exact):
- Imported: title `Blacklist this release?`, body `"<release>" won't be grabbed again for <title>. If it's still the file you have, that file is deleted and Foxbloom looks for another release.`, buttons `Blacklist and delete` (danger) / `Keep it`.
- Not imported: body `"<release>" will be removed and won't be grabbed again for <title>. Foxbloom will look for another release.`, buttons `Blacklist` (danger) / `Keep it`.

- [ ] **Step 1:** Implement; keep to existing classes (`btn small`, the dialog used by Queue's cancel).
- [ ] **Step 2: Run** `npm test -w web` and `npm run build -w web` — pass.
- [ ] **Step 3: Commit** `Website: Blacklist on Downloads and Recent downloads, blocked releases list`.

### Task 4: TV Downloads screen

**Files:**
- Modify: `tv/src/screens/Downloads.tsx` (a `blacklist` button per row, not on an `importing` row, through `admin(key, …)`, after a confirm dialog with the same wording as the website's non-imported case; default focus on `Keep it`)
- Test: `tv/src/screens/Downloads.test.tsx` — `Blacklist asks first, opens on Keep it, then posts to /api/queue/<id>/blacklist after the PIN`.

- [ ] **Step 1: Write the failing test.**
- [ ] **Step 2: Run** `npx vitest run src/screens/Downloads.test.tsx` in `tv` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -w tv` and `npm run build -w tv` — pass, with "CSS ok for Chromium 47" and "JS ok for ES5 (2 files)".
- [ ] **Step 5: Commit** `TV: Blacklist on the Downloads screen`.

### Task 5: Check it for real

- [ ] Throwaway server (`MEDIARR_DATA` in the scratchpad, port 7990), a title with a fake imported download and a failed one; in the built-in browser: Blacklist from Recent downloads (file deleted, blocked list shows it, Unblock removes it) and from Downloads. No qBittorrent is configured, so the active-download path is covered by tests only.
- [ ] Stop the server, delete the test data.
