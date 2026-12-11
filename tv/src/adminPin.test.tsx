import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App, useNav, type Nav, type Screen } from './app';
import { ADMIN_PIN_MS, forgetAdminPin, withAdminPin } from './adminPin';
import { profilesScreen } from './screens/Profiles';
import { loadState, saveState, type Profile } from './profiles';
import { setPin } from './pin';
import { routeFetch, settle } from './testing';
import { Session } from './session';

const plain: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };

describe('withAdminPin', () => {
  let host: HTMLElement;
  let clock = 1000000;
  let ran = 0;
  let session: Session;
  beforeEach(() => {
    localStorage.clear();
    forgetAdminPin();
    clock = 1000000;
    ran = 0;
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });

  let theNav: Nav;
  const fetchFn = routeFetch({}).fetchFn;
  function Under() {
    const nav = useNav();
    theNav = nav;
    return (
      <button data-focusable data-key="go" onClick={() => withAdminPin(nav, session, () => ran++, () => clock)}>
        go
      </button>
    );
  }
  const mount = async (profile: Profile) => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    session = new Session(profile, routeFetch({}).fetchFn);
    const base: Screen = { name: 'under', render: () => <Under /> };
    await act(async () => {
      render(<App initial={base} />, host);
    });
  };
  const go = async () => {
    await act(async () => {
      (host.querySelector('[data-key="go"]') as HTMLElement).click();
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
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 10009 }));
    });
    await settle();
  };

  it('asks for the PIN, then runs the action and returns to the screen underneath', async () => {
    await mount(setPin(plain, '1234'));
    await go();
    expect(host.textContent).toContain('PIN for ann');
    expect(ran).toBe(0);
    await digits('1234');
    expect(ran).toBe(1);
    expect(host.querySelector('[data-key="go"]')).not.toBeNull();
    expect(host.querySelector('[data-key="go"]')!.className).toContain('focused');
  });

  it('a wrong PIN keeps asking and does not run', async () => {
    await mount(setPin(plain, '1234'));
    await go();
    await digits('9999');
    expect(ran).toBe(0);
    expect(host.textContent).toContain('That PIN is not right.');
  });

  it('runs at once within 10 minutes of the last admin action, and each run restarts the 10 minutes', async () => {
    await mount(setPin(plain, '1234'));
    await go();
    await digits('1234');
    clock += ADMIN_PIN_MS - 1000;
    await go();
    expect(ran).toBe(2);
    expect(host.textContent).not.toContain('PIN for');
    clock += ADMIN_PIN_MS - 1000; // 10 minutes less 1 s after the second run
    await go();
    expect(ran).toBe(3);
  });

  it('asks again after 10 minutes and 1 second', async () => {
    await mount(setPin(plain, '1234'));
    await go();
    await digits('1234');
    clock += ADMIN_PIN_MS + 1000;
    await go();
    expect(ran).toBe(1);
    expect(host.textContent).toContain('PIN for ann');
  });

  it('asks a profile with no PIN to set one, saves it, and then runs', async () => {
    await mount(plain);
    await go();
    expect(host.textContent).toContain('Set a PIN for this profile to use admin actions on the TV');
    await digits('4321');
    await digits('4321');
    expect(loadState().profiles[0].pin).not.toBeNull();
    expect(session.profile.pin).not.toBeNull();
    expect(ran).toBe(1);
    clock += 1000;
    await go();
    expect(ran).toBe(2);
  });

  it('Back on the PIN screen cancels: nothing runs and the next call asks again', async () => {
    await mount(setPin(plain, '1234'));
    await go();
    await back();
    expect(ran).toBe(0);
    expect(host.querySelector('[data-key="go"]')).not.toBeNull();
    await go();
    expect(host.textContent).toContain('PIN for ann');
  });

  it('keeps the lockout when the PIN screen is left and opened again', async () => {
    await mount(setPin(plain, '1234'));
    await go();
    for (let i = 0; i < 5; i++) await digits('9999');
    expect(host.textContent).toContain('Too many tries');
    await back();
    await go();
    await digits('1234'); // the right PIN, but the lock is still on
    expect(ran).toBe(0);
    expect(host.textContent).toContain('Too many tries');
  });

  it('forgetAdminPin makes the next call ask', async () => {
    await mount(setPin(plain, '1234'));
    await go();
    await digits('1234');
    forgetAdminPin();
    await go();
    expect(ran).toBe(1);
    expect(host.textContent).toContain('PIN for ann');
  });

  it('a different profile does not inherit the PIN time', async () => {
    await mount(setPin(plain, '1234'));
    await go();
    await digits('1234');
    session.profile = { ...session.profile, userId: 2 };
    await go();
    expect(ran).toBe(1);
    expect(host.textContent).toContain('PIN for');
  });

  it('opening Who is watching ends the PIN time', async () => {
    await mount(setPin(plain, '1234'));
    await go();
    await digits('1234');
    await act(async () => theNav.push(profilesScreen(fetchFn)));
    await settle();
    await back();
    await go();
    expect(ran).toBe(1);
    expect(host.textContent).toContain('PIN for ann');
  });

  it('picking a profile there ends it too', async () => {
    await mount(setPin(plain, '1234'));
    await act(async () => theNav.push(profilesScreen(fetchFn)));
    await settle();
    // Pass the gate while Who is watching is showing (the PIN screen sits on top of it).
    await act(async () => withAdminPin(theNav, session, () => ran++, () => clock));
    await settle();
    await digits('1234');
    expect(ran).toBe(1);
    await act(async () => {
      (host.querySelector('.profile-tile:not(.add)') as HTMLElement).click();
    });
    await settle();
    await back(); // out of that profile's PIN screen
    await act(async () => withAdminPin(theNav, session, () => ran++, () => clock));
    await settle();
    expect(ran).toBe(1);
    expect(host.textContent).toContain('PIN for ann');
  });
});
