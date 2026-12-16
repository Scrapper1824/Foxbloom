/** What the player hands the styled engine: the canvas to draw on (given to a worker), the .ass file's text, its font URLs. */
export interface StyledOptions {
  canvas: HTMLCanvasElement;
  subContent: string;
  fonts: string[];
}

/** One JASSUB instance, as the ES5 player sees it. */
export interface StyledEngine {
  ready: Promise<void>;
  /** Draws the subtitles at `mediaTime` (seconds) for a picture of `width` × `height`; `repaint` forces a redraw. */
  render(mediaTime: number, width: number, height: number, repaint: boolean): Promise<void>;
  destroy(): void;
}

/** What the styled bundle (`styled/engine.js`) puts on `window.__foxbloomStyled`. */
export interface StyledFactory {
  create(o: StyledOptions): StyledEngine;
}
