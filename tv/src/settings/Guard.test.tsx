import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KEY, settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';

describe('Settings leave guard in the shell', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(t.teardown);

  const open = async (over: Record<string, unknown> = {}) => {
    const m = await t.mount((s) => settingsScreen(s), {
      '/api/auth/status': { user: { role: 'admin' } },
      '/api/settings': settingsFixture(),
      '/api/system/folders': { moviesRoots: [], showsRoots: [], animeRoots: [] },
      'POST /api/settings/test/ffmpeg': { ok: true, message: 'ok' },
      '/api/queue': [],
      ...over,
    });
    await t.press(t.byKey('sec:connections'));
    return m;
  };
  const dirty = async () => {
    await t.press(t.byKey('f:qbitCategory'));
    await t.type('x');
    await t.press((Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0]);
  };

  it('F7: the Settings icon itself is not leaving, so it does not ask', async () => {
    await open();
    await dirty();
    await t.press(t.byKey('nav-settings'));
    expect(t.host.querySelector('h2')!.textContent).not.toBe('Save changes?');
    expect(t.host.querySelector('.save-bar')).not.toBeNull();
  });

  it('F8: the admin page is back at once when the keyboard closes, so Back still asks', async () => {
    await open();
    await t.press(t.byKey('f:qbitCategory'));
    await t.type('x');
    const save = (Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0];
    act(() => {
      save.click();
    });
    expect(t.host.querySelector('.settings-nav')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: KEY.back }));
    });
    expect(t.host.querySelector('h2')!.textContent).toBe('Save changes?');
  });

  it('F9: Discard from a menu button really goes there, even if the menu is drawn a moment later', async () => {
    await open();
    await dirty();
    await t.press(t.byKey('nav-downloads'));
    await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    await t.pressKey(0);
    expect(t.host.querySelector('[data-screen="downloads"]')).not.toBeNull();
  });

  it('F10: while a save is running Back does not open a dialog whose Save would do nothing', async () => {
    let release: (v: unknown) => void = () => {};
    await open({ 'PUT /api/settings': () => new Promise((r) => (release = r)) });
    await dirty();
    await t.press(t.byKey('savebar:save'));
    await t.digits('1234');
    expect(t.byKey('savebar:save').textContent).toBe('Saving…');
    await t.pressKey(KEY.back);
    expect(t.host.querySelector('.choice-btn')).toBeNull();
    expect(t.host.querySelector('[data-screen="settings"]')).not.toBeNull();
    release(settingsFixture({ qbitCategory: 'foxbloomx' }));
  });

  it('F11: a status row keeps its mark and text in an inner flex line', async () => {
    await open();
    await t.press(t.byKey('sec:overview'));
    const row = t.byKey('status:folders');
    expect(row.children.length).toBe(1);
    expect((row.children[0] as HTMLElement).className).toBe('status-line');
  });
});
