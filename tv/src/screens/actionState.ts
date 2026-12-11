import { useEffect, useRef, useState } from 'preact/hooks';
import type { Nav, Screen } from '../app';
import { SignedOutError } from '../api';
import { markSignedOut } from '../profiles';
import type { Session } from '../session';
import { profilesScreen } from './Profiles';

/**
 * What a list screen's actions are doing, kept outside the component: while the PIN screen or a choice dialog is on top the
 * list screen is not mounted, and the action runs after it is back as a new instance. The state belongs to the Screen object
 * (made once per opening), so the new instance shows the busy row and the message of a failed action.
 */
export class ActionState {
  busy: Record<string, boolean> = {};
  errors: Record<string, string> = {};
  /** Set by the mounted instance of the screen (cleared when it goes). */
  update: (() => void) | null = null;
  reload: (() => void | Promise<void>) | null = null;
  /** The control that last had the focus on the screen (the Title page), so a new instance can give it back. */
  focusKey: string | null = null;
  /** The screen this state belongs to (set by its maker), so a late reply can tell whether it is still on top. */
  screen: Screen | null = null;
  /** The season picked on the Title page, kept here so it survives the page being covered and coming back. */
  season: number | null = null;
  /** Home: where the tile just removed was, so the focus can go to its neighbour once the row has loaded again. */
  /** A list page: the row index and button suffix that last had the focus, so a remounted page can repair the focus. */
  listAt: { row: number; action: string } = { row: 0, action: '' };
  /** Title: the title was removed while another screen covered its page, so the page goes as soon as it is back on top. */
  removed = false;
  refocus: { index: number; mediaId: number } | null = null;

  /**
   * Runs `work` for the row `key`: marks it busy, then reloads the screen's data (unless `reload` is false: the work already
   * took the screen elsewhere), or keeps the server's message for that row.
   */
  run(nav: Nav, session: Session, key: string, work: () => Promise<unknown>, reload: boolean = true): void {
    if (this.busy[key]) return;
    this.busy[key] = true;
    delete this.errors[key];
    if (this.update) this.update();
    work().then(
      () => {
        // The button stays busy until the screen has its new data, so a second press cannot send the same thing again.
        const finish = () => {
          delete this.busy[key];
          if (this.update) this.update();
        };
        if (reload && this.reload) Promise.resolve(this.reload()).then(finish, finish);
        else finish();
      },
      (e) => {
        delete this.busy[key];
        if (e instanceof SignedOutError) {
          markSignedOut(session.profile.userId);
          nav.reset([profilesScreen(session.fetchFn)]);
          return;
        }
        this.errors[key] = e && e.message ? e.message : 'Something went wrong, try again';
        if (this.update) this.update();
      },
    );
  }
}

/**
 * Re-renders the screen when its ActionState changes, and gives the state the screen's latest reload. Both are handed over
 * while rendering, not in an effect (effects run after the next paint, and the action starts right after the PIN screen goes,
 * so the busy look would be missed); the cleanup only lets go of what this instance set.
 */
export function useActionState(state: ActionState, reload: () => void | Promise<void>): void {
  const [, setTick] = useState(0);
  const mine = useRef<(() => void) | null>(null);
  if (!mine.current) mine.current = () => setTick((t) => t + 1);
  state.update = mine.current;
  state.reload = reload;
  useEffect(
    () => () => {
      if (state.update === mine.current) {
        state.update = null;
        state.reload = null;
      }
    },
    [state],
  );
}
