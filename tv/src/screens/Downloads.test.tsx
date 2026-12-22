import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import { forgetAdminPin } from '../adminPin';
import { focusElement } from '../focus';
import { setPin } from '../pin';
import { saveState, type Profile } from '../profiles';
import { failWith, routeFetch, settle } from '../testing';
import { Session } from '../session';
import type { Download } from '../types';
import { downloadsScreen } from './Downloads';

const profile: Profile = setPin({ userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 }, '1234');
const MB = 1024 * 1024;
const dl = (id: number, over: Partial<Download>): Download => ({
  id, media_id: id + 100, media_title: 'Title ' + id, release_title: 'Release.' + id + '.1080p', size: 1.5 * 1024 * MB, state: 'downloading', progress: 0.42, error: null,
  save_path: '/dl/' + id, select_files: 0, created_at: new Date().toISOString(), speed: 3.2 * MB, eta: 720, ...over,
});
const fixture: Download[] = [
  dl(9, { media_title: 'Dune', select_files: 1 }),
  dl(10, { state: 'failed', error: 'Import failed: disk full', speed: undefined, eta: undefined }),
  dl(11, { state: 'failed', error: 'No seeders', speed: undefined, eta: undefined }),
  dl(12, { speed: 0, eta: 0 }),
  dl(13, { state: 'importing', progress: 1, speed: undefined, eta: undefined }),
];
const adminStatus = { user: { role: 'admin', needsApproval: false } };
const userStatus = { user: { role: 'user', needsApproval: false } };

describe('Downloads screen', () => {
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

  const mount = async (routes: Record<string, unknown>, status: unknown = adminStatus) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': status, ...routes });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={downloadsScreen(session)} />, host);
    });
    await settle();
    return net;
  };
  const byKey = (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement;
  const row = (id: number) => host.querySelector('[data-row="' + id + '"]') as HTMLElement;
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
  const dels = (net: { requests: { method: string; path: string }[] }) => net.requests.filter((r) => r.method !== 'GET').map((r) => r.method + ' ' + r.path);

  it('shows each download: release, progress, speed, size, chips, errors', async () => {
    await mount({ '/api/queue': fixture });
    const r9 = row(9);
    expect(r9.querySelector('.list-row-title')!.textContent).toBe('Dune');
    expect(r9.querySelector('.list-row-sub')!.textContent).toBe('Release.9.1080p');
    expect(r9.querySelector('.dl-pct')!.textContent).toBe('42%');
    expect((r9.querySelector('.dl-fill') as HTMLElement).style.width).toBe('42%');
    expect(r9.querySelector('.dl-meta')!.textContent).toContain('3.2 MB/s · 12 min left');
    expect(r9.querySelector('.dl-meta')!.textContent).toContain('1.50 GB');
    expect(r9.querySelector('.dl-chip')!.textContent).toBe('Wanted files only');
    expect(row(12).querySelector('.dl-meta')!.textContent).toContain('Stalled');
    expect(row(13).querySelector('.dl-pct')!.textContent).toBe('importing');
    expect(row(10).querySelector('.badge')!.textContent).toBe('failed');
    expect(row(10).querySelector('.badge')!.className).toContain('danger');
    expect(row(10).querySelector('.list-row-error')!.textContent).toBe('Import failed: disk full');
    expect(row(10).querySelector('.dl-fill')).toBeNull();
  });

  it('admin: Cancel offers three choices with Keep downloading focused; Keep does nothing', async () => {
    const net = await mount({ '/api/queue': fixture });
    await press(byKey('dl:9:cancel'));
    expect(host.querySelector('h2')!.textContent).toBe('Cancel this download?');
    const labels = (Array.prototype.slice.call(host.querySelectorAll('.choice-btn')) as HTMLElement[]).map((b) => b.textContent);
    expect(labels).toEqual(['Cancel download', 'Cancel and delete files', 'Keep downloading']);
    expect(host.querySelector('.choice-btn.danger')!.textContent).toBe('Cancel and delete files');
    expect(host.querySelector('.choice-btn.focused')!.textContent).toBe('Keep downloading');
    await press(host.querySelector('.choice-btn.focused') as HTMLElement);
    expect(host.textContent).not.toContain('PIN for');
    expect(dels(net)).toEqual([]);
    expect(host.querySelector('[data-screen="downloads"]')).not.toBeNull();
  });

  it('admin: Cancel download asks for the PIN, then deletes without deleting files', async () => {
    const net = await mount({ '/api/queue': fixture, 'DELETE /api/queue/9?deleteFiles=false': {} });
    await press(byKey('dl:9:cancel'));
    await press(host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect(host.textContent).toContain('PIN for ann');
    await digits('1234');
    expect(dels(net)).toEqual(['DELETE /api/queue/9?deleteFiles=false']);
  });

  it('admin: Cancel and delete files deletes with deleteFiles=true', async () => {
    const net = await mount({ '/api/queue': fixture, 'DELETE /api/queue/9?deleteFiles=true': {} });
    await press(byKey('dl:9:cancel'));
    await press(host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    await digits('1234');
    expect(dels(net)).toEqual(['DELETE /api/queue/9?deleteFiles=true']);
  });

  it('a download that is importing cannot have its files deleted', async () => {
    await mount({ '/api/queue': fixture });
    await press(byKey('dl:13:cancel'));
    const labels = (Array.prototype.slice.call(host.querySelectorAll('.choice-btn')) as HTMLElement[]).map((b) => b.textContent);
    expect(labels).toEqual(['Cancel download', 'Keep downloading']);
  });

  it('admin: a failed download can be cleared (PIN, then DELETE) and shows no Cancel', async () => {
    const net = await mount({ '/api/queue': fixture, 'DELETE /api/queue/11?deleteFiles=false': {} });
    expect(byKey('dl:11:cancel')).toBeNull();
    await press(byKey('dl:11:clear'));
    await digits('1234');
    expect(dels(net)).toEqual(['DELETE /api/queue/11?deleteFiles=false']);
  });

  it('admin: Retry import is only on a failed import, and posts retry-import after the PIN', async () => {
    const net = await mount({ '/api/queue': fixture, 'POST /api/queue/10/retry-import': {} });
    expect(byKey('dl:11:retry')).toBeNull();
    await press(byKey('dl:10:retry'));
    expect(host.textContent).toContain('PIN for ann');
    await digits('1234');
    expect(dels(net)).toEqual(['POST /api/queue/10/retry-import']);
  });

  it("shows the server's message when clearing fails and keeps the focus on the button", async () => {
    await mount({ '/api/queue': fixture, 'DELETE /api/queue/11?deleteFiles=false': failWith(500, { error: 'qBittorrent is not answering' }) });
    await press(byKey('dl:11:clear'));
    await digits('1234');
    expect(row(11).textContent).toContain('qBittorrent is not answering');
    expect(byKey('dl:11:clear').classList.contains('focused')).toBe(true);
  });

  it("keeps the download's own failure on show next to a failed action's message (the action's first)", async () => {
    await mount({ '/api/queue': fixture, 'POST /api/queue/10/retry-import': failWith(500, { error: 'Still cannot import' }) });
    await press(byKey('dl:10:retry'));
    await digits('1234');
    const lines = (Array.prototype.slice.call(row(10).querySelectorAll('.list-row-error')) as HTMLElement[]).map((l) => l.textContent);
    expect(lines).toEqual(['Still cannot import', 'Import failed: disk full']);
  });

  it('Blacklist asks first, opens on Keep it, then posts to /api/queue/<id>/blacklist after the PIN', async () => {
    const net = await mount({ '/api/queue': fixture, 'POST /api/queue/9/blacklist': { ok: true, deletedFiles: 0, keptFiles: 0, searching: true } });
    await press(byKey('dl:9:blacklist'));
    expect(host.querySelector('h2')!.textContent).toBe('Blacklist this release?');
    expect(host.querySelector('.choice-message')!.textContent).toBe('"Release.9.1080p" will be removed and won\'t be grabbed again for Dune. Foxbloom will look for another release if one is still needed.');
    const labels = (Array.prototype.slice.call(host.querySelectorAll('.choice-btn')) as HTMLElement[]).map((b) => b.textContent);
    expect(labels).toEqual(['Blacklist', 'Keep it']);
    expect(host.querySelector('.choice-btn.danger')!.textContent).toBe('Blacklist');
    expect(host.querySelector('.choice-btn.focused')!.textContent).toBe('Keep it');
    await press(host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect(host.textContent).toContain('PIN for ann');
    expect(dels(net)).toEqual([]);
    await digits('1234');
    expect(dels(net)).toEqual(['POST /api/queue/9/blacklist']);
    // So the server refuses if it has been imported meanwhile: this dialog never says a finished file goes.
    expect(net.requests.filter((r) => r.method === 'POST')[0].body).toEqual({ imported: false });
  });

  it('Keep it sends nothing, and a download with no title name says "this title"', async () => {
    const net = await mount({ '/api/queue': [dl(9, { media_title: undefined })] });
    await press(byKey('dl:9:blacklist'));
    expect(host.querySelector('.choice-message')!.textContent).toContain('again for this title. ');
    await press(host.querySelector('.choice-btn.focused') as HTMLElement);
    expect(host.textContent).not.toContain('PIN for');
    expect(dels(net)).toEqual([]);
    expect(host.querySelector('[data-screen="downloads"]')).not.toBeNull();
  });

  it('admin: Blacklist comes after the other buttons, on failed rows too, but not on an importing row', async () => {
    await mount({ '/api/queue': fixture });
    const labels = (id: number) => (Array.prototype.slice.call(row(id).querySelectorAll('.btn')) as HTMLElement[]).map((b) => b.textContent);
    expect(labels(9)).toEqual(['Cancel', 'Blacklist']);
    expect(labels(10)).toEqual(['Retry import', 'Clear', 'Blacklist']);
    expect(labels(11)).toEqual(['Clear', 'Blacklist']);
    expect(labels(13)).toEqual(['Cancel']);
  });

  it("shows the server's message on the row when blacklisting fails", async () => {
    await mount({ '/api/queue': fixture, 'POST /api/queue/9/blacklist': failWith(502, { error: 'qBittorrent is not answering' }) });
    await press(byKey('dl:9:blacklist'));
    await press(host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await digits('1234');
    expect(row(9).querySelector('.list-row-error')!.textContent).toBe('qBittorrent is not answering');
  });

  it('non-admin: no action buttons, but the rows can still take the focus', async () => {
    await mount({ '/api/queue': fixture }, userStatus);
    expect(host.querySelectorAll('.btn').length).toBe(0);
    expect(byKey('dl:9:blacklist')).toBeNull();
    expect(byKey('dl:9')).not.toBeNull();
    expect(host.querySelector('.focused')).not.toBeNull();
  });

  it('says so when nothing is downloading', async () => {
    await mount({ '/api/queue': [] });
    expect(host.textContent).toContain('Nothing downloading.');
  });
});

describe('Downloads polling', () => {
  let host: HTMLElement;
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    host.remove();
    vi.useRealTimers();
  });
  const tick = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  const start = async (queue: Download[]) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch({ '/api/auth/status': userStatus, '/api/queue': queue });
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={downloadsScreen(session)} />, host);
    });
    await tick(0);
    return net;
  };
  const queueCalls = (net: { calls: string[] }) => net.calls.filter((c) => c === '/api/queue').length;

  it('fetches again after 2 s while something is downloading, and stops when the screen is left', async () => {
    const net = await start(fixture);
    expect(queueCalls(net)).toBe(1);
    await tick(1999);
    expect(queueCalls(net)).toBe(1);
    await tick(1);
    expect(queueCalls(net)).toBe(2);
    act(() => {
      render(null, host);
    });
    await tick(30000);
    expect(queueCalls(net)).toBe(2);
  });

  it('waits 10 s when nothing is queued or downloading', async () => {
    const net = await start([dl(11, { state: 'failed', error: 'x' })]);
    await tick(9999);
    expect(queueCalls(net)).toBe(1);
    await tick(1);
    expect(queueCalls(net)).toBe(2);
    act(() => {
      render(null, host);
    });
  });
});
