import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { failWith, settle } from '../testing';
import { settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';

const links = { simkl: { configured: true, connected: false, account: null }, anilist: { configured: false, connected: false, account: null, authorizeUrl: null } };
const status = (totp: boolean, sessions = 2) => ({ user: { role: 'user', needsApproval: false, totpEnabled: totp, sessions } });

describe('Settings: My account', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(t.teardown);

  const open = async (over: Record<string, unknown> = {}) =>
    t.mount((s) => settingsScreen(s), { '/api/auth/status': status(false), '/api/watchlist/links': links, ...over });
  const saveKey = () => (Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0];
  const enter = async (text: string) => {
    await t.type(text);
    await t.press(saveKey());
  };
  const posts = (net: { requests: { method: string; path: string }[] }) => net.requests.filter((r) => r.method === 'POST').map((r) => r.path);

  it('shows the picture note, the watchlist links and the security actions, with no PIN anywhere', async () => {
    const { net } = await open();
    expect(t.host.querySelector('.settings-title')!.textContent).toBe('Account');
    expect(t.host.textContent).toContain('Change your picture on the website.');
    expect(t.host.textContent).toContain('Your watchlist accounts');
    expect(t.host.textContent).toContain('Signed in as ann. Active sessions: 2.');
    expect(t.texts('.account-actions .btn')).toEqual(['Change password', 'Turn on', 'Sign out other devices']);
    expect(net.calls.filter((c) => /^\/api\/(settings|system|users)/.test(c))).toEqual([]);
  });

  it('Change password: current, new, again, then POST /api/auth/password', async () => {
    const { net } = await open({ 'POST /api/auth/password': { ok: true } });
    await t.press(t.byKey('acct:password'));
    expect(t.host.querySelector('.edit-text h1')!.textContent).toBe('Current password');
    expect((t.host.querySelector('.field-input') as HTMLInputElement).type).toBe('password');
    await enter('oldpassword12');
    expect(t.host.querySelector('.edit-text h1')!.textContent).toBe('New password');
    await enter('newpassword123');
    expect(t.host.querySelector('.edit-text h1')!.textContent).toBe('New password again');
    await enter('newpassword123');
    expect(posts(net)).toEqual(['/api/auth/password']);
    expect(net.requests.filter((r) => r.path === '/api/auth/password')[0].body).toEqual({ currentPassword: 'oldpassword12', newPassword: 'newpassword123' });
    expect(t.host.textContent).toContain('Password changed. Other devices were signed out.');
    expect(t.host.textContent).not.toContain('PIN for');
  });

  it('passwords that do not match are not sent', async () => {
    const { net } = await open();
    await t.press(t.byKey('acct:password'));
    await enter('oldpassword12');
    await enter('newpassword123');
    await enter('newpassword124');
    expect(posts(net)).toEqual([]);
    expect(t.host.querySelector('.manage-error')!.textContent).toBe('The passwords don’t match.');
  });

  it('a wrong current password shows the server\'s message', async () => {
    await open({ 'POST /api/auth/password': failWith(400, { error: 'Current password is wrong.' }) });
    await t.press(t.byKey('acct:password'));
    await enter('x');
    await enter('newpassword123');
    await enter('newpassword123');
    expect(t.host.querySelector('.manage-error')!.textContent).toBe('Current password is wrong.');
  });

  it('Turn on: password, setup, then the QR and key, a 6-digit code, enable', async () => {
    let on = false;
    const { net } = await open({
      '/api/auth/status': () => Promise.resolve(status(on)),
      'POST /api/auth/totp/setup': { secret: 'ABCDEFGHIJKLMNOP', qr: 'data:image/png;base64,QQ==' },
      'POST /api/auth/totp/enable': () => ((on = true), Promise.resolve({ ok: true })),
    });
    await t.press(t.byKey('acct:totp'));
    await enter('mypassword123');
    expect(net.requests.filter((r) => r.path === '/api/auth/totp/setup')[0].body).toEqual({ password: 'mypassword123' });
    expect(t.host.querySelector('h1')!.textContent).toBe('Set up two-step sign-in');
    expect((t.host.querySelector('.totp-qr') as HTMLImageElement).src).toContain('data:image/png');
    expect(t.host.querySelector('.totp-key')!.textContent).toBe('ABCD EFGH IJKL MNOP');
    await t.press(t.byKey('totp:code'));
    expect(t.host.querySelector('.edit-text h1')!.textContent).toBe('Code');
    await enter('123456');
    expect(net.requests.filter((r) => r.path === '/api/auth/totp/enable')[0].body).toEqual({ code: '123456' });
    expect(t.host.querySelector('.totp-setup')).toBeNull();
    expect(t.host.textContent).toContain('Two-step sign-in is on.');
    expect(t.byKey('acct:totp').textContent).toBe('Turn off');
    expect(t.host.textContent).not.toContain('PIN for');
  });

  it('a wrong code stays on the setup screen with the server\'s message', async () => {
    await open({
      'POST /api/auth/totp/setup': { secret: 'ABCDEFGHIJKLMNOP', qr: 'data:image/png;base64,QQ==' },
      'POST /api/auth/totp/enable': failWith(400, { error: 'That code didn’t match.' }),
    });
    await t.press(t.byKey('acct:totp'));
    await enter('mypassword123');
    await t.press(t.byKey('totp:code'));
    await enter('000000');
    expect(t.host.querySelector('.totp-setup')).not.toBeNull();
    expect(t.host.querySelector('.totp-setup .manage-error')!.textContent).toBe('That code didn’t match.');
    await t.press(t.byKey('totp:cancel'));
    expect(t.host.querySelector('.totp-setup')).toBeNull();
  });

  it('a wrong password at setup shows the message on the page', async () => {
    await open({ 'POST /api/auth/totp/setup': failWith(400, { error: 'Password is wrong.' }) });
    await t.press(t.byKey('acct:totp'));
    await enter('nope');
    expect(t.host.querySelector('.manage-error')!.textContent).toBe('Password is wrong.');
  });

  it('Turn off: password and code, then POST /api/auth/totp/disable', async () => {
    let on = true;
    const { net } = await open({
      '/api/auth/status': () => Promise.resolve(status(on)),
      'POST /api/auth/totp/disable': () => ((on = false), Promise.resolve({ ok: true })),
    });
    expect(t.host.textContent).toContain('Two-step sign-in is on.');
    await t.press(t.byKey('acct:totp'));
    await enter('mypassword123');
    await enter('654321');
    expect(net.requests.filter((r) => r.path === '/api/auth/totp/disable')[0].body).toEqual({ password: 'mypassword123', code: '654321' });
    expect(t.byKey('acct:totp').textContent).toBe('Turn on');
  });

  it('Sign out other devices asks first, Keep them focused', async () => {
    const { net } = await open({ 'POST /api/auth/logout-others': { ok: true } });
    await t.press(t.byKey('acct:others'));
    expect(t.host.querySelector('h2')!.textContent).toBe('Sign out all other devices?');
    expect(t.host.querySelector('.choice-btn.focused')!.textContent).toBe('Keep them');
    await t.press(t.host.querySelector('.choice-btn.focused') as HTMLElement);
    expect(posts(net)).toEqual([]);
    await t.press(t.byKey('acct:others'));
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect(posts(net)).toEqual(['/api/auth/logout-others']);
    expect(t.host.textContent).toContain('Done.');
    expect(t.host.textContent).not.toContain('PIN for');
  });

  it('with only this device signed in there is nobody to sign out', async () => {
    const { net } = await open({ '/api/auth/status': status(false, 1) });
    expect(t.byKey('acct:others').getAttribute('aria-disabled')).toBe('true');
    await t.press(t.byKey('acct:others'));
    expect(t.host.querySelector('.choice-btn')).toBeNull();
    expect(posts(net)).toEqual([]);
  });

  it('an admin sees it as the My account section', async () => {
    await t.mount((s) => settingsScreen(s), {
      '/api/auth/status': { user: { role: 'admin', totpEnabled: false, sessions: 1 } },
      '/api/settings': (await import('./fixtures')).settingsFixture(),
      '/api/system/folders': { moviesRoots: [], showsRoots: [], animeRoots: [] },
      'POST /api/settings/test/ffmpeg': { ok: true, message: 'ok' },
      '/api/watchlist/links': links,
    });
    await t.press(t.byKey('sec:account'));
    expect(t.host.querySelector('.settings-head h2')!.textContent).toBe('My account');
    expect(t.byKey('acct:password')).not.toBeNull();
  });

  it('the two-step code takes only digits, at most six', async () => {
    await open({ 'POST /api/auth/totp/setup': { secret: 'ABCDEFGHIJKLMNOP', qr: 'data:image/png;base64,QQ==' } });
    await t.press(t.byKey('acct:totp'));
    await enter('mypassword123');
    await t.press(t.byKey('totp:code'));
    await t.type('12ab34567890');
    expect((t.host.querySelector('.field-input') as HTMLInputElement).value).toBe('123456');
  });

  it('turning two-step on says other devices were signed out, without repeating the status line', async () => {
    let on = false;
    await open({
      '/api/auth/status': () => Promise.resolve(status(on)),
      'POST /api/auth/totp/setup': { secret: 'ABCDEFGHIJKLMNOP', qr: 'data:image/png;base64,QQ==' },
      'POST /api/auth/totp/enable': () => ((on = true), Promise.resolve({ ok: true })),
    });
    await t.press(t.byKey('acct:totp'));
    await enter('mypassword123');
    await t.press(t.byKey('totp:code'));
    await enter('123456');
    const text = t.host.textContent!;
    expect(text.split('Two-step sign-in is on.').length - 1).toBe(1);
    expect(text).toContain('Other devices were signed out.');
  });

  it('a new sign-out clears the old note while it runs', async () => {
    let release: (v: unknown) => void = () => {};
    await open({ 'POST /api/auth/logout-others': () => new Promise((r) => (release = r)) });
    const run = async () => {
      await t.press(t.byKey('acct:others'));
      await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    };
    await run();
    release({ ok: true });
    await settle();
    expect(t.host.textContent).toContain('Done.');
    await run();
    expect(t.host.textContent).not.toContain('Done.');
    release({ ok: true });
    await settle();
    expect(t.host.textContent).toContain('Done.');
  });

  it('notes from earlier are gone when the section is left and opened again', async () => {
    const { session } = await t.mount((s) => settingsScreen(s), {
      '/api/auth/status': { user: { role: 'admin', totpEnabled: false, sessions: 2 } },
      '/api/watchlist/links': links,
      '/api/settings': settingsFixture(),
      '/api/system/folders': { moviesRoots: [], showsRoots: [], animeRoots: [] },
      'POST /api/settings/test/ffmpeg': { ok: true, message: 'ok' },
      'POST /api/auth/logout-others': { ok: true },
    });
    expect(session).toBeTruthy();
    await t.press(t.byKey('sec:account'));
    await t.press(t.byKey('acct:others'));
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect(t.host.textContent).toContain('Done.');
    await t.press(t.byKey('sec:overview'));
    await t.press(t.byKey('sec:account'));
    expect(t.host.textContent).not.toContain('Done.');
  });
});
