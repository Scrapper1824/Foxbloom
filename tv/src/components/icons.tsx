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
/** Three sliders. */
export const SettingsIcon = () => svg(<><path d="M4 6h9" /><path d="M17 6h3" /><circle cx="15" cy="6" r="2" /><path d="M4 12h3" /><path d="M11 12h9" /><circle cx="9" cy="12" r="2" /><path d="M4 18h11" /><path d="M19 18h1" /><circle cx="17" cy="18" r="2" /></>);
/** A bell. */
export const BellIcon = () => svg(<><path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4z" /><path d="M10 21h4" /></>);
/** Three bars. */
export const StatsIcon = () => svg(<><path d="M5 20V11" /><path d="M12 20V4" /><path d="M19 20v-6" /></>);
/** A magnifying glass. */
export const SearchIcon = () => svg(<><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></>);
