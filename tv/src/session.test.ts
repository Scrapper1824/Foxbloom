import { beforeEach, describe, expect, it } from 'vitest';
import { loadState, saveState, type Profile } from './profiles';
import { Session } from './session';
import { routeFetch } from './testing';

const person: Profile = { userId: 1, username: 'owner', token: 'tok', pin: null, failedPins: 0, lockedUntil: 0 };

describe('Session.info', () => {
  beforeEach(() => localStorage.clear());

  it('saves the home addresses a signed-in status lists, keeping the public address', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: ['http://192.168.1.5:7979'] }, profiles: [person] });
    const rf = routeFetch({ '/api/auth/status': { setupRequired: false, version: '1.2.3', localUrls: ['http://10.0.0.9:7979'] } });
    const info = await new Session(person, rf.fetchFn).info();
    expect(info.version).toBe('1.2.3');
    expect(loadState().servers).toEqual({ publicUrl: 'https://pub.test', localUrls: ['http://10.0.0.9:7979'] });
    expect(loadState().profiles).toEqual([person]);
  });

  it('leaves the saved addresses alone when the status lists none', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: ['http://192.168.1.5:7979'] }, profiles: [person] });
    const rf = routeFetch({ '/api/auth/status': { setupRequired: false, version: '1.2.3' } });
    await new Session(person, rf.fetchFn).info();
    expect(loadState().servers!.localUrls).toEqual(['http://192.168.1.5:7979']);
  });

  it('knows the person\'s role and whether their requests need approval', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [person] });
    const rf = routeFetch({ '/api/auth/status': { user: { role: 'user', needsApproval: true }, version: '0.12.0' } });
    const info = await new Session(person, rf.fetchFn).info();
    expect(info.role).toBe('user');
    expect(info.needsApproval).toBe(true);
    const rf2 = routeFetch({ '/api/auth/status': { version: '0.12.0' } });
    const none = await new Session(person, rf2.fetchFn).info();
    expect(none.role).toBeNull();
    expect(none.needsApproval).toBe(false);
  });
});

describe('Session.send', () => {
  beforeEach(() => {
    localStorage.clear();
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [person] });
  });
  const posts = (rf: { requests: { method: string; path: string }[] }) => rf.requests.filter((r) => r.path === '/api/x' && r.method === 'POST').length;

  it('looks for the address again and sends an ordinary write once more', async () => {
    const rf = routeFetch({ '/api/auth/status': { setupRequired: false }, 'POST /api/x': new Error('down') });
    await expect(new Session(person, rf.fetchFn).send('POST', '/api/x', {})).rejects.toBeTruthy();
    expect(posts(rf)).toBe(2);
  });

  it('does not send a write that asked for a long timeout a second time', async () => {
    const rf = routeFetch({ '/api/auth/status': { setupRequired: false }, 'POST /api/x': new Error('down') });
    await expect(new Session(person, rf.fetchFn).send('POST', '/api/x', {}, 600000)).rejects.toBeTruthy();
    expect(posts(rf)).toBe(1);
  });
});

describe('Session.watchLinks', () => {
  const on = { simkl: { configured: true, connected: true, account: 'a' }, anilist: { configured: true, connected: false, account: null, authorizeUrl: null } };
  const none = { simkl: { configured: true, connected: false, account: null }, anilist: { configured: true, connected: false, account: null, authorizeUrl: null } };
  const count = (rf: { calls: string[] }) => rf.calls.filter((c) => c === '/api/watchlist/links').length;
  beforeEach(() => {
    localStorage.clear();
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [person] });
  });

  it('keeps an answer where a service is connected', async () => {
    const rf = routeFetch({ '/api/watchlist/links': on });
    const s = new Session(person, rf.fetchFn);
    expect(await s.watchLinks()).toEqual(on);
    expect(await s.watchLinks()).toEqual(on);
    expect(count(rf)).toBe(1);
  });

  it('asks again after an answer with nothing linked (the person may link one on the website meanwhile)', async () => {
    const routes: Record<string, unknown> = { '/api/watchlist/links': none };
    const rf = routeFetch(routes);
    const s = new Session(person, rf.fetchFn);
    expect(await s.watchLinks()).toEqual(none);
    routes['/api/watchlist/links'] = on;
    expect(await s.watchLinks()).toEqual(on);
    expect(count(rf)).toBe(2);
  });

  it('asks again after a failure', async () => {
    const routes: Record<string, unknown> = { '/api/watchlist/links': 500 };
    const rf = routeFetch(routes);
    const s = new Session(person, rf.fetchFn);
    expect(await s.watchLinks()).toBeNull();
    routes['/api/watchlist/links'] = on;
    expect(await s.watchLinks()).toEqual(on);
    expect(count(rf)).toBe(2);
  });
});

describe('Session.keepPages', () => {
  it('keeps only the last 5 grids, so Back restore works but the cache cannot grow forever', () => {
    const s = new Session(person, routeFetch({}).fetchFn);
    for (let i = 1; i <= 7; i++) s.keepPages('/p' + i, [{ items: [], nextPage: null }]);
    expect(Object.keys(s.resultPages)).toEqual(['/p3', '/p4', '/p5', '/p6', '/p7']);
    // Growing a kept grid (another page loaded) makes it the newest, so /p4 goes first.
    s.keepPages('/p3', [{ items: [], nextPage: 2 }, { items: [], nextPage: null }]);
    s.keepPages('/p8', []);
    expect(Object.keys(s.resultPages).sort()).toEqual(['/p3', '/p5', '/p6', '/p7', '/p8']);
    expect(s.resultPages['/p3'].length).toBe(2);
  });
});
