import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, useNav } from './app';
import type { Nav } from './app';

let nav: Nav;
function Root() {
  nav = useNav();
  return <button data-focusable>root</button>;
}
const rootScreen = { name: 'root', render: () => <Root /> };
const pushed = { name: 'pushed', render: () => <div id="pushed">pushed</div> };

function press(keyCode: number) {
  act(() => {
    window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
  });
}

describe('App', () => {
  const exit = vi.fn();
  let host: HTMLElement;
  beforeEach(() => {
    exit.mockClear();
    (globalThis as any).tizen = { application: { getCurrentApplication: () => ({ exit }) } };
    host = document.createElement('div');
    document.body.appendChild(host);
    act(() => {
      render(<App initial={rootScreen} />, host);
    });
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
    delete (globalThis as any).tizen;
  });

  it('asks to exit on Back at the root, and OK exits', () => {
    press(10009);
    expect(host.textContent).toContain('Exit Foxbloom?');
    expect(exit).not.toHaveBeenCalled();
    press(13);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('Back on the exit prompt dismisses it', () => {
    press(10009);
    press(10009);
    expect(host.textContent).not.toContain('Exit Foxbloom?');
    expect(host.textContent).toContain('root');
  });

  it('Back pops a pushed screen instead of asking to exit', () => {
    act(() => nav.push(pushed));
    expect(host.querySelector('#pushed')).not.toBeNull();
    press(10009);
    expect(host.querySelector('#pushed')).toBeNull();
    expect(host.textContent).not.toContain('Exit Foxbloom?');
  });

  it('replace swaps the top screen', () => {
    act(() => nav.replace(pushed));
    expect(host.querySelector('#pushed')).not.toBeNull();
    expect(host.textContent).not.toContain('root');
  });

  it('leaves keys alone while a text field is focused', () => {
    const input = document.createElement('input');
    host.appendChild(input);
    input.focus();
    const ev = Object.assign(new Event('keydown', { cancelable: true, bubbles: true }), { keyCode: 8 });
    act(() => {
      input.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(false);
    expect(host.textContent).not.toContain('Exit Foxbloom?');
    const esc = Object.assign(new Event('keydown', { cancelable: true, bubbles: true }), { keyCode: 10009 });
    act(() => {
      input.dispatchEvent(esc);
    });
    expect(document.activeElement).not.toBe(input);
    expect(host.textContent).not.toContain('Exit Foxbloom?');
  });
});

describe('App focus restore for screens that are ready at once', () => {
  it('Back gives the focus back to the control that had it, even when the screen takes it itself', async () => {
    const { useRef } = await import('preact/hooks');
    const { useFocusWhenReady } = await import('./screens/useFocus');
    let nav2: Nav;
    function Ready() {
      nav2 = useNav();
      const ref = useRef<HTMLDivElement>(null);
      useFocusWhenReady(ref, true);
      return (
        <div ref={ref}>
          <button data-focusable data-key="a">a</button>
          <button data-focusable data-key="b">b</button>
        </div>
      );
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    act(() => {
      render(<App initial={{ name: 'ready', render: () => <Ready /> }} />, host);
    });
    const { focusElement } = await import('./focus');
    act(() => focusElement(host.querySelector<HTMLElement>('[data-key="b"]')!, host));
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('b');
    act(() => nav2.push(pushed));
    press(10009);
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('b');
    act(() => {
      render(null, host);
    });
    host.remove();
  });
});

describe('App focus after a screen restored its focus late', () => {
  it('a restore marked after the screen was up does not stop App focusing the next screen or the exit prompt', async () => {
    const { markRestored } = await import('./restore');
    let nav3: Nav;
    function Plain() {
      nav3 = useNav();
      return <button data-focusable data-key="tile">tile</button>;
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    act(() => {
      render(<App initial={{ name: 'plain', render: () => <Plain /> }} />, host);
    });
    // A screen whose data came late put its focus back itself, after App's own focusing had run.
    act(() => markRestored());
    act(() => nav3.push({ name: 'next', render: () => <button data-focusable data-key="next">next</button> }));
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('next');
    act(() => markRestored());
    press(10009); // back to plain
    act(() => markRestored());
    press(10009); // Exit Foxbloom?
    expect(host.textContent).toContain('Exit Foxbloom?');
    const f = host.querySelector('.focused');
    expect(f && f.textContent).toBeTruthy();
    expect(f!.getAttribute('data-key')).not.toBe('tile');
    act(() => {
      render(null, host);
    });
    host.remove();
  });
});

describe('App focus restore and the invite popup', () => {
  it('Back does not put the focus on a popup button even when that was the saved key', async () => {
    const { focusElement } = await import('./focus');
    let nav4: Nav;
    function WithPopup() {
      nav4 = useNav();
      return (
        <div>
          <button data-focusable data-key="page">page</button>
          <div class="invite-popup">
            <button data-focusable data-key="popup:join">Join</button>
          </div>
        </div>
      );
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    act(() => {
      render(<App initial={{ name: 'wp', render: () => <WithPopup /> }} />, host);
    });
    act(() => focusElement(host.querySelector<HTMLElement>('[data-key="popup:join"]')!, host));
    act(() => nav4.push(pushed));
    press(10009);
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('page');
    act(() => {
      render(null, host);
    });
    host.remove();
  });
});
