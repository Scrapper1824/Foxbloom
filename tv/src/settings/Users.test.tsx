import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { failWith } from '../testing';
import { settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';

const users = [
  { id: 1, username: 'ann', role: 'admin', needsApproval: false, allowAdult: false },
  { id: 2, username: 'bob', role: 'user', needsApproval: true, allowAdult: false },
  { id: 3, username: 'cy', role: 'user', needsApproval: false, allowAdult: true, mustChangePassword: true },
  { id: 4, username: 'dee', role: 'admin', needsApproval: false, allowAdult: false, mustChangePassword: false },
];

describe('Settings: Users', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(t.teardown);

  const open = async (over: Record<string, unknown> = {}) => {
    const m = await t.mount((s) => settingsScreen(s), {
      '/api/auth/status': { user: { role: 'admin' } },
      '/api/settings': settingsFixture(),
      '/api/system/folders': { moviesRoots: [], showsRoots: [], animeRoots: [] },
      'POST /api/settings/test/ffmpeg': { ok: true, message: 'ok' },
      '/api/users': users,
      ...over,
    });
    await t.press(t.byKey('sec:users'));
    return m;
  };
  const row = (id: number) => t.host.querySelector('[data-row="' + id + '"]') as HTMLElement;
  const writes = (net: { requests: { method: string; path: string }[] }) => t.writes(net).filter((w) => w.indexOf('/api/settings/test/') < 0);
  const saveKey = () => (Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0];
  const buttons = (id: number) => (Array.prototype.slice.call(row(id).querySelectorAll('.btn')) as HTMLElement[]).map((b) => b.textContent);

  it('lists people with role, approval and You', async () => {
    await open();
    expect(row(1).querySelector('.list-row-title')!.textContent).toBe('ann');
    expect(row(1).querySelector('.badge')!.textContent).toBe('Admin');
    expect(row(1).querySelector('.list-row-note')!.textContent).toBe('You');
    expect(row(2).querySelector('.badge')!.textContent).toBe('User');
    expect(row(2).querySelector('.list-row-sub')!.textContent).toBe('Requests need approval');
    expect(row(3).querySelector('.list-row-sub')!.textContent).toBe('18+ content · Temp password');
    expect(row(2).querySelector('.list-row-note')).toBeNull();
  });

  it('you cannot demote or remove yourself; others get Role, Approval (users only) and Remove', async () => {
    await open();
    expect(buttons(1)).toEqual(['18+: off']);
    expect(buttons(2)).toEqual(['Make admin', 'Approval: on', '18+: off', 'Reset password', 'Remove']);
    expect(buttons(4)).toEqual(['Make user', '18+: off', 'Reset password', 'Remove']);
  });

  it('Make admin asks for the PIN, then PATCHes the role and reloads', async () => {
    const { net } = await open({ 'PATCH /api/users/3': {} });
    await t.press(t.byKey('user:3:role'));
    expect(t.host.textContent).toContain('PIN for ann');
    expect(writes(net)).toEqual([]);
    await t.digits('1234');
    expect(writes(net)).toEqual(['PATCH /api/users/3']);
    expect(net.requests.filter((r) => r.method === 'PATCH')[0].body).toEqual({ role: 'admin' });
    expect(net.calls.filter((c) => c === '/api/users').length).toBeGreaterThan(1);
  });

  it('the approval toggle PATCHes needsApproval the other way', async () => {
    const { net } = await open({ 'PATCH /api/users/2': {} });
    await t.press(t.byKey('user:2:approval'));
    await t.digits('1234');
    expect(net.requests.filter((r) => r.method === 'PATCH')[0].body).toEqual({ needsApproval: false });
  });

  it('Remove asks first, Keep focused; Keep does nothing', async () => {
    const { net } = await open();
    await t.press(t.byKey('user:2:remove'));
    expect(t.host.querySelector('h2')!.textContent).toBe('Remove bob?');
    expect(t.texts('.choice-btn')).toEqual(['Remove', 'Keep']);
    expect(t.host.querySelector('.choice-btn.focused')!.textContent).toBe('Keep');
    await t.press(t.host.querySelector('.choice-btn.focused') as HTMLElement);
    expect(t.host.textContent).not.toContain('PIN for');
    expect(writes(net)).toEqual([]);
  });

  it('Remove then PIN then DELETE', async () => {
    const { net } = await open({ 'DELETE /api/users/2': {} });
    await t.press(t.byKey('user:2:remove'));
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect(t.host.textContent).toContain('PIN for ann');
    await t.digits('1234');
    expect(writes(net)).toEqual(['DELETE /api/users/2']);
  });

  it('a server refusal is shown on the row', async () => {
    await open({ 'PATCH /api/users/4': failWith(400, { error: 'There must be at least one admin' }) });
    await t.press(t.byKey('user:4:role'));
    await t.digits('1234');
    expect(row(4).querySelector('.list-row-error')!.textContent).toBe('There must be at least one admin');
  });

  it('Add user: username, password, role, approval, then the PIN, then POST /api/users', async () => {
    const { net } = await open({ 'POST /api/users': { id: 9 } });
    await t.press(t.byKey('user:add'));
    expect(t.host.querySelector('.edit-text h1')!.textContent).toBe('New username');
    await t.type('eve');
    await t.press(saveKey());
    expect(t.host.querySelector('h2')!.textContent).toBe('Password for eve');
    expect(t.host.textContent).toContain('Temp1234');
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect(t.host.querySelector('.edit-text h1')!.textContent).toBe('Password for eve');
    expect((t.host.querySelector('.field-input') as HTMLInputElement).type).toBe('password');
    await t.type('abcdefghijkl1');
    await t.press(saveKey());
    expect(t.host.querySelector('h2')!.textContent).toBe('Role of eve');
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect(t.host.querySelector('h2')!.textContent).toBe('Do their requests need approval?');
    await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    expect(t.host.querySelector('h2')!.textContent).toBe('Allow 18+ content?');
    await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    expect(t.host.textContent).toContain('PIN for ann');
    expect(writes(net)).toEqual([]);
    await t.digits('1234');
    expect(writes(net)).toEqual(['POST /api/users']);
    expect(net.requests.filter((r) => r.method === 'POST' && r.path === '/api/users')[0].body).toEqual({ username: 'eve', password: 'abcdefghijkl1', role: 'user', needsApproval: true, allowAdult: true });
  });

  it('adding an admin skips the approval question', async () => {
    const { net } = await open({ 'POST /api/users': {} });
    await t.press(t.byKey('user:add'));
    await t.type('fay');
    await t.press(saveKey());
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await t.type('abcdefghijkl1');
    await t.press(saveKey());
    await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await t.digits('1234');
    expect(net.requests.filter((r) => r.path === '/api/users' && r.method === 'POST')[0].body).toEqual({ username: 'fay', password: 'abcdefghijkl1', role: 'admin', needsApproval: false, allowAdult: false });
  });

  it('a refused add shows the server\'s message', async () => {
    await open({ 'POST /api/users': failWith(400, { error: 'Password must be at least 12 characters' }) });
    await t.press(t.byKey('user:add'));
    await t.type('gus');
    await t.press(saveKey());
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await t.type('short');
    await t.press(saveKey());
    await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await t.digits('1234');
    expect(t.host.querySelector('.users .manage-error')!.textContent).toBe('Password must be at least 12 characters');
  });

  it('the 18+ switch PATCHes allowAdult, for anyone including you (PIN first)', async () => {
    const { net } = await open({ 'PATCH /api/users/1': {}, 'PATCH /api/users/3': {} });
    await t.press(t.byKey('user:1:adult'));
    expect(t.host.textContent).toContain('PIN for ann');
    await t.digits('1234');
    await t.press(t.byKey('user:3:adult'));
    expect(net.requests.filter((r) => r.method === 'PATCH').map((r) => r.path + ' ' + JSON.stringify(r.body))).toEqual(['/api/users/1 {"allowAdult":true}', '/api/users/3 {"allowAdult":false}']);
  });

  it('Reset password: choose a password (12+), signs them out; behind the PIN', async () => {
    const { net } = await open({ 'PATCH /api/users/2': {} });
    await t.press(t.byKey('user:2:reset'));
    expect(t.host.querySelector('h2')!.textContent).toBe('Reset password for bob');
    expect(t.host.textContent).toContain('signed out everywhere');
    expect(t.texts('.choice-btn')).toEqual(['Choose a password', 'Use Temp1234 instead', 'Cancel']);
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    expect((t.host.querySelector('.field-input') as HTMLInputElement).type).toBe('password');
    await t.type('abcdefghijkl2');
    await t.press(saveKey());
    expect(t.host.textContent).toContain('PIN for ann');
    await t.digits('1234');
    expect(net.requests.filter((r) => r.method === 'PATCH')[0].body).toEqual({ password: 'abcdefghijkl2' });
  });

  it('Reset password: Use Temp1234 instead sends tempPassword', async () => {
    const { net } = await open({ 'PATCH /api/users/2': {} });
    await t.press(t.byKey('user:2:reset'));
    await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    await t.digits('1234');
    expect(net.requests.filter((r) => r.method === 'PATCH')[0].body).toEqual({ tempPassword: true });
  });

  it('Reset password: Cancel does nothing, and you cannot reset your own here', async () => {
    const { net } = await open();
    await t.press(t.byKey('user:2:reset'));
    await t.press(t.host.querySelectorAll('.choice-btn')[2] as HTMLElement);
    expect(writes(net)).toEqual([]);
    expect(t.host.querySelector('[data-key="user:1:reset"]')).toBeNull();
  });

  it('Add user with a temporary password sends tempPassword and no password', async () => {
    const { net } = await open({ 'POST /api/users': {} });
    await t.press(t.byKey('user:add'));
    await t.type('hal');
    await t.press(saveKey());
    await t.press(t.host.querySelectorAll('.choice-btn')[1] as HTMLElement);
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await t.press(t.host.querySelectorAll('.choice-btn')[0] as HTMLElement);
    await t.digits('1234');
    expect(net.requests.filter((r) => r.path === '/api/users' && r.method === 'POST')[0].body).toEqual({ username: 'hal', tempPassword: true, role: 'user', needsApproval: false, allowAdult: false });
  });
});
