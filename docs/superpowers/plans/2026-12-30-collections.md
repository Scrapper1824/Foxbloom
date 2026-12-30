# Collections Implementation Plan

> **For agentic workers:** executed inline (superpowers:executing-plans). Steps use checkbox syntax for tracking.

**Goal:** A Collections tab in the Library with automatic groups, the owner's own collections and a Settings switch.

**Architecture:** What the outside sources say is stored per title (`title_groups`). `syncAutoCollections()` turns that into
`collections` + `collection_items`, where an admin's edits (`choice`) sit beside the automatic membership (`auto`). A
once-a-minute background tick looks up titles that haven't been, so adding and scanning need no hooks.

**Tech Stack:** Fastify + node:sqlite, React + TanStack Query, Preact (ES5 bundle).

**Spec:** docs/superpowers/specs/2026-12-30-collections-design.md

## Global Constraints
- TV: no CSS `gap`; the build prints "CSS ok for Chromium 47" and "JS ok for ES5 (2 files)".
- Never the user's real server, data, passwords or keys.
- New write routes stay admin-only (not in `USER_ALLOWED`).

## Review Focus
- An outside service is down: nothing is lost, it is asked again later, and other types still group.
- A new anime joins or leaves a group: the same collection (name, edits) is kept, no duplicate appears.
- An admin takes a title out of an automatic collection: regrouping must not put it back.
- 18+ titles: no title, count or poster leaks to someone who may not see them.
- An automatic collection emptied by hand can still be found and refilled by an admin.

### Task 1: Server sources
**Files:** `server/src/clients/wikidata.ts`, `anilist.ts` (`animeRelations`), `tmdb.ts` (`getMovie().collection`), `server/src/core/grouping.test.ts`
**Produces:** `showFranchises(tmdbIds: number[]): Promise<Map<number, {id: string; name: string}[]>>`,
`animeRelations(ids: number[]): Promise<Map<number, {format: string | null; related: number[]}>>`
- [ ] Failing tests with a stubbed fetch, then the code.

### Task 2: Server grouping and collections
**Files:** `server/src/db.ts` (tables), `settings.ts` (`autoCollections: true`), `core/grouping.ts`, `core/collections.ts`, `core/library.ts`, `index.ts`
**Produces:** `lookUpGroups(opts?)`, `syncAutoCollections()`, `groupingTick()`, `startGrouping()`; `listCollections(viewer, {hidden})`,
`getCollection(id, viewer)`, `createCollection`, `updateCollection`, `deleteCollection`
- [ ] Tests: existing titles grouped; two needed; edits kept; anime identity kept; failure retried; switch off/on.

### Task 3: Routes
**Files:** `server/src/routes/collections.ts`, `auth/security.ts`, `app.ts`, `routes/collections.test.ts`
GET `/api/collections[?hidden=true]`, GET/PATCH/DELETE `/api/collections/:id`, POST `/api/collections`.
- [ ] Tests: who may do what, 18+, bad input.

### Task 4: Website
**Files:** `web/src/libraryType.ts`, `components/LibraryTabs.tsx`, `LibraryCard.tsx`, `CollectionDialogs.tsx`, `pages/Collections.tsx`, `pages/Collection.tsx`, `Detail.tsx`, `Settings.tsx`, `App.tsx`, `collectionText.ts` + test
- [ ] Text helpers test-first; pages; checked in the browser at computer and phone size.

### Task 5: TV
**Files:** `tv/src/screens/Library.tsx`, `Collection.tsx`, `settings/Library.tsx`, `types.ts` + tests
- [ ] Tests for the tab, opening a collection, downloaded only, the switch; build checks.

### Task 6: All suites and builds, throwaway server check, review, commit.
