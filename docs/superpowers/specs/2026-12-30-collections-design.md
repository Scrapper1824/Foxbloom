# Collections in the Library (short design)

## Why
A big library is easier to browse when films and shows that belong together sit together: all the Harry Potter films in
one place, without anyone sorting them by hand. Approved by the owner on 2026-12-30.

## What the owner sees
- **Library → Collections**, a fourth tab beside Movies / Shows / Anime, with a "Find in collections" box. Opening a
  collection shows its titles, oldest first.
- **Automatic collections** for movies, shows and anime, once at least two of a group's titles are in the library.
  Titles that were already in the library are grouped too, in the background.
- **Own collections** of any mix of titles. A title's page has **Add to collection**.
- **Settings → Library → group automatically** (on by default). Off: automatic collections disappear and own ones stay.
  On again: they come back, edits included.

## Rules
- Everyone sees collections; only admins create or change them.
- An automatic collection can be renamed, hidden (and shown again), and have titles added or removed. Regrouping never
  undoes those edits. It can't be deleted (it would come back); an own collection can.
- 18+ titles in a collection only show for people allowed to see them, and a collection of nothing else isn't listed.
- TV app: the tab, opening a collection and the Settings switch, for downloaded titles only (as its Library does).
  Creating and editing is done on the website.

## Where the groups come from
- **Movies:** TMDB's own collection of the movie (`belongs_to_collection`), in the answer Foxbloom already asks for.
- **Shows:** Wikidata's "media franchise" (P8345), else "part of the series" (P179), looked up by TMDB id (P4983). Free,
  no key; only the TMDB id numbers are sent. A show in several franchises goes to the one with most titles here.
- **Anime:** AniList relations (sequel, prequel, parent, side story, summary, compilation, alternative, spin-off) between
  library titles, also through one that isn't in the library. "Character" links are ignored: they join crossovers.

## Approaches
1. **Each type's own source, stored per title, collections kept in the database (picked).** Edits have something stable
   to attach to, and pages never wait for an outside service.
2. Match by name ("NCIS…"): no new service, but it groups unrelated titles too easily.
3. Work groups out on every page load without storing them: less to keep in step, but nowhere to keep edits.

## Not included
Showing which films of a collection are missing.
