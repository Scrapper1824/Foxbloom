import type { ComponentChild } from 'preact';

/** 28px line icons in currentColor, for the menu bar. */
const svg = (children: ComponentChild) => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);

/** An inbox tray. */
export const RequestsIcon = () => svg(<><path d="M3 13h5l1.5 3h5L16 13h5" /><path d="M5.5 5h13L21 13v6H3v-6z" /></>);
/** An arrow going down into a tray. */
export const DownloadsIcon = () => svg(<><path d="M12 3v12" /><path d="M7 10.5l5 5 5-5" /><path d="M4 20h16" /></>);
/** A clock face. */
export const HistoryIcon = () => svg(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>);
