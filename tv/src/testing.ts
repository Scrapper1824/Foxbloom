import { act } from 'preact/test-utils';
import type { FetchFn } from './connection';

/** A route value for an error reply with the server's JSON body (a bare status number gives {error: 'x'}). */
export const failWith = (status: number, body: unknown) => ({ __failWith: true as const, status, body });

/** A fake fetch for screen tests: url path (with query), or 'METHOD path', -> JSON body, a status number for an error reply, or an Error to reject with. */
export function routeFetch(routes: Record<string, unknown>): { fetchFn: FetchFn; calls: string[]; requests: { method: string; path: string; body: unknown }[] } {
  const calls: string[] = [];
  const requests: { method: string; path: string; body: unknown }[] = [];
  const fetchFn: FetchFn = (url, init) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const method = (init && init.method) || 'GET';
    calls.push(path);
    requests.push({ method, path, body: init && init.body ? JSON.parse(init.body) : undefined });
    // A route may be keyed 'POST /api/media' (this method only); that is checked before the bare path.
    const hit = routes[method + ' ' + path] !== undefined ? routes[method + ' ' + path] : routes[path];
    if (hit === undefined) return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({ error: 'Not found' }), text: () => Promise.resolve('') });
    if (typeof hit === 'number') return Promise.resolve({ ok: false, status: hit, json: () => Promise.resolve({ error: 'x' }), text: () => Promise.resolve('') });
    if (hit && typeof hit === 'object' && (hit as { __failWith?: boolean }).__failWith) {
      const f = hit as unknown as { status: number; body: unknown };
      return Promise.resolve({ ok: false, status: f.status, json: () => Promise.resolve(f.body), text: () => Promise.resolve(JSON.stringify(f.body)) });
    }
    if (hit instanceof Error) return Promise.reject(hit);
    // A function route is called and its promised value is the JSON body (a reply a test can hold back).
    if (typeof hit === 'function') {
      return (hit() as Promise<unknown>).then((v) => ({ ok: true, status: 200, json: () => Promise.resolve(v), text: () => Promise.resolve(JSON.stringify(v)) }));
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(hit), text: () => Promise.resolve(JSON.stringify(hit)) });
  };
  return { fetchFn, calls, requests };
}

/** Lets pending requests and re-renders finish (a few turns of the event loop inside act). */
export async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}
