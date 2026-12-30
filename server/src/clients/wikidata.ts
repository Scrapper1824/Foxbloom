import { fetchJson } from './http.js';

/**
 * Which franchise a TV show belongs to (Breaking Bad and Better Call Saul are both "Breaking Bad"), from Wikidata: TMDB
 * has collections for movies only. Free and without a key; only the shows' TMDB id numbers are sent.
 */

const URL_ = 'https://query.wikidata.org/sparql';
/** TMDB TV series id / media franchise / part of the series. */
const TMDB_TV = 'P4983';
const FRANCHISE = 'P8345';
const SERIES = 'P179';

export interface Franchise {
  id: string;
  name: string;
}

interface Row {
  t: { value: string };
  p: { value: string };
  g: { value: string };
  gLabel?: { value: string };
}

/** The franchises of each show (by TMDB id); its series only when it has no franchise. A show Wikidata knows none for has no entry. */
export async function showFranchises(tmdbIds: number[]): Promise<Map<number, Franchise[]>> {
  const out = new Map<number, Franchise[]>();
  for (let i = 0; i < tmdbIds.length; i += 100) {
    const ids = tmdbIds.slice(i, i + 100).map((id) => `"${Math.floor(id)}"`);
    const query = `SELECT ?t ?p ?g ?gLabel WHERE { VALUES ?t { ${ids.join(' ')} } ?item wdt:${TMDB_TV} ?t. VALUES ?p { wdt:${FRANCHISE} wdt:${SERIES} } ?item ?p ?g. SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". } }`;
    const r = await fetchJson<{ results: { bindings: Row[] } }>(`${URL_}?${new URLSearchParams({ format: 'json', query })}`, {
      headers: { accept: 'application/sparql-results+json', 'user-agent': 'Foxbloom (self-hosted media manager)' },
    });
    const found = { [FRANCHISE]: new Map<number, Franchise[]>(), [SERIES]: new Map<number, Franchise[]>() };
    for (const b of r.results.bindings) {
      const property = b.p.value.split('/').pop() as keyof typeof found;
      const id = b.g.value.split('/').pop()!;
      const name = b.gLabel?.value ?? id;
      // Without a label Wikidata answers with the item's number, which is no name for a collection.
      if (!found[property] || /^Q\d+$/.test(name)) continue;
      const t = Number(b.t.value);
      const list = found[property].get(t) ?? [];
      if (!list.some((f) => f.id === id)) found[property].set(t, [...list, { id, name }]);
    }
    for (const [t, list] of [...found[SERIES], ...found[FRANCHISE]]) out.set(t, list);
  }
  return out;
}
