import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { failWith } from '../testing';
import { KEY, settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';

describe('Settings: Downloading', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(t.teardown);

  const open = async (over: Record<string, unknown> = {}) => {
    const m = await t.mount((s) => settingsScreen(s), {
      '/api/auth/status': { user: { role: 'admin' } },
      '/api/settings': settingsFixture(),
      '/api/system/folders': { moviesRoots: [], showsRoots: [], animeRoots: [] },
      'POST /api/settings/test/ffmpeg': { ok: true, message: 'ok' },
      ...over,
    });
    await t.press(t.byKey('sec:downloading'));
    return m;
  };
  const row = (id: string) => t.byKey('f:' + id);
  const value = (id: string) => row(id).querySelector('.field-row-value')!.textContent;
  const writes = (net: { requests: { method: string; path: string }[] }) => t.writes(net).filter((w) => w.indexOf('/api/settings/test/') < 0);

  it('shows every field with its current value', async () => {
    await open();
    expect(t.texts('.downloading .list-heading')).toEqual(['Release rules', 'Checking for new episodes']);
    expect(value('preferredResolution')).toBe('1080p');
    expect(value('minSeeders')).toBe('‹3›');
    expect(value('maxMovieSizeGb')).toBe('‹15›');
    expect(value('maxEpisodeSizeGb')).toBe('‹4›');
    expect(row('allow4k').querySelector('.chip')!.textContent).toBe('Off');
    expect(t.host.querySelector('.field-seg .seg-btn.on')!.textContent).toBe('Sub');
    expect(value('monitorIntervalMinutes')).toBe('‹30›');
    expect(value('researchIntervalHours')).toBe('‹12›');
  });

  it('preferred resolution is a choice of the website\'s four, the current one focused', async () => {
    await open();
    await t.press(row('preferredResolution'));
    expect(t.texts('.choice-btn')).toEqual(['2160p', '1080p', '720p', '480p']);
    expect(t.host.querySelector('.choice-btn.focused')!.textContent).toBe('1080p');
    await t.press(t.host.querySelectorAll('.choice-btn')[2] as HTMLElement);
    expect(value('preferredResolution')).toBe('720p');
    expect(t.host.querySelector('.save-bar')).not.toBeNull();
  });

  it('seeders go by 1, movie and episode sizes by half a GB', async () => {
    await open();
    await t.press(row('minSeeders'));
    await t.pressKey(KEY.right);
    expect(value('minSeeders')).toBe('‹4›');
    await t.press(row('maxMovieSizeGb'));
    await t.pressKey(KEY.right);
    expect(value('maxMovieSizeGb')).toBe('‹15.5›');
    await t.press(row('maxEpisodeSizeGb'));
    await t.pressKey(KEY.left);
    expect(value('maxEpisodeSizeGb')).toBe('‹3.5›');
  });

  it('Allow 4K flips on OK; Sub / Dub picks the default anime audio', async () => {
    await open();
    await t.press(row('allow4k'));
    expect(row('allow4k').querySelector('.chip')!.textContent).toBe('On');
    await t.press(t.byKey('f:defaultAnimeAudio:dub'));
    expect(t.host.querySelector('.field-seg .seg-btn.on')!.textContent).toBe('Dub');
  });

  it('saving sends the edited form (PIN first)', async () => {
    const { net } = await open({ 'PUT /api/settings': settingsFixture({ allow4k: true, defaultAnimeAudio: 'dub' }) });
    await t.press(row('allow4k'));
    await t.press(t.byKey('f:defaultAnimeAudio:dub'));
    await t.press(t.byKey('savebar:save'));
    await t.digits('1234');
    const put = net.requests.filter((r) => r.method === 'PUT')[0];
    expect(put.body).toEqual(settingsFixture({ allow4k: true, defaultAnimeAudio: 'dub' }));
  });

  it('Check now asks for the PIN, then posts /api/system/monitor and says what it did', async () => {
    const { net } = await open({ 'POST /api/system/monitor': { searched: 12, grabs: 3 } });
    expect(t.byKey('monitor:now').textContent).toBe('Check now');
    await t.press(t.byKey('monitor:now'));
    expect(t.host.textContent).toContain('PIN for ann');
    expect(writes(net)).toEqual([]);
    await t.digits('1234');
    expect(writes(net)).toEqual(['POST /api/system/monitor']);
    expect(t.host.querySelector('.downloading .test-result')!.textContent).toBe('Searched 12, grabbed 3');
  });

  it('with unsaved edits, Check now says to save first (F6)', async () => {
    await open();
    expect(t.host.textContent).not.toContain('Save first to use your changes.');
    await t.press(row('allow4k'));
    expect(t.host.textContent).toContain('Save first to use your changes.');
  });

  it('a refused Check now shows the server\'s message', async () => {
    await open({ 'POST /api/system/monitor': failWith(500, { error: 'qBittorrent is not reachable' }) });
    await t.press(t.byKey('monitor:now'));
    await t.digits('1234');
    expect(t.host.querySelector('.downloading .test-result.bad')!.textContent).toBe('qBittorrent is not reachable');
  });
});
