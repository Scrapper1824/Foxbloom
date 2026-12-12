import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import { saveState, type Profile } from '../profiles';
import { forgetAdminPin } from '../adminPin';
import { setPin } from '../pin';
import { useNav, type Screen } from '../app';
import { failWith, routeFetch, settle } from '../testing';
import { focusElement } from '../focus';
import { Session } from '../session';
import type { FetchFn } from '../connection';
import { Title, titleScreen } from './Title';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };
const ep = (id: number, season: number, episode: number, has = true) => ({ id, season, episode, title: 'Ep ' + episode, air_date: null, overview: null, has_file: has, aired: true });
const show = {
  id: 5, type: 'show', title: 'The Show', year: 2019, poster: null, backdrop: null, overview: 'A show.', status: null, has_file: true,
  episodeCount: 4, episodeFileCount: 3, season_names: {},
  episodes: [ep(51, 1, 1), ep(52, 1, 2), ep(53, 2, 1), ep(54, 2, 2, false)],
  play: { kind: 'episode', id: 52, label: 'S01E02', episodeTitle: 'Ep 2', resume: false, minutesLeft: null },
};
const progress = { '51': { position: 0, duration: 0, watched: true }, '52': { position: 10, duration: 100, watched: false } };

describe('Title', () => {
  let host: HTMLElement;
  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });
  const mount = async (fetchFn: FetchFn) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const session = new Session(profile, fetchFn);
    await act(async () => {
      render(<App initial={{ name: 'title', render: () => <Title session={session} mediaId={5} /> }} />, host);
    });
    await settle();
  };
  const button = (text: string) => (Array.prototype.slice.call(host.querySelectorAll('button')) as HTMLButtonElement[]).filter((b) => b.textContent!.indexOf(text) >= 0)[0];

  it('lists the seasons of a show and marks watched episodes', async () => {
    await mount(routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress }).fetchFn);
    const seasons = Array.prototype.slice.call(host.querySelectorAll('.seg-btn')).map((e: Element) => e.textContent);
    expect(seasons).toEqual(['Season 1', 'Season 2']);
    const rows = host.querySelectorAll('.episode');
    expect(rows.length).toBe(2); // season 1 is open: it holds the episode Play starts
    expect(rows[0].classList.contains('watched')).toBe(true);
    expect(rows[0].textContent).toContain('Watched');
    expect(rows[1].classList.contains('watched')).toBe(false);
    await act(async () => button('Season 2').click());
    await settle();
    expect(host.querySelectorAll('.episode').length).toBe(2);
    expect(host.querySelectorAll('.episode.missing').length).toBe(1);
  });

  it('draws the art behind the page and keeps Play first', async () => {
    await mount(routeFetch({ '/api/media/5': { ...show, backdrop: 'https://image.tmdb.org/t/p/w1280/bd.jpg' }, '/api/play/progress/5': progress }).fetchFn);
    expect(host.querySelector('.banner-art')!.getAttribute('src')).toContain('/bd.jpg');
    expect(host.querySelector('.focused')!.classList.contains('btn-play')).toBe(true);
  });

  it('draws the page glow (not a stretched copy of the art) behind the page', async () => {
    await mount(routeFetch({ '/api/media/5': { ...show, backdrop: 'https://image.tmdb.org/t/p/w1280/bd.jpg' }, '/api/play/progress/5': progress }).fetchFn);
    expect(host.querySelector('.ambient')).not.toBeNull();
    expect(host.querySelector('img.ambient')).toBeNull();
  });

  it('the menu bar takes its glass fill once the page has scrolled, and loses it back at the top', async () => {
    await mount(routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress }).fetchFn);
    const page = host.querySelector('.title-page') as HTMLElement;
    const bar = host.querySelector('.topbar') as HTMLElement;
    expect(bar.classList.contains('scrolled')).toBe(false);
    const scrollTo = async (y: number) => {
      page.scrollTop = y;
      await act(async () => {
        page.dispatchEvent(new Event('scroll'));
      });
    };
    await scrollTo(300);
    expect(bar.classList.contains('scrolled')).toBe(true);
    await scrollTo(0);
    expect(bar.classList.contains('scrolled')).toBe(false);
  });

  it('stops listening to the page scroll when the page goes away', async () => {
    await mount(routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress }).fetchFn);
    const page = host.querySelector('.title-page') as HTMLElement;
    let removed = 0;
    const orig = page.removeEventListener.bind(page);
    page.removeEventListener = ((t: string, f: any, o: any) => {
      if (t === 'scroll') removed++;
      return orig(t, f, o);
    }) as any;
    act(() => {
      render(null, host);
    });
    expect(removed).toBe(2); // the menu bar's glass fill and the banner art
  });

  it('every top bar button works on the title page: Library opens the library', async () => {
    await mount(routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress, '/api/media': [], '/api/library': [], '/api/auth/status': {} }).fetchFn);
    expect(host.querySelector('.nav-btn.current')).toBeNull();
    const lib = (Array.prototype.slice.call(host.querySelectorAll('.nav-btn')) as HTMLElement[]).filter((b) => b.textContent === 'Library')[0];
    await act(async () => lib.click());
    await settle();
    expect(host.querySelector('.title-page')).toBeNull();
    expect(host.querySelector('.nav-btn.current')!.textContent).toBe('Library');
  });

  it('draws the banner art outside the clipped page boxes', async () => {
    await mount(routeFetch({ '/api/media/5': { ...show, backdrop: 'https://image.tmdb.org/t/p/w1280/bd.jpg' }, '/api/play/progress/5': progress }).fetchFn);
    expect(host.querySelector('.banner > .banner-media > .banner-art')).not.toBeNull();
  });

  it('Play hands the item to the player', async () => {
    const rf = routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress }); await mount(rf.fetchFn);
    expect(host.querySelector('.seg-btn')).not.toBeNull();
    expect(button('Play').textContent).toContain('S1 E2');
    await act(async () => button('Play').click());
    await settle();
    expect(host.querySelector('.player')).not.toBeNull();
    expect(rf.calls).toContain('/api/play/episode/52/info');
  });

  it('Watch together starts a party for what Play plays and opens it', async () => {
    const rf = routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress, 'POST /api/party': { id: 'p9', url: '/party/p9' } });
    await mount(rf.fetchFn);
    expect(button('Watch together')).not.toBeUndefined();
    await act(async () => button('Watch together').click());
    await settle();
    expect(rf.requests.filter((r) => r.method === 'POST' && r.path === '/api/party')[0].body).toEqual({ kind: 'episode', id: 52, position: 0 });
    expect(host.querySelector('[data-screen="party"]')!.getAttribute('data-party')).toBe('p9');
  });

  it('Watch together starts at the resume position when Play would resume, else at 0', async () => {
    const resuming = { ...show, play: { ...show.play, resume: true, minutesLeft: 1 } };
    const prog = { ...progress, '52': { position: 40, duration: 100, watched: false } };
    const rf = routeFetch({ '/api/media/5': resuming, '/api/play/progress/5': prog, 'POST /api/party': { id: 'p9', url: '/party/p9' } });
    await mount(rf.fetchFn);
    await act(async () => button('Watch together').click());
    await settle();
    expect(rf.requests.filter((r) => r.method === 'POST' && r.path === '/api/party')[0].body).toEqual({ kind: 'episode', id: 52, position: 40 });
  });

  const movieParty = async (pos: number) => {
    const movie = { ...show, type: 'movie', episodes: [], play: { kind: 'movie', id: 5, label: null, episodeTitle: null, resume: true, minutesLeft: 30 } };
    const rf = routeFetch({ '/api/media/5': movie, '/api/play/progress/5': { '0': { position: pos, duration: 1000, watched: false } }, 'POST /api/party': { id: 'p9', url: '/party/p9' } });
    await mount(rf.fetchFn);
    await act(async () => button('Watch together').click());
    await settle();
    return (rf.requests.filter((r) => r.method === 'POST' && r.path === '/api/party')[0].body as { position: number }).position;
  };
  it('Watch together starts a movie at its resume position (progress key 0)', async () => {
    expect(await movieParty(900)).toBe(900);
  });
  it('Watch together starts at 0 when the resume point is in the first or last 30 s', async () => {
    expect(await movieParty(20)).toBe(0);
  });
  it('Watch together starts at 0 near the end of a movie', async () => {
    expect(await movieParty(980)).toBe(0);
  });

  it('a refused Watch together shows the server\'s message and stays on the page', async () => {
    const rf = routeFetch({ '/api/media/5': show, '/api/play/progress/5': progress, 'POST /api/party': failWith(404, { error: 'Not found' }) });
    await mount(rf.fetchFn);
    await act(async () => button('Watch together').click());
    await settle();
    expect(host.querySelector('[data-screen="party"]')).toBeNull();
    expect(host.querySelector('.title-play-row .manage-error')!.textContent).toBe('Not found');
  });
});

describe('Title manage bar', () => {
  let host: HTMLElement;
  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
    vi.useRealTimers();
  });
  const idle = { running: false, step: null, message: null, finishedAt: null };
  const movie = (over: object = {}) => ({
    id: 7, type: 'movie', title: 'Dune', year: 2021, poster: null, backdrop: null, overview: 'Sand.', status: null, has_file: true,
    episodeCount: 0, episodeFileCount: 0, season_names: {}, episodes: [], monitored: true, anime_audio: null, root_folder: 'D:\\Movies', folder_name: 'Dune (2021)',
    file_path: 'D:\\Movies\\Dune (2021)\\Dune.mkv', search: idle, play: { kind: 'movie', id: 7, label: null, episodeTitle: null, resume: false, minutesLeft: null }, ...over,
  });
  const anime = (over: object = {}) => movie({ type: 'anime', title: 'Frieren', file_path: null, anime_audio: 'sub', episodes: [ep(71, 1, 1)], episodeCount: 1, episodeFileCount: 1, ...over });
  const admin = { user: { role: 'admin', needsApproval: false } };
  const plain = { user: { role: 'user', needsApproval: false } };

  const mount = async (routes: Record<string, unknown>, status: unknown = admin) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': status, '/api/play/progress/7': {}, ...routes });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={titleScreen(session, 7)} />, host);
    });
    await settle();
    return net;
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const press = async (el: HTMLElement) => {
    await act(async () => {
      focusElement(el, host);
      el.click();
    });
    await settle();
  };
  const writes = (net: { requests: { method: string; path: string; body: unknown }[] }) => net.requests.filter((r) => r.method !== 'GET').map((r) => r.method + ' ' + r.path + (r.body === undefined ? '' : ' ' + JSON.stringify(r.body)));
  const titleCalls = (net: { requests: { method: string; path: string }[] }) => net.requests.filter((r) => r.method === 'GET' && r.path === '/api/media/7').length;

  it('shows the on/off chip ("Keep looking for it" for a movie) and flips it with PATCH, then reloads', async () => {
    let monitored = true;
    const net = await mount({ '/api/media/7': () => Promise.resolve(movie({ monitored })), 'PATCH /api/media/7': () => ((monitored = !monitored), Promise.resolve({})) });
    const chip = byKey('monitor');
    expect(chip.textContent).toBe('Keep looking for it');
    expect(chip.getAttribute('aria-checked')).toBe('true');
    await press(chip);
    expect(writes(net)).toEqual(['PATCH /api/media/7 {"monitored":false}']);
    expect(titleCalls(net)).toBe(2);
    expect(byKey('monitor').getAttribute('aria-checked')).toBe('false');
    expect(byKey('monitor').classList.contains('focused')).toBe(true);
  });

  it('a show says "Get new episodes"', async () => {
    await mount({ '/api/media/7': movie({ type: 'show', episodes: [ep(71, 1, 1)] }) });
    expect(byKey('monitor').textContent).toBe('Get new episodes');
  });

  it('anime: Sub / Dub picks the audio with PATCH animeAudio', async () => {
    const net = await mount({ '/api/media/7': anime(), 'PATCH /api/media/7': {} });
    expect(byKey('audio:sub').classList.contains('on')).toBe(true);
    await press(byKey('audio:dub'));
    expect(writes(net)).toEqual(['PATCH /api/media/7 {"animeAudio":"dub"}']);
    await press(byKey('audio:sub')); // already the current one: nothing to send
    expect(writes(net).length).toBe(1);
  });

  it('only anime has Sub / Dub', async () => {
    await mount({ '/api/media/7': movie() });
    expect(byKey('audio:sub')).toBeNull();
  });

  it('"Search again" (movie) / "Search missing" (show) posts a search, only when something is downloaded', async () => {
    const net = await mount({ '/api/media/7': movie(), 'POST /api/media/7/search': {} });
    expect(byKey('search').textContent).toBe('Search again');
    await press(byKey('search'));
    expect(writes(net)).toEqual(['POST /api/media/7/search {}']);
    expect(titleCalls(net)).toBe(3); // the first load, the one asked for when the search started (for its step), and the one after it
  });
  it('Search missing on a show; nothing to search again when nothing is downloaded', async () => {
    await mount({ '/api/media/7': movie({ type: 'show', episodes: [ep(71, 1, 1)] }) });
    expect(byKey('search').textContent).toBe('Search missing');
    act(() => {
      render(null, host);
    });
    await mount({ '/api/media/7': movie({ play: null }) });
    expect(byKey('search')).toBeNull();
  });

  it('while a search runs: shows its step and asks again every 3 s until it stops', async () => {
    vi.useFakeTimers();
    let running = true;
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({
      '/api/auth/status': admin,
      '/api/play/progress/7': {},
      '/api/media/7': () => Promise.resolve(movie({ search: running ? { running: true, step: 'Asking Prowlarr', message: null, finishedAt: null } : idle })),
    });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={titleScreen(session, 7)} />, host);
    });
    const tick = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    await tick(0);
    expect(host.textContent).toContain('Searching for releases…');
    expect(host.textContent).toContain('Asking Prowlarr');
    expect(byKey('search').textContent).toBe('Searching…');
    expect(titleCalls(net)).toBe(1);
    await tick(2999);
    expect(titleCalls(net)).toBe(1);
    await tick(1);
    expect(titleCalls(net)).toBe(2);
    running = false;
    await tick(3000);
    expect(titleCalls(net)).toBe(3);
    expect(host.textContent).not.toContain('Searching for releases…');
    await tick(60000);
    expect(titleCalls(net)).toBe(3); // it stopped
  });

  it("shows a finished search's message for 30 minutes, until dismissed", async () => {
    const at = (min: number) => new Date(Date.now() - min * 60000).toISOString();
    await mount({ '/api/media/7': movie({ search: { running: false, step: null, message: 'Nothing found for Dune.', finishedAt: at(5) } }) });
    expect(host.textContent).toContain('Nothing found for Dune.');
    await press(byKey('dismiss'));
    expect(host.textContent).not.toContain('Nothing found for Dune.');
    act(() => {
      render(null, host);
    });
    await mount({ '/api/media/7': movie({ search: { running: false, step: null, message: 'Old news.', finishedAt: at(31) } }) });
    expect(host.textContent).not.toContain('Old news.');
  });

  it('a movie has "Choose a release", which opens the releases screen for it', async () => {
    await mount({ '/api/media/7': movie() });
    await press(byKey('releases'));
    expect(host.textContent).toContain('Choose a release · Dune');
    expect(host.querySelector('[data-key="releases"]')).toBeNull();
  });
  it('a show has no "Choose a release" (its seasons and episodes have their own)', async () => {
    await mount({ '/api/media/7': movie({ type: 'show', episodes: [ep(71, 1, 1)] }) });
    expect(byKey('releases')).toBeNull();
  });

  it('"Refresh info" posts refresh, then reloads', async () => {
    const net = await mount({ '/api/media/7': movie(), 'POST /api/media/7/refresh': {} });
    await press(byKey('refresh'));
    expect(writes(net)).toEqual(['POST /api/media/7/refresh']);
    expect(titleCalls(net)).toBe(2);
  });

  it('admin: Remove and the file path (a movie with a file), or the folder for a show', async () => {
    await mount({ '/api/media/7': movie() });
    expect(byKey('remove')).not.toBeNull();
    expect(host.querySelector('.title-path')!.textContent).toBe('D:\\Movies\\Dune (2021)\\Dune.mkv');
    act(() => {
      render(null, host);
    });
    await mount({ '/api/media/7': movie({ type: 'show', file_path: null, root_folder: 'D:\\Shows', folder_name: 'Severance', episodes: [ep(71, 1, 1)] }) });
    expect(host.querySelector('.title-path')!.textContent).toBe('D:\\Shows\\Severance');
  });
  it('a movie without a file shows its folder', async () => {
    await mount({ '/api/media/7': movie({ file_path: null, play: null }) });
    expect(host.querySelector('.title-path')!.textContent).toBe('D:\\Movies\\Dune (2021)');
  });
  it('non-admin: no Remove and no path', async () => {
    await mount({ '/api/media/7': movie() }, plain);
    expect(byKey('remove')).toBeNull();
    expect(host.querySelector('.title-path')).toBeNull();
    expect(byKey('monitor')).not.toBeNull();
  });

  it("a 403 on PATCH shows the server's message under the manage row, and the focus stays", async () => {
    await mount({ '/api/media/7': movie(), 'PATCH /api/media/7': failWith(403, { error: 'Your requests need an admin approval' }) });
    await press(byKey('monitor'));
    expect(host.querySelector('.manage-error')!.textContent).toBe('Your requests need an admin approval');
    expect(byKey('monitor').classList.contains('focused')).toBe(true);
    expect(byKey('monitor').getAttribute('aria-checked')).toBe('true');
  });
});

describe('Title remove', () => {
  const pinned: Profile = setPin({ ...profile }, '1234');
  let host: HTMLElement;
  beforeEach(() => {
    localStorage.clear();
    forgetAdminPin();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });
  const movie = {
    id: 7, type: 'movie', title: 'Dune', year: 2021, poster: null, backdrop: null, overview: '', status: null, has_file: true, episodeCount: 0, episodeFileCount: 0,
    season_names: {}, episodes: [], monitored: true, anime_audio: null, root_folder: 'D:\\Movies', folder_name: 'Dune (2021)', file_path: null,
    search: { running: false, step: null, message: null, finishedAt: null }, play: null,
  };
  const MB = 1024 * 1024;

  function Base({ session }: { session: Session }) {
    const nav = useNav();
    return (
      <button data-focusable data-key="open" onClick={() => nav.push(titleScreen(session, 7))}>
        Open Dune
      </button>
    );
  }
  const mount = async (routes: Record<string, unknown>) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [pinned] });
    const net = routeFetch({
      '/api/auth/status': { user: { role: 'admin' } }, '/api/media/7': movie, '/api/play/progress/7': {}, '/api/media/7/files': { count: 3, bytes: 1500 * MB, folders: ['D:\\Movies\\Dune (2021)'] }, ...routes,
    });
    const session = new Session(pinned, net.fetchFn);
    await act(async () => {
      render(<App initial={{ name: 'base', render: () => <Base session={session} /> }} />, host);
    });
    await settle();
    await press(byKey('open'));
    return net;
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const press = async (el: HTMLElement) => {
    await act(async () => {
      focusElement(el, host);
      el.click();
    });
    await settle();
  };
  const digits = async (pin: string) => {
    for (const d of pin.split('')) {
      await act(async () => {
        (Array.prototype.slice.call(host.querySelectorAll('.pin-key')) as HTMLElement[]).filter((b) => b.textContent === d)[0].click();
      });
    }
    await settle();
  };
  const back = async () => {
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode: 10009 }));
    });
    await settle();
  };
  const deletes = (net: { requests: { method: string; path: string }[] }) => net.requests.filter((r) => r.method === 'DELETE').map((r) => r.path);
  const labels = () => (Array.prototype.slice.call(host.querySelectorAll('.choice-btn')) as HTMLElement[]).map((b) => b.textContent);

  it('Remove looks at the files, then offers three choices with "Keep it" focused', async () => {
    const net = await mount({});
    await press(byKey('remove'));
    expect(net.calls).toContain('/api/media/7/files');
    expect(host.querySelector('h2')!.textContent).toBe('Remove Dune?');
    const msg = host.querySelector('.choice-message')!.textContent!;
    expect(msg.split('\n')[0]).toBe('3 files, 1.46 GB on disk');
    expect(msg).toContain('Deleting its files is permanent');
    expect(msg).toContain('anything still downloading for it is cancelled');
    expect(labels()).toEqual(['Remove from Foxbloom', 'Remove and delete files', 'Keep it']);
    expect(host.querySelector('.choice-btn.danger')!.textContent).toBe('Remove and delete files');
    expect(host.querySelector('.choice-btn.focused')!.textContent).toBe('Keep it');
    await press(host.querySelector('.choice-btn.focused') as HTMLElement);
    expect(deletes(net)).toEqual([]);
    expect(host.querySelector('.title-page')).not.toBeNull();
  });

  it('a title with no files on disk does not offer to delete them', async () => {
    await mount({ '/api/media/7/files': { count: 0, bytes: 0, folders: [] } });
    await press(byKey('remove'));
    expect(labels()).toEqual(['Remove from Foxbloom', 'Keep it']);
    expect(host.querySelector('.choice-message')!.textContent!.split('\n')[0]).toBe('No files on disk');
  });

  it('Remove from Foxbloom asks for the PIN, deletes without the files, and leaves the page for good', async () => {
    const net = await mount({ 'DELETE /api/media/7?deleteFiles=false': {} });
    await press(byKey('remove'));
    await press(host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect(host.textContent).toContain('PIN for ann');
    expect(deletes(net)).toEqual([]);
    await digits('1234');
    expect(deletes(net)).toEqual(['/api/media/7?deleteFiles=false']);
    expect(host.querySelector('.title-page')).toBeNull();
    expect(byKey('open')).not.toBeNull();
    await back(); // Back from the screen underneath: not the removed title
    expect(host.querySelector('.title-page')).toBeNull();
  });

  it('a screen opened over the title while the removal is in flight: when it is closed the removed title goes too', async () => {
    let finish: () => void = () => {};
    const net = await mount({ 'DELETE /api/media/7?deleteFiles=false': () => new Promise((res) => (finish = () => res({}))) });
    void net;
    await press(byKey('remove'));
    await press(host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await digits('1234');
    expect(host.querySelector('.title-page')).not.toBeNull(); // the delete is still on its way
    await press(byKey('releases')); // something is opened over the page meanwhile
    expect(host.querySelector('[data-screen="releases"]')).not.toBeNull();
    await act(async () => finish());
    await settle();
    await back(); // closes the covering screen
    expect(host.querySelector('.title-page')).toBeNull();
    expect(byKey('open')).not.toBeNull();
  });

  it('Remove and delete files sends deleteFiles=true (no PIN again within 10 minutes)', async () => {
    const net = await mount({ 'DELETE /api/media/7?deleteFiles=true': {} });
    await press(byKey('remove'));
    await press(host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    await digits('1234');
    expect(deletes(net)).toEqual(['/api/media/7?deleteFiles=true']);
  });

  it("when some files couldn't be deleted, says which after the page has gone", async () => {
    await mount({ 'DELETE /api/media/7?deleteFiles=true': { errors: ['D:\\Movies\\Dune.mkv: in use', 'D:\\Movies\\Dune.srt: denied'] } });
    await press(byKey('remove'));
    await press(host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    await digits('1234');
    expect(host.querySelector('.title-page')).toBeNull();
    expect(host.querySelector('h2')!.textContent).toBe("Removed, but some files couldn't be deleted");
    expect(host.querySelector('.choice-message')!.textContent).toBe('D:\\Movies\\Dune.mkv: in use\nD:\\Movies\\Dune.srt: denied');
    expect(labels()).toEqual(['OK']);
    await press(host.querySelector('.choice-btn') as HTMLElement);
    expect(host.querySelector('.choice-btn')).toBeNull();
    expect(byKey('open')).not.toBeNull();
  });

  it("when removing fails, the title page stays and shows the server's message", async () => {
    await mount({ 'DELETE /api/media/7?deleteFiles=false': failWith(500, { error: 'Could not remove it' }) });
    await press(byKey('remove'));
    await press(host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await digits('1234');
    expect(host.querySelector('.title-page')).not.toBeNull();
    expect(host.querySelector('.manage-error')!.textContent).toBe('Could not remove it');
    expect(byKey('remove').classList.contains('focused')).toBe(true);
  });

  it('a failing file check shows its message and offers nothing', async () => {
    await mount({ '/api/media/7/files': failWith(500, { error: 'Cannot read the folder' }) });
    await press(byKey('remove'));
    expect(host.querySelector('.choice-btn')).toBeNull();
    expect(host.querySelector('.manage-error')!.textContent).toBe('Cannot read the folder');
  });

  it('Back on the PIN screen cancels the removal', async () => {
    const net = await mount({});
    await press(byKey('remove'));
    await press(host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await back();
    expect(deletes(net)).toEqual([]);
    expect(host.querySelector('.title-page')).not.toBeNull();
  });
});

describe('Title seasons and episodes', () => {
  let host: HTMLElement;
  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });
  const E = (id: number, season: number, episode: number, over: object = {}) => ({
    id, season, episode, title: 'Ep ' + episode, air_date: null, overview: null, has_file: true, aired: true, monitored: true, downloading: false, ...over,
  });
  const base = (over: object = {}) => ({
    id: 7, type: 'show', title: 'Severance', year: 2022, poster: null, backdrop: null, overview: '', status: null, has_file: true, episodeCount: 5, episodeFileCount: 3,
    season_names: {}, monitored: true, anime_audio: null, root_folder: 'D:\\Shows', folder_name: 'Severance', file_path: null,
    search: { running: false, step: null, message: null, finishedAt: null }, play: { kind: 'episode', id: 51, label: 'S01E01', episodeTitle: 'Ep 1', resume: false, minutesLeft: null },
    episodes: [E(51, 1, 1), E(55, 2, 1), E(56, 2, 2, { has_file: false, monitored: false }), E(57, 2, 3, { has_file: false, aired: false }), E(58, 2, 4, { has_file: false, downloading: true })], ...over,
  });
  const admin = { user: { role: 'admin', needsApproval: false } };

  const mount = async (routes: Record<string, unknown>) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': admin, '/api/media/7': base(), '/api/play/progress/7': {}, ...routes });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={titleScreen(session, 7)} />, host);
    });
    await settle();
    await press(byKey('season:2'));
    return net;
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const press = async (el: HTMLElement) => {
    await act(async () => {
      focusElement(el, host);
      el.click();
    });
    await settle();
  };
  const key = async (keyCode: number) => {
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
    });
    await settle();
  };
  const writes = (net: { requests: { method: string; path: string; body: unknown }[] }) => net.requests.filter((r) => r.method !== 'GET').map((r) => r.method + ' ' + r.path + ' ' + JSON.stringify(r.body));
  const gets = (net: { requests: { method: string; path: string }[] }, path: string) => net.requests.filter((r) => r.method === 'GET' && r.path === path).length;

  it('has the season actions under the season picker', async () => {
    await mount({});
    expect(byKey('season:2:watched').textContent).toBe('Mark watched');
    expect(byKey('season:2:wanted').textContent).toBe('Get this season');
    expect(byKey('season:2:wanted').getAttribute('aria-checked')).toBe('false'); // one episode is not wanted
    expect(byKey('season:2:search').textContent).toBe('Search');
    expect(byKey('season:2:pack').textContent).toBe('Find pack');
    const picker = host.querySelector('.segmented')!;
    const actions = host.querySelector('.season-actions')!;
    expect(picker.compareDocumentPosition(actions) & 4).toBeTruthy(); // after the picker
  });

  it('Mark watched puts a mark on every episode that is out, then reloads marks and title', async () => {
    let marked = false;
    const net = await mount({
      '/api/play/progress/7': () => Promise.resolve(marked ? { '55': { position: 0, duration: 0, watched: true }, '56': { position: 0, duration: 0, watched: true }, '58': { position: 0, duration: 0, watched: true } } : {}),
      'PUT /api/media/7/watched': () => ((marked = true), Promise.resolve({})),
    });
    const before = gets(net, '/api/play/progress/7');
    await press(byKey('season:2:watched'));
    expect(writes(net)).toEqual(['PUT /api/media/7/watched {"episodeIds":[55,56,58],"watched":true}']);
    expect(gets(net, '/api/play/progress/7')).toBe(before + 1);
    expect(byKey('season:2:watched').textContent).toBe('Watched');
    expect(byKey('season:2:watched').classList.contains('focused')).toBe(true);
  });

  it('Get this season patches the season', async () => {
    const net = await mount({ 'PATCH /api/media/7/seasons/2': {} });
    await press(byKey('season:2:wanted'));
    expect(writes(net)).toEqual(['PATCH /api/media/7/seasons/2 {"monitored":true}']);
  });

  it('Search posts the season; Find pack opens the releases for it', async () => {
    const net = await mount({ 'POST /api/media/7/search': {} });
    await press(byKey('season:2:search'));
    expect(writes(net)).toEqual(['POST /api/media/7/search {"season":2}']);
    await press(byKey('season:2:pack'));
    expect(host.textContent).toContain('Choose a release · Severance season 2');
    expect(net.calls).toContain('/api/media/7/releases?season=2');
  });

  it('anime says Find batch', async () => {
    await mount({ '/api/media/7': base({ type: 'anime' }) });
    expect(byKey('season:2:pack').textContent).toBe('Find batch');
  });

  it('shows each episode with its status: Downloaded, Missing, Unaired, Downloading', async () => {
    await mount({});
    const status = (id: number) => host.querySelector('[data-ep="' + id + '"] .badge')!.textContent;
    expect([55, 56, 57, 58].map(status)).toEqual(['Downloaded', 'Missing', 'Unaired', 'Downloading']);
  });

  it('an episode that is not downloaded has no playable body, but its buttons take the focus', async () => {
    await mount({});
    expect(byKey('ep:56')).toBeNull();
    expect(byKey('ep:55')).not.toBeNull();
    ['watched', 'wanted', 'search', 'releases'].forEach((a) => expect(byKey('ep:56:' + a)).not.toBeNull());
  });

  it('the watched toggle marks one episode, and the focus stays on it', async () => {
    const net = await mount({ 'PUT /api/media/7/watched': {} });
    await press(byKey('ep:55:watched'));
    expect(writes(net)).toEqual(['PUT /api/media/7/watched {"episodeIds":[55],"watched":true}']);
    expect(byKey('ep:55:watched').classList.contains('focused')).toBe(true);
  });

  it('the wanted toggle patches the episode', async () => {
    const net = await mount({ 'PATCH /api/episodes/56': {}, 'PATCH /api/episodes/55': {} });
    expect(byKey('ep:55:wanted').getAttribute('aria-checked')).toBe('true');
    expect(byKey('ep:56:wanted').getAttribute('aria-checked')).toBe('false');
    await press(byKey('ep:56:wanted'));
    await press(byKey('ep:55:wanted'));
    expect(writes(net)).toEqual(['PATCH /api/episodes/56 {"monitored":true}', 'PATCH /api/episodes/55 {"monitored":false}']);
  });

  it('Search posts the episode, and is disabled for one that has not aired', async () => {
    const net = await mount({ 'POST /api/media/7/search': {} });
    await press(byKey('ep:57:search'));
    expect(byKey('ep:57:search').getAttribute('aria-disabled')).toBe('true');
    expect(writes(net)).toEqual([]);
    await press(byKey('ep:56:search'));
    expect(writes(net)).toEqual(['POST /api/media/7/search {"episodeIds":[56]}']);
  });

  it('Choose a release opens the releases of that episode', async () => {
    const net = await mount({});
    await press(byKey('ep:55:releases'));
    expect(host.textContent).toContain('Choose a release · Severance S2E1');
    expect(net.calls).toContain('/api/media/7/releases?episodeId=55');
  });

  it("shows a failed button's message under its episode", async () => {
    await mount({ 'PUT /api/media/7/watched': failWith(403, { error: 'Not allowed' }) });
    await press(byKey('ep:55:watched'));
    expect(host.querySelector('[data-ep="55"]')!.parentElement!.querySelector('.manage-error')!.textContent).toBe('Not allowed');
    expect(byKey('ep:55:watched').classList.contains('focused')).toBe(true);
  });

  it('the body of a downloaded episode still plays it', async () => {
    await mount({});
    await press(byKey('ep:55'));
    expect(host.querySelector('.player')).not.toBeNull();
  });

  describe('moving with the arrows', () => {
    const real = HTMLElement.prototype.getBoundingClientRect;
    beforeEach(() => {
      const col: Record<string, [number, number]> = { body: [0, 800], watched: [820, 1000], wanted: [1020, 1200], search: [1220, 1400], releases: [1420, 1600] };
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        const row = this.closest('[data-ep]') as HTMLElement | null;
        if (!row) return real.call(this);
        const top = 300 + Array.prototype.indexOf.call(row.parentElement!.parentElement!.children, row.parentElement) * 100;
        const k = this.getAttribute('data-key') || '';
        const [l, r] = col[k.indexOf(':', 3) >= 0 ? k.slice(k.lastIndexOf(':') + 1) : 'body'] || [0, 0];
        return { top, bottom: top + 80, left: l, right: r, width: r - l, height: 80 } as DOMRect;
      };
    });
    afterEach(() => {
      HTMLElement.prototype.getBoundingClientRect = real;
    });

    it('Right from an episode body reaches its watched toggle, and Down from its last button goes on to the next episode', async () => {
      await mount({});
      await act(async () => focusElement(byKey('ep:55'), host));
      await key(39);
      expect(byKey('ep:55:watched').classList.contains('focused')).toBe(true);
      await key(39);
      await key(39);
      await key(39);
      expect(byKey('ep:55:releases').classList.contains('focused')).toBe(true);
      await key(40);
      const f = host.querySelector('.focused') as HTMLElement;
      expect((f.closest('[data-ep]') as HTMLElement).getAttribute('data-ep')).toBe('56');
    });
  });
});

describe('Title fix round', () => {
  const pinned: Profile = setPin({ ...profile }, '1234');
  let host: HTMLElement;
  beforeEach(() => {
    localStorage.clear();
    forgetAdminPin();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });
  const idle = { running: false, step: null, message: null, finishedAt: null };
  const E = (id: number, season: number, episode: number, over: object = {}) => ({
    id, season, episode, title: 'Ep ' + episode, air_date: null, overview: null, has_file: true, aired: true, monitored: true, downloading: false, ...over,
  });
  const movie = (over: object = {}) => ({
    id: 7, type: 'movie', title: 'Dune', year: 2021, poster: null, backdrop: null, overview: '', status: null, has_file: true, episodeCount: 0, episodeFileCount: 0,
    season_names: {}, episodes: [], monitored: true, anime_audio: null, root_folder: 'D:\\Movies', folder_name: 'Dune (2021)', file_path: null, search: idle,
    play: { kind: 'movie', id: 7, label: null, episodeTitle: null, resume: false, minutesLeft: null }, ...over,
  });
  const show = (over: object = {}) =>
    movie({ type: 'show', title: 'Severance', episodes: [E(51, 1, 1), E(52, 2, 1), E(53, 3, 1), E(56, 3, 2, { has_file: false }), E(57, 3, 3, { has_file: false })], play: { kind: 'episode', id: 51, label: 'S01E01', episodeTitle: 'Ep 1', resume: false, minutesLeft: null }, ...over });
  const MB = 1024 * 1024;

  /** A stack of plain screens with the title on top (Back pops them one by one). */
  function Base({ session, name, next }: { session: Session; name: string; next: () => Screen }) {
    const nav = useNav();
    return (
      <button data-focusable data-key={'open-' + name} onClick={() => nav.push(next())}>
        Screen {name}
      </button>
    );
  }
  const mount = async (routes: Record<string, unknown>, depth = 1, info: unknown = { user: { role: 'admin' } }) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [pinned] });
    const net = routeFetch({ '/api/auth/status': info, '/api/play/progress/7': {}, '/api/media/7/files': { count: 3, bytes: 1500 * MB, folders: [] }, ...routes });
    const session = new Session(pinned, net.fetchFn);
    const level = (i: number): Screen => (i >= depth ? titleScreen(session, 7) : { name: 'base' + i, render: () => <Base session={session} name={String(i)} next={() => level(i + 1)} /> });
    await act(async () => {
      render(<App initial={level(0)} />, host);
    });
    await settle();
    for (let i = 0; i < depth; i++) await press(byKey('open-' + i));
    return { net, session };
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const press = async (el: HTMLElement) => {
    await act(async () => {
      focusElement(el, host);
      el.click();
    });
    await settle();
  };
  const key = async (keyCode: number) => {
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
    });
    await settle();
  };
  const digits = async (pin: string) => {
    for (const d of pin.split('')) {
      await act(async () => {
        (Array.prototype.slice.call(host.querySelectorAll('.pin-key')) as HTMLElement[]).filter((b) => b.textContent === d)[0].click();
      });
    }
    await settle();
  };
  const writes = (net: { requests: { method: string; path: string; body: unknown }[] }) => net.requests.filter((r) => r.method !== 'GET').map((r) => r.method + ' ' + r.path + ' ' + JSON.stringify(r.body));

  it('Dismiss hands the focus to the manage row instead of losing it', async () => {
    const at = new Date(Date.now() - 5 * 60000).toISOString();
    await mount({ '/api/media/7': movie({ search: { running: false, step: null, message: 'Nothing found.', finishedAt: at } }) });
    await press(byKey('dismiss'));
    expect(host.textContent).not.toContain('Nothing found.');
    const focused = host.querySelectorAll('.focused');
    expect(focused.length).toBe(1);
    expect(focused[0].closest('.title-manage')).not.toBeNull();
  });

  it('with nothing downloaded: "Find a download" (movie) / "Find episodes" (show) posts the same search', async () => {
    const { net } = await mount({ '/api/media/7': movie({ play: null }), 'POST /api/media/7/search': {} });
    expect(byKey('find').textContent).toBe('Find a download');
    await press(byKey('find'));
    expect(writes(net)).toEqual(['POST /api/media/7/search {}']);
    act(() => {
      render(null, host);
    });
    await mount({ '/api/media/7': show({ play: null }) });
    expect(byKey('find').textContent).toBe('Find episodes');
    act(() => {
      render(null, host);
    });
    await mount({ '/api/media/7': movie() });
    expect(byKey('find')).toBeNull();
  });

  it('a button stays busy until the page has its new data, so a second OK sends nothing', async () => {
    let gets = 0;
    let release: (v: unknown) => void = () => {};
    const { net } = await mount({
      '/api/media/7': () => (++gets === 2 ? new Promise((r) => (release = r)) : Promise.resolve(movie())),
      'PATCH /api/media/7': {},
    });
    await press(byKey('monitor'));
    expect(writes(net).length).toBe(1);
    await press(byKey('monitor')); // the reload is still on its way
    expect(writes(net).length).toBe(1);
    await act(async () => release(movie({ monitored: false })));
    await settle();
    await press(byKey('monitor'));
    expect(writes(net).length).toBe(2);
  });

  it("an earlier failed button's message goes once a later one works", async () => {
    await mount({ '/api/media/7': movie(), 'PATCH /api/media/7': failWith(403, { error: 'Not allowed' }), 'POST /api/media/7/refresh': {} });
    await press(byKey('monitor'));
    expect(host.querySelector('.manage-error')!.textContent).toBe('Not allowed');
    await press(byKey('refresh'));
    expect(host.querySelector('.manage-error')).toBeNull();
  });

  it('a status check that fails leaves the page without admin controls (and no unhandled rejection)', async () => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [pinned] });
    const net = routeFetch({ '/api/media/7': movie(), '/api/play/progress/7': {} });
    const session = new Session(pinned, net.fetchFn);
    session.info = () => Promise.reject(new Error('no answer'));
    await act(async () => {
      render(<App initial={titleScreen(session, 7)} />, host);
    });
    await settle();
    expect(byKey('monitor')).not.toBeNull();
    expect(byKey('remove')).toBeNull();
  });

  it('Back from Releases puts the focus on the Choose a release button again', async () => {
    await mount({ '/api/media/7': movie(), '/api/media/7/releases': [] });
    await press(byKey('releases'));
    expect(host.querySelector('[data-screen="releases"]')).not.toBeNull();
    await key(10009);
    expect(host.querySelector('[data-screen="releases"]')).toBeNull();
    expect(byKey('releases').classList.contains('focused')).toBe(true);
    expect(host.querySelectorAll('.focused').length).toBe(1);
  });

  it('Back while the files are being counted: no dialog is pushed over the screen underneath', async () => {
    let answer: (v: unknown) => void = () => {};
    await mount({ '/api/media/7': movie(), '/api/media/7/files': () => new Promise((r) => (answer = r)) });
    await press(byKey('remove'));
    await key(10009); // back to screen 0
    expect(byKey('open-0')).not.toBeNull();
    await act(async () => answer({ count: 3, bytes: 1500 * MB, folders: [] }));
    await settle();
    expect(host.querySelector('.choice-btn')).toBeNull();
    expect(byKey('open-0')).not.toBeNull();
  });

  it('Back while the DELETE is on its way: the reply does not pop the screen Back returned to', async () => {
    let answer: (v: unknown) => void = () => {};
    await mount({ '/api/media/7': movie(), 'DELETE /api/media/7?deleteFiles=false': () => new Promise((r) => (answer = r)) }, 3);
    await press(byKey('remove'));
    await press(host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await digits('1234');
    await key(10009); // from the title to screen 2
    expect(byKey('open-2')).not.toBeNull();
    await act(async () => answer({}));
    await settle();
    expect(byKey('open-2')).not.toBeNull(); // not popped on to screen 1
    expect(byKey('open-1')).toBeNull();
  });

  describe('seasons', () => {
    it('the chosen season is still open after Find pack and Back, with the focus on that Find pack button', async () => {
      await mount({ '/api/media/7': show(), '/api/media/7/releases?season=3': [] });
      await press(byKey('season:3'));
      expect(byKey('season:3').classList.contains('on')).toBe(true);
      await press(byKey('season:3:pack'));
      expect(host.querySelector('[data-screen="releases"]')).not.toBeNull();
      await key(10009);
      expect(byKey('season:3').classList.contains('on')).toBe(true);
      expect(host.querySelector('[data-ep="56"]')).not.toBeNull();
      expect(byKey('season:3:pack').classList.contains('focused')).toBe(true);
    });

    it('episode Search waits while any search is running', async () => {
      await mount({ '/api/media/7': show({ search: { running: true, step: 'Asking', message: null, finishedAt: null } }) });
      await press(byKey('season:3'));
      expect(byKey('ep:56:search').getAttribute('aria-disabled')).toBe('true');
    });
  });

  describe('sideways moves stay in the row', () => {
    const real = HTMLElement.prototype.getBoundingClientRect;
    beforeEach(() => {
      const col: Record<string, [number, number]> = { body: [0, 800], watched: [820, 1000], wanted: [1020, 1200], search: [1220, 1400], releases: [1420, 1600] };
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        const row = this.closest('[data-ep]') as HTMLElement | null;
        if (!row) return real.call(this);
        const top = 300 + Array.prototype.indexOf.call(row.parentElement!.parentElement!.children, row.parentElement) * 100;
        const k = this.getAttribute('data-key') || '';
        const [l, r] = col[k.indexOf(':', 3) >= 0 ? k.slice(k.lastIndexOf(':') + 1) : 'body'] || [0, 0];
        return { top, bottom: top + 80, left: l, right: r, width: r - l, height: 80 } as DOMRect;
      };
    });
    afterEach(() => {
      HTMLElement.prototype.getBoundingClientRect = real;
    });

    it('Left from the first chip of an episode that is not downloaded does nothing, and Right from its last button too', async () => {
      await mount({ '/api/media/7': show() });
      await press(byKey('season:3'));
      await act(async () => focusElement(byKey('ep:56:watched'), host));
      await key(37);
      expect(byKey('ep:56:watched').classList.contains('focused')).toBe(true);
      await act(async () => focusElement(byKey('ep:56:releases'), host));
      await key(39);
      expect(byKey('ep:56:releases').classList.contains('focused')).toBe(true);
    });
  });
});
