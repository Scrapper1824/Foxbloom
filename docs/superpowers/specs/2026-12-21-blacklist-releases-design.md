# Blacklist a release (short design)

## Why
A release that turns out bad (wrong language, poor quality, fake) should never be grabbed again for that title, and
Foxbloom should go and find a better one. Foxbloom already keeps a per-title blocked list (`release_blocklist`, read by
the scoring) but only a stalled download adds to it; there is no button.

## What the owner sees
- **Downloads page (website and TV app):** every row gets **Blacklist**. It removes the torrent and its partial files
  from qBittorrent, blocks the release for that title, and starts a search for another release (for the same episodes,
  or the movie).
- **Recent downloads on a title page (website):** every row gets **Blacklist**. A confirm box opens. For an imported
  release it says the file will be deleted and another release searched for (decided by the owner: delete it, find
  another). For a download still in progress it behaves as on the Downloads page.
- **Blocked releases on a title page (website):** a small list of that title's blocked releases (name, reason, date)
  with **Unblock**, so a mistake can be undone. Hidden when there are none.
- Admins only, like removing a download. On the TV, Blacklist asks for the admin PIN (the existing admin-action rule).

## Rules
- A block is per title (as today), by info hash when known and by release name.
- The blocked row's reason is "blacklisted by you"; the history log gets an entry.
- Deleting an imported release deletes only video files that still belong to the title (the title's or its episodes'
  current file paths that this download put there). If a later download already replaced them, nothing is deleted;
  the release is still blocked and no search starts for files you still have.
- The search after blacklisting is the same forced search a stalled download triggers (`autoSearch(..., { force: true,
  episodeIds })`).
- A failed download can be blacklisted too (block + search, nothing to delete).

## Approaches
1. **Reuse the existing blocklist and add one action (picked).** One new server action blacklists a download (block,
   remove torrent or delete imported files, search), plus list/unblock routes. Small, uses what the scoring already reads.
2. A global blocklist (by group or name across all titles): broader than asked; per title matches today's behaviour.
3. Block only, no delete/search: rejected by the owner for imported releases.

## Not included
- The TV title page has no Recent downloads list today; the TV gets Blacklist on its Downloads screen only.
- No global (all-titles) blocklist page.

## Left to the builder
Route names and shapes, the confirm box wording, how the deleted file is matched to the title, test layout.
