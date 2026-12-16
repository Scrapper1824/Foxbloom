import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canUseStyled, loadStyled, markStyledBroken, resetStyledForTests, styledBroken } from './load';
import type { StyledFactory } from './types';

type TestWindow = Window & {
  WebAssembly?: unknown;
  OffscreenCanvas?: unknown;
  FoxbloomAndroid?: unknown;
  __foxbloomStyled?: StyledFactory;
};

/** The canvas prototype the loader reads through the window (jsdom's window shares it with the test's globals). */
const canvasProto = HTMLCanvasElement.prototype as unknown as { transferControlToOffscreen?: unknown };

const factory: StyledFactory = { create: () => { throw new Error('not used'); } };

/** A window that has everything the engine needs (jsdom lacks OffscreenCanvas and transferControlToOffscreen). */
function capableWindow(): TestWindow {
  const win = window as TestWindow;
  win.OffscreenCanvas = function OffscreenCanvas() {};
  canvasProto.transferControlToOffscreen = function () {};
  win.FoxbloomAndroid = {};
  return win;
}

function engineScripts(): HTMLScriptElement[] {
  return Array.prototype.slice.call(document.querySelectorAll('script[type="module"][src$="styled/engine.js"]'));
}

function announce(win: TestWindow) {
  win.__foxbloomStyled = factory;
  win.dispatchEvent(new Event('foxbloom-styled'));
}

beforeEach(() => {
  resetStyledForTests();
});

afterEach(() => {
  vi.useRealTimers();
  const win = window as TestWindow;
  delete win.OffscreenCanvas;
  delete canvasProto.transferControlToOffscreen;
  delete win.FoxbloomAndroid;
  delete win.__foxbloomStyled;
  engineScripts().forEach((s) => s.parentNode && s.parentNode.removeChild(s));
});

describe('loadStyled', () => {
  it('injects one module script for the engine and resolves with the factory it announces', async () => {
    const win = capableWindow();
    const p = loadStyled(win, document);
    expect(engineScripts()).toHaveLength(1);
    announce(win);
    await expect(p).resolves.toBe(factory);
  });

  it('returns the same promise on later calls and injects no second script', async () => {
    const win = capableWindow();
    const first = loadStyled(win, document);
    const second = loadStyled(win, document);
    expect(second).toBe(first);
    expect(engineScripts()).toHaveLength(1);
    announce(win);
    await first;
    expect(loadStyled(win, document)).toBe(first);
    expect(engineScripts()).toHaveLength(1);
  });

  it('rejects when the script fails to load, and does not retry', async () => {
    const win = capableWindow();
    const p = loadStyled(win, document);
    engineScripts()[0].dispatchEvent(new Event('error'));
    await expect(p).rejects.toThrow();
    expect(loadStyled(win, document)).toBe(p);
    expect(engineScripts()).toHaveLength(1);
  });

  it('rejects when the engine does not announce itself within 10 s', async () => {
    vi.useFakeTimers();
    const win = capableWindow();
    const p = loadStyled(win, document);
    const settled = vi.fn();
    p.then(settled, settled);
    await vi.advanceTimersByTimeAsync(9999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).rejects.toThrow();
  });

  it('ignores an announcement that comes after the timeout', async () => {
    vi.useFakeTimers();
    const win = capableWindow();
    const p = loadStyled(win, document, 'styled/engine.js', 100);
    p.catch(() => {});
    await vi.advanceTimersByTimeAsync(100);
    announce(win);
    await expect(p).rejects.toThrow();
  });

  it('rejects without injecting anything when OffscreenCanvas is missing', async () => {
    const win = capableWindow();
    delete win.OffscreenCanvas;
    await expect(loadStyled(win, document)).rejects.toThrow();
    expect(engineScripts()).toHaveLength(0);
  });

  it('rejects without injecting anything when the canvas cannot be handed to a worker', async () => {
    const win = capableWindow();
    delete canvasProto.transferControlToOffscreen;
    await expect(loadStyled(win, document)).rejects.toThrow();
    expect(engineScripts()).toHaveLength(0);
  });

  it('loads from the given address', () => {
    const win = capableWindow();
    loadStyled(win, document, 'other/styled/engine.js').catch(() => {});
    expect(engineScripts()[0].getAttribute('src')).toBe('other/styled/engine.js');
  });
});

describe('canUseStyled', () => {
  it('is true inside the Android app with the needed features', () => {
    expect(canUseStyled(capableWindow())).toBe(true);
  });

  it('is false without the Android bridge (Samsung, desktop)', () => {
    const win = capableWindow();
    delete win.FoxbloomAndroid;
    expect(canUseStyled(win)).toBe(false);
  });

  it('is false without WebAssembly', () => {
    const win = capableWindow();
    const wasm = win.WebAssembly;
    win.WebAssembly = undefined;
    try {
      expect(canUseStyled(win)).toBe(false);
    } finally {
      win.WebAssembly = wasm;
    }
  });

  it('is false for the rest of the run once marked broken', () => {
    const win = capableWindow();
    expect(styledBroken()).toBe(false);
    markStyledBroken();
    expect(styledBroken()).toBe(true);
    expect(canUseStyled(win)).toBe(false);
  });
});
