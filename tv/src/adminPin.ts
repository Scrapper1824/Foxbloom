import { h } from 'preact';
import type { Nav } from './app';
import type { Session } from './session';
import { loadState } from './profiles';
import { SetPin, VerifyPin } from './screens/PinPad';

/** How long a correct PIN keeps admin actions open (each admin action starts the time again). */
export const ADMIN_PIN_MS = 600000;

/** The profile as saved (the PIN screen keeps its wrong-try count and lock there); the session follows it. */
function storedProfile(session: Session) {
  const saved = loadState().profiles.filter((p) => p.userId === session.profile.userId)[0];
  if (saved) session.profile = saved;
  return session.profile;
}

// Who passed the PIN and when. One person at a time: Who's watching ends it.
let passed: { userId: number; at: number } | null = null;

/** Ends the admin PIN time (a profile was picked, or Who's watching opened). */
export function forgetAdminPin(): void {
  passed = null;
}

/**
 * Runs an admin-only action. Within 10 minutes of the profile's last admin action it runs at once; otherwise it asks for the
 * profile's PIN first (or, for a profile with none, asks to set one), then goes back to the screen underneath and runs it.
 * Back on the PIN screen cancels.
 *
 * Timing contract: within the window `run` is called synchronously, before this returns. After a PIN it is called one macrotask
 * later, after the PIN screen has been popped (so `run` may push a screen with the right focus saved). Callers must not touch
 * state of the popped screen from `run`, and tests need `settle()` after the PIN is entered.
 */
export function withAdminPin(nav: Nav, session: Session, run: () => void, now: () => number = Date.now): void {
  if (passed && passed.userId === session.profile.userId && now() - passed.at <= ADMIN_PIN_MS) {
    passed = { userId: session.profile.userId, at: now() };
    run();
    return;
  }
  const done = () => {
    storedProfile(session);
    passed = { userId: session.profile.userId, at: now() };
    nav.pop();
    // After the screen underneath has been put back, so an action that opens another screen saves the right focus.
    setTimeout(run, 0);
  };
  const profile = storedProfile(session);
  if (profile.pin) {
    nav.push({ name: 'admin-pin', render: () => h(VerifyPin, { profile, onOk: done }) });
  } else {
    nav.push({
      name: 'admin-set-pin',
      render: () =>
        h(SetPin, {
          profile,
          title: 'Set a PIN for this profile to use admin actions on the TV',
          onSet: (p) => {
            session.profile = p;
            done();
          },
        }),
    });
  }
}
