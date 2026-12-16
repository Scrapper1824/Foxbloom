// The styled-subtitle engine: a separate modern bundle (dist/styled/engine.js) that only the Android app's WebView
// loads, through the injected module script in src/player/styled/load.ts. The only file that imports JASSUB, so the
// ES5 main bundle never contains it.
import JASSUB from 'jassub';
import type { StyledEngine, StyledFactory, StyledOptions } from '../src/player/styled/types';

const factory: StyledFactory = {
  create(o: StyledOptions): StyledEngine {
    const jassub = new JASSUB({ canvas: o.canvas, subContent: o.subContent, fonts: o.fonts, maxRenderHeight: 720 });
    let ready = false;
    jassub.ready.then(
      () => {
        ready = true;
      },
      () => {},
    );
    return {
      ready: jassub.ready,
      render(mediaTime, width, height, repaint) {
        return jassub.manualRender({ mediaTime, width, height, expectedDisplayTime: performance.now() }, repaint);
      },
      destroy() {
        // JASSUB's destroy waits for `ready` before it ends the worker: a worker that never got ready (the player's
        // start timeout) would be left running, so it is ended here first.
        if (!ready) jassub._worker.terminate();
        jassub.destroy().catch(() => {});
      },
    };
  },
};

(window as Window & { __foxbloomStyled?: StyledFactory }).__foxbloomStyled = factory;
window.dispatchEvent(new Event('foxbloom-styled'));
