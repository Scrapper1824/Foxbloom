import type { ComponentChild } from 'preact';
import { useEffect, useState } from 'preact/hooks';

/**
 * One thing drawn over whatever screen is on top (the invite popup). Set when a person starts using the app and cleared when
 * Who's watching opens; App draws it after the screen, so the screen keeps the first place for focus.
 */
let current: (() => ComponentChild) | null = null;
const listeners: Array<() => void> = [];

export function setOverlay(render: (() => ComponentChild) | null): void {
  current = render;
  listeners.slice().forEach((l) => l());
}
export const hasOverlay = (): boolean => current !== null;

export function OverlayHost() {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.push(l);
    l(); // an overlay set by a screen's effect before this one ran
    return () => {
      const i = listeners.indexOf(l);
      if (i >= 0) listeners.splice(i, 1);
    };
  }, []);
  return <>{current ? current() : null}</>;
}
