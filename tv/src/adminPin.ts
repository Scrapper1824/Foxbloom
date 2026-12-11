import { h } from 'preact';
import type { Nav } from './app';
import type { Session } from './session';
import { SetPin, VerifyPin } from './screens/PinPad';

/** How long a correct PIN keeps admin actions open (each admin action starts the time again). */
export const ADMIN_PIN_MS = 600000;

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
 */
export function withAdminPin(nav: Nav, session: Session, run: () => void, now: () => number = Date.now): void {
  if (passed && passed.userId === session.profile.userId && now() - passed.at <= ADMIN_PIN_MS) {
    passed = { userId: session.profile.userId, at: now() };
    run();
    return;
  }
  const done = () => {
    passed = { userId: session.profile.userId, at: now() };
    nav.pop();
    // After the screen underneath has been put back, so an action that opens another screen saves the right focus.
    setTimeout(run, 0);
  };
  if (session.profile.pin) {
    nav.push({ name: 'admin-pin', render: () => h(VerifyPin, { profile: session.profile, onOk: done }) });
  } else {
    nav.push({
      name: 'admin-set-pin',
      render: () =>
        h(SetPin, {
          profile: session.profile,
          title: 'Set a PIN for this profile to use admin actions on the TV',
          onSet: (p) => {
            session.profile = p;
            done();
          },
        }),
    });
  }
}
