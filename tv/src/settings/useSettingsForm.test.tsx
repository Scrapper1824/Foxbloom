import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useNav, type Screen } from '../app';
import type { Session } from '../session';
import { failWith } from '../testing';
import { TextField } from './fields';
import { KEY, settingsFixture, settingsHost } from './fixtures';
import { SaveBar } from './SaveBar';
import { SettingsStore, useLeaveGuard, useSettingsForm } from './useSettingsForm';

function Page({ session, store }: { session: Session; store: SettingsStore }) {
  const f = useSettingsForm(session, store);
  useLeaveGuard(session, store);
  if (f.loadError) return <p class="err">{f.loadError}</p>;
  if (!f.form) return <p>Loading</p>;
  return (
    <div data-screen="settings">
      <header class="topbar">
        <button data-focusable data-key="nav-library" onClick={() => document.body.setAttribute('data-went', 'library')}>
          Library
        </button>
      </header>
      <TextField id="cat" label="Category" value={f.form.qbitCategory} onChange={(v) => f.set({ qbitCategory: v })} />
      <TextField id="url" label="URL" value={f.form.prowlarrUrl} onChange={(v) => f.set({ prowlarrUrl: v })} />
      <SaveBar form={f} />
    </div>
  );
}

function Base({ next }: { next: () => Screen }) {
  const nav = useNav();
  return (
    <button data-focusable data-key="open" onClick={() => nav.push(next())}>
      Open settings
    </button>
  );
}

describe('useSettingsForm', () => {
  const t = settingsHost();
  beforeEach(() => {
    t.setup();
    document.body.removeAttribute('data-went');
  });
  afterEach(t.teardown);
  let store: SettingsStore;
  const settings = settingsFixture();
  const mount = async (routes: Record<string, unknown> = {}) => {
    store = new SettingsStore();
    const m = await t.mount(
      (session) => ({ name: 'base', render: () => <Base next={() => ({ name: 'settings', render: () => <Page session={session} store={store} /> })} /> }),
      { '/api/settings': settings, ...routes },
    );
    await t.press(t.byKey('open'));
    return m;
  };
  const edit = async (key: string, text: string) => {
    await t.press(t.byKey('f:' + key));
    await t.type(text);
    await t.press((Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0]);
  };
  const onSettings = () => t.host.querySelector('[data-screen="settings"]') !== null;

  it('loads /api/settings; nothing is dirty and there is no save bar', async () => {
    const { net } = await mount();
    expect(net.calls.filter((c) => c === '/api/settings').length).toBe(1);
    expect(store.dirty).toBe(false);
    expect(t.host.querySelector('.save-bar')).toBeNull();
    expect(t.byKey('f:cat').querySelector('.field-row-value')!.textContent).toBe('foxbloom');
  });

  it('shows why the first load failed', async () => {
    await mount({ '/api/settings': 500 });
    expect(t.host.querySelector('.err')!.textContent).toContain('Something went wrong');
  });

  it('an edit makes the save bar appear: Unsaved changes, Save, Discard', async () => {
    await mount();
    await edit('cat', 'x');
    expect(store.dirty).toBe(true);
    expect(t.host.querySelector('.save-bar')!.textContent).toContain('Unsaved changes');
    expect(t.texts('.save-bar .btn')).toEqual(['Save', 'Discard']);
  });

  it('Discard puts the saved values back and hides the bar', async () => {
    await mount();
    await edit('cat', 'x');
    await t.press(t.byKey('savebar:discard'));
    expect(store.form).toEqual(settings);
    expect(t.host.querySelector('.save-bar')).toBeNull();
    expect(t.byKey('f:cat').querySelector('.field-row-value')!.textContent).toBe('foxbloom');
  });

  it('Save asks for the PIN once, sends the whole edited form, and takes the reply as the saved form', async () => {
    const reply = settingsFixture({ qbitCategory: 'foxbloomx', prowlarrUrl: 'http://other:9696' });
    const { net } = await mount({ 'PUT /api/settings': reply });
    await edit('cat', 'x');
    await t.press(t.byKey('savebar:save'));
    expect(t.host.textContent).toContain('PIN for ann');
    expect(t.writes(net)).toEqual([]);
    await t.digits('1234');
    expect(t.writes(net)).toEqual(['PUT /api/settings']);
    const put = net.requests.filter((r) => r.method === 'PUT')[0];
    expect(put.body).toEqual({ ...settings, qbitCategory: 'foxbloomx' });
    expect(store.saved).toEqual(reply);
    expect(store.form).toEqual(reply);
    expect(store.dirty).toBe(false);
    expect(t.host.querySelector('.save-bar')).toBeNull();
    // Within ten minutes the PIN is not asked again.
    await edit('url', 'y');
    await t.press(t.byKey('savebar:save'));
    expect(t.host.textContent).not.toContain('PIN for');
    expect(t.writes(net)).toEqual(['PUT /api/settings', 'PUT /api/settings']);
  });

  it('a refused save shows the server\'s message, keeps the edits and keeps the focus on Save', async () => {
    const { net } = await mount({ 'PUT /api/settings': failWith(403, { error: 'Only admins can change settings' }) });
    await edit('cat', 'x');
    await t.press(t.byKey('savebar:save'));
    await t.digits('1234');
    expect(t.writes(net)).toEqual(['PUT /api/settings']);
    expect(t.host.querySelector('.save-bar-error')!.textContent).toBe('Only admins can change settings');
    expect(store.dirty).toBe(true);
    expect(store.form!.qbitCategory).toBe('foxbloomx');
    expect(t.focused()!.getAttribute('data-key')).toBe('savebar:save');
  });

  describe('leaving with unsaved changes', () => {
    it('Back with nothing changed just goes back', async () => {
      await mount();
      await t.pressKey(KEY.back);
      expect(onSettings()).toBe(false);
      expect(t.byKey('open')).not.toBeNull();
    });

    it('Back asks "Save changes?" with Save / Discard / Keep editing, Keep editing focused; Keep editing stays', async () => {
      await mount();
      await edit('cat', 'x');
      await t.pressKey(KEY.back);
      expect(t.host.querySelector('h2')!.textContent).toBe('Save changes?');
      expect(t.texts('.choice-btn')).toEqual(['Save', 'Discard', 'Keep editing']);
      expect(t.host.querySelector('.choice-btn.focused')!.textContent).toBe('Keep editing');
      await t.press(t.host.querySelector('.choice-btn.focused') as HTMLElement);
      expect(onSettings()).toBe(true);
      expect(store.dirty).toBe(true);
    });

    it('Back on the question itself is Keep editing', async () => {
      await mount();
      await edit('cat', 'x');
      await t.pressKey(KEY.back);
      await t.pressKey(KEY.back);
      expect(onSettings()).toBe(true);
      expect(store.dirty).toBe(true);
    });

    it('Discard throws the edits away and leaves', async () => {
      const { net } = await mount();
      await edit('cat', 'x');
      await t.pressKey(KEY.back);
      await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
      expect(onSettings()).toBe(false);
      expect(store.dirty).toBe(false);
      expect(t.writes(net)).toEqual([]);
    });

    it('Save asks for the PIN, saves the form, then leaves', async () => {
      const { net } = await mount({ 'PUT /api/settings': settingsFixture({ qbitCategory: 'foxbloomx' }) });
      await edit('cat', 'x');
      await t.pressKey(KEY.back);
      await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
      expect(t.host.textContent).toContain('PIN for ann');
      await t.digits('1234');
      expect(t.writes(net)).toEqual(['PUT /api/settings']);
      expect(onSettings()).toBe(false);
      expect(store.dirty).toBe(false);
    });

    it('Save that the server refuses does not leave', async () => {
      await mount({ 'PUT /api/settings': failWith(403, { error: 'No' }) });
      await edit('cat', 'x');
      await t.pressKey(KEY.back);
      await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
      await t.digits('1234');
      expect(onSettings()).toBe(true);
      expect(t.host.querySelector('.save-bar-error')!.textContent).toBe('No');
    });

    it('a menu button asks too, and goes there once Discard is chosen', async () => {
      await mount();
      await edit('cat', 'x');
      await t.press(t.byKey('nav-library'));
      expect(t.host.querySelector('h2')!.textContent).toBe('Save changes?');
      expect(document.body.getAttribute('data-went')).toBeNull();
      await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
      expect(document.body.getAttribute('data-went')).toBe('library');
    });

    it('a menu button with nothing changed just goes', async () => {
      await mount();
      await t.press(t.byKey('nav-library'));
      expect(document.body.getAttribute('data-went')).toBe('library');
    });
  });
});
