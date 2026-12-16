import type { Plugin } from 'vite';

/**
 * JASSUB (styled subtitles) draws on a "desynchronized" low-latency canvas. Android browsers show that canvas as a
 * layer of its own, on top of the video and without its see-through parts, so the whole picture goes black while a
 * subtitle is on screen. Asking for a normal canvas has it drawn with the rest of the page.
 */
export function jassubNormalCanvas(): Plugin {
  return {
    name: 'jassub-normal-canvas',
    transform(code, id) {
      if (!/[\\/]jassub[\\/]dist[\\/]worker[\\/]/.test(id) || !code.includes('desynchronized: true')) return null;
      return { code: code.split('desynchronized: true').join('desynchronized: false'), map: null };
    },
  };
}
