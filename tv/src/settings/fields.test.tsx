import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { focusElement } from '../focus';
import { SaveBar } from './SaveBar';
import { NumberField, SecretField, SelectField, TextField, ToggleField } from './fields';
import { KEY, settingsFixture, settingsHost } from './fixtures';
import { SettingsStore, useSettingsForm } from './useSettingsForm';
import type { Session } from '../session';

/** One page with a field of each kind, bound to the settings form. */
function Page({ session, store }: { session: Session; store: SettingsStore }) {
  const f = useSettingsForm(session, store);
  if (!f.form) return <p>Loading</p>;
  const s = f.form;
  return (
    <div>
      <TextField id="url" label="Prowlarr URL" hint="Where Prowlarr lives." value={s.prowlarrUrl} onChange={(v) => f.set({ prowlarrUrl: v })} />
      <TextField id="cat" label="Category" value={s.qbitCategory} onChange={(v) => f.set({ qbitCategory: v })} />
      <SecretField id="tmdb" label="TMDB API key" hint="Free at themoviedb.org." value={s.tmdbApiKey} onChange={(v) => f.set({ tmdbApiKey: v })} />
      <SecretField id="omdb" label="OMDb API key" value={s.omdbApiKey} onChange={(v) => f.set({ omdbApiKey: v })} />
      <NumberField id="seeders" label="Minimum seeders" value={s.minSeeders} min={1} max={5} onChange={(v) => f.set({ minSeeders: v })} />
      <NumberField id="movie" label="Max movie size (GB)" value={s.maxMovieSizeGb} min={0} step={0.5} onChange={(v) => f.set({ maxMovieSizeGb: v })} />
      <SelectField id="res" label="Preferred resolution" value={s.preferredResolution} options={[['2160p', '2160p'], ['1080p', '1080p'], ['720p', '720p']]} onChange={(v) => f.set({ preferredResolution: v })} />
      <ToggleField id="4k" label="Allow 4K" value={s.allow4k} onChange={(v) => f.set({ allow4k: v })} />
      <SaveBar form={f} />
    </div>
  );
}

describe('settings fields', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(t.teardown);
  let store: SettingsStore;
  const mount = async () => {
    store = new SettingsStore();
    return t.mount((session) => ({ name: 'page', render: () => <Page session={session} store={store} /> }), { '/api/settings': settingsFixture() });
  };
  const saveKey = () => (Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0];
  const row = (id: string) => t.byKey('f:' + id);
  const focusRow = async (id: string) => {
    await act(async () => focusElement(row(id), t.host));
  };

  it('a text field shows its value (Not set when empty) and its hint', async () => {
    await mount();
    expect(row('url').querySelector('.field-row-label')!.textContent).toBe('Prowlarr URL');
    expect(row('url').querySelector('.field-row-value')!.textContent).toBe('http://localhost:9696');
    expect(row('url').querySelector('.field-row-hint')!.textContent).toBe('Where Prowlarr lives.');
    expect(row('omdb').querySelector('.field-row-value')!.textContent).toBe('Not set');
  });

  it('OK on a text field opens the keyboard with label, hint and the text; Save keeps what was typed', async () => {
    await mount();
    await t.press(row('url'));
    expect(t.host.querySelector('.edit-text h1')!.textContent).toBe('Prowlarr URL');
    expect(t.host.querySelector('.edit-hint')!.textContent).toBe('Where Prowlarr lives.');
    const input = t.host.querySelector('.field-input') as HTMLInputElement;
    expect(input.value).toBe('http://localhost:9696');
    expect(input.type).toBe('text');
    await t.type('9');
    expect(input.value).toBe('http://localhost:96969');
    await t.press(saveKey());
    expect(t.host.querySelector('.edit-text')).toBeNull();
    expect(row('url').querySelector('.field-row-value')!.textContent).toBe('http://localhost:96969');
    expect(store.form!.prowlarrUrl).toBe('http://localhost:96969');
    expect(t.focused()!.getAttribute('data-key')).toBe('f:url');
  });

  it('the keyboard has a backslash for folder paths', async () => {
    await mount();
    await t.press(row('cat'));
    await t.type('\\');
    expect((t.host.querySelector('.field-input') as HTMLInputElement).value).toBe('foxbloom\\');
  });

  it('Cancel and Back leave the text as it was', async () => {
    await mount();
    await t.press(row('url'));
    await t.type('x');
    await t.press(t.byKey('edit:cancel'));
    expect(store.form!.prowlarrUrl).toBe('http://localhost:9696');
    expect(t.host.querySelector('.edit-text')).toBeNull();
    await t.press(row('url'));
    await t.type('x');
    await t.pressKey(KEY.back);
    expect(store.form!.prowlarrUrl).toBe('http://localhost:9696');
    expect(t.host.querySelector('.edit-text')).toBeNull();
  });

  it('a secret shows set / Not set, never the key, and is typed as dots starting empty', async () => {
    await mount();
    expect(row('tmdb').textContent).not.toContain('********');
    expect(row('tmdb').querySelector('.field-row-value')!.textContent).toContain('(set)');
    expect(row('omdb').querySelector('.field-row-value')!.textContent).toBe('Not set');
    await t.press(row('tmdb'));
    expect(t.texts('.choice-btn')).toEqual(['Type a new one', 'Remove it', 'Keep it']);
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    const input = t.host.querySelector('.field-input') as HTMLInputElement;
    expect(input.type).toBe('password');
    expect(input.value).toBe('');
    await t.type('abc');
    await t.press(saveKey());
    expect(store.form!.tmdbApiKey).toBe('abc');
  });

  it('a secret that is set can be removed (F1), with Keep it focused first', async () => {
    await mount();
    await t.press(row('tmdb'));
    expect(t.host.querySelector('.choice-btn.focused')!.textContent).toBe('Keep it');
    await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    expect(store.form!.tmdbApiKey).toBe('');
    expect(row('tmdb').querySelector('.field-row-value')!.textContent).toBe('Not set');
    expect(store.dirty).toBe(true);
  });

  it('Keep it leaves a secret alone', async () => {
    await mount();
    await t.press(row('tmdb'));
    await t.press(t.host.querySelector('.choice-btn.focused') as HTMLElement);
    expect(store.form!.tmdbApiKey).toBe('********');
  });

  it('saving an empty secret keeps the old one', async () => {
    await mount();
    await t.press(row('tmdb'));
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await t.press(saveKey());
    expect(store.form!.tmdbApiKey).toBe('********');
    expect(store.dirty).toBe(false);
  });

  it('a number shows ‹ value › and Left / Right change it by the step, stopping at min and max', async () => {
    await mount();
    expect(row('seeders').querySelector('.field-row-value')!.textContent).toBe('‹3›');
    await focusRow('seeders');
    await t.pressKey(KEY.right);
    expect(store.form!.minSeeders).toBe(4);
    await t.pressKey(KEY.right);
    await t.pressKey(KEY.right);
    expect(store.form!.minSeeders).toBe(5);
    expect(t.focused()!.getAttribute('data-key')).toBe('f:seeders');
    for (let i = 0; i < 6; i++) await t.pressKey(KEY.left);
    expect(store.form!.minSeeders).toBe(1);
    expect(t.focused()!.getAttribute('data-key')).toBe('f:seeders');
  });

  it('a number with a step of 0.5 goes in halves', async () => {
    await mount();
    await focusRow('movie');
    await t.pressKey(KEY.right);
    expect(store.form!.maxMovieSizeGb).toBe(15.5);
    await t.pressKey(KEY.left);
    await t.pressKey(KEY.left);
    expect(store.form!.maxMovieSizeGb).toBe(14.5);
  });

  it('Left and Right only change a number while its row has the focus', async () => {
    await mount();
    await focusRow('url');
    await t.pressKey(KEY.right);
    expect(store.form!.minSeeders).toBe(3);
  });

  it('a select opens its options with the current one focused; picking changes the value', async () => {
    await mount();
    expect(row('res').querySelector('.field-row-value')!.textContent).toBe('1080p');
    await t.press(row('res'));
    expect(t.texts('.choice-btn')).toEqual(['2160p', '1080p', '720p']);
    expect(t.host.querySelector('.choice-btn.focused')!.textContent).toBe('1080p');
    await t.press(t.host.querySelectorAll('.choice-btn')[2] as HTMLElement);
    expect(store.form!.preferredResolution).toBe('720p');
    expect(row('res').querySelector('.field-row-value')!.textContent).toBe('720p');
  });

  it('a toggle flips on OK and shows On or Off', async () => {
    await mount();
    expect(row('4k').getAttribute('aria-checked')).toBe('false');
    expect(row('4k').querySelector('.chip')!.textContent).toBe('Off');
    await t.press(row('4k'));
    expect(store.form!.allow4k).toBe(true);
    expect(row('4k').getAttribute('aria-checked')).toBe('true');
    expect(row('4k').querySelector('.chip.on')!.textContent).toBe('On');
    await t.press(row('4k'));
    expect(store.form!.allow4k).toBe(false);
  });
});
