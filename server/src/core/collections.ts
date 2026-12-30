import { db, now, transaction, type MediaRow, type MediaType } from '../db.js';
import { getSettings } from '../settings.js';
import { MIN_TITLES } from './grouping.js';
import { mediaSummary } from './mediaSummary.js';

/** Collections in the Library, as people see and change them. (The automatic ones are kept up to date by core/grouping.ts.) */

export interface Viewer {
  role: string;
  allow_adult: number;
}
export interface CollectionItem {
  id: number;
  type: MediaType;
  downloaded: boolean;
}
export interface CollectionSummary {
  id: number;
  name: string;
  auto: boolean;
  /** An automatic one an admin gave another name. */
  renamed: boolean;
  poster: string | null;
  /** Its titles, oldest first. */
  items: CollectionItem[];
}
export interface CollectionPatch {
  name?: unknown;
  hidden?: unknown;
  add?: unknown;
  remove?: unknown;
}

interface Row {
  id: number;
  auto_key: string | null;
  auto_name: string | null;
  auto_poster: string | null;
  name: string | null;
  hidden: number;
}
interface ItemRow {
  collection_id: number;
  id: number;
  type: MediaType;
  poster: string | null;
  adult: number;
  downloaded: number;
  auto: number;
  choice: string | null;
}

const MAX_NAME = 100;
const fail = (statusCode: number, message: string): never => {
  throw Object.assign(new Error(message), { statusCode });
};
const isIn = (i: ItemRow) => (i.auto ? i.choice !== 'out' : i.choice === 'in');

/** The collections this person gets to see (or, for an admin asking, the hidden ones), with their titles. */
export function listCollections(viewer: Viewer, opts: { hidden?: boolean; id?: number } = {}): CollectionSummary[] {
  const admin = viewer.role === 'admin';
  if (opts.hidden && !admin) return [];
  const rows = db.prepare('SELECT * FROM collections WHERE (?1 IS NULL OR id = ?1)').all(opts.id ?? null) as unknown as Row[];
  const items = db
    .prepare(
      `SELECT i.collection_id, i.auto, i.choice, m.id, m.type, m.poster, m.adult,
         CASE WHEN m.type = 'movie' THEN m.has_file
           ELSE EXISTS (SELECT 1 FROM episodes e WHERE e.media_id = m.id AND e.has_file = 1 AND e.season > 0 AND e.air_date <= ?2) END AS downloaded
       FROM collection_items i JOIN media m ON m.id = i.media_id WHERE (?1 IS NULL OR i.collection_id = ?1)
       ORDER BY COALESCE(m.year, 9999), COALESCE(m.release_date, ''), m.title`,
    )
    .all(opts.id ?? null, now()) as unknown as ItemRow[];
  const byCollection = new Map<number, ItemRow[]>();
  for (const i of items) byCollection.set(i.collection_id, [...(byCollection.get(i.collection_id) ?? []), i]);
  const auto = getSettings().autoCollections;

  const out: CollectionSummary[] = [];
  for (const c of rows) {
    const all = byCollection.get(c.id) ?? [];
    if (c.auto_key) {
      if (!auto) continue;
      // Counted before anything was taken out by hand: one an admin emptied can still be found and filled again.
      if (all.filter((i) => i.auto || i.choice === 'in').length < MIN_TITLES) continue;
      if (opts.id === undefined && !!c.hidden !== !!opts.hidden) continue;
      if (c.hidden && !admin) continue;
    } else if (opts.hidden) continue;
    const inIt = all.filter(isIn);
    const seen = inIt.filter((i) => viewer.allow_adult || !i.adult);
    // An empty one is only of use to someone who can fill it, and one with nothing but 18+ titles isn't empty.
    if (!seen.length && (!admin || inIt.length)) continue;
    out.push({
      id: c.id,
      name: c.name ?? c.auto_name ?? '',
      auto: !!c.auto_key,
      renamed: !!c.auto_key && !!c.name,
      poster: c.auto_poster ?? (seen.find((i) => i.downloaded && i.poster) ?? seen.find((i) => i.poster))?.poster ?? null,
      items: seen.map((i) => ({ id: i.id, type: i.type, downloaded: !!i.downloaded })),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

/** One collection with its titles as the library lists them, or null when there's none this person may see. */
export function getCollection(id: number, viewer: Viewer) {
  if (!Number.isInteger(id)) return null;
  const c = listCollections(viewer, { id })[0];
  if (!c) return null;
  const get = db.prepare('SELECT * FROM media WHERE id = ?');
  const { hidden } = db.prepare('SELECT hidden FROM collections WHERE id = ?').get(id) as { hidden: number };
  return { ...c, hidden: !!hidden, titles: c.items.map((i) => mediaSummary(get.get(i.id) as unknown as MediaRow)) };
}

function checkedName(v: unknown): string {
  const name = typeof v === 'string' ? v.trim() : '';
  if (!name) fail(400, 'Give the collection a name.');
  if (name.length > MAX_NAME) fail(400, `A name can be up to ${MAX_NAME} characters.`);
  return name;
}

function checkFree(name: string, except?: number) {
  const own = db.prepare('SELECT id, name FROM collections WHERE auto_key IS NULL').all() as { id: number; name: string }[];
  if (own.some((c) => c.id !== except && c.name.toLowerCase() === name.toLowerCase())) fail(409, `There is already a collection called ${name}.`);
}

function checkedIds(v: unknown): number[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every((x) => Number.isInteger(x))) fail(400, 'Bad request');
  return [...new Set(v as number[])];
}

/** Titles to put in must exist, and be ones this person can see. */
function checkedTitles(v: unknown, viewer: Viewer): number[] {
  const ids = checkedIds(v);
  const get = db.prepare('SELECT adult FROM media WHERE id = ?');
  for (const id of ids) {
    const m = get.get(id) as { adult: number } | undefined;
    if (!m || (m.adult && !viewer.allow_adult)) fail(404, 'That title is not in the library.');
  }
  return ids;
}

const ADD = "INSERT INTO collection_items (collection_id, media_id, choice) VALUES (?, ?, 'in') ON CONFLICT DO UPDATE SET choice = CASE WHEN auto = 1 THEN NULL ELSE 'in' END";

export function createCollection(body: CollectionPatch, viewer: Viewer): number {
  const name = checkedName(body.name);
  checkFree(name);
  const add = checkedTitles(body.add, viewer);
  return transaction(() => {
    const id = Number(db.prepare('INSERT INTO collections (name, created_at) VALUES (?, ?)').run(name, now()).lastInsertRowid);
    const put = db.prepare(ADD);
    for (const m of add) put.run(id, m);
    return id;
  });
}

/** Changes a collection. On an automatic one the changes are kept beside the grouping, which never undoes them. */
export function updateCollection(id: number, patch: CollectionPatch, viewer: Viewer): void {
  const c = (getCollection(id, viewer) ? db.prepare('SELECT * FROM collections WHERE id = ?').get(id) : undefined) as Row | undefined;
  if (!c) return fail(404, 'Not found');
  let name = c.name;
  if (patch.name !== undefined) {
    // An automatic one goes back to its own name when its new one is cleared (or is the same).
    const back = !!c.auto_key && typeof patch.name === 'string' && (!patch.name.trim() || patch.name.trim() === c.auto_name);
    name = back ? null : checkedName(patch.name);
    if (!c.auto_key) checkFree(name!, id);
  }
  if (patch.hidden !== undefined && !c.auto_key) fail(400, 'Only automatic collections can be hidden. Delete this one instead.');
  const hidden = patch.hidden === undefined ? c.hidden : patch.hidden === true ? 1 : 0;
  const add = checkedTitles(patch.add, viewer);
  const remove = checkedIds(patch.remove);
  transaction(() => {
    db.prepare('UPDATE collections SET name = ?, hidden = ? WHERE id = ?').run(name, hidden, id);
    const put = db.prepare(ADD);
    for (const m of add) put.run(id, m);
    const out = db.prepare("UPDATE collection_items SET choice = 'out' WHERE collection_id = ? AND media_id = ? AND auto = 1");
    const drop = db.prepare("DELETE FROM collection_items WHERE collection_id = ? AND media_id = ? AND auto = 0 AND choice = 'in'");
    for (const m of remove) {
      out.run(id, m);
      drop.run(id, m);
    }
  });
}

/** Deletes a collection someone made (never its titles). An automatic one would come back, so that is hidden instead. */
export function deleteCollection(id: number, viewer: Viewer): void {
  const c = getCollection(id, viewer);
  if (!c) return fail(404, 'Not found');
  if (c.auto) fail(400, 'An automatic collection can only be hidden.');
  db.prepare('DELETE FROM collections WHERE id = ?').run(id);
}
