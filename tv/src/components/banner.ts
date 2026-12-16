/** A title longer than this would wrap at the banner's full size: it gets the smaller size (two lines at most). */
export const LONG_TITLE = 24;

/** The class of a banner's text block: `long` for a long title, which also keeps its description to two lines. */
export const bannerTextClass = (title: string) => 'banner-text' + (title.length > LONG_TITLE ? ' long' : '');
