import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Segmented } from './Segmented';

describe('Segmented', () => {
  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });

  it('marks the current option and calls onPick with the chosen value', () => {
    const onPick = vi.fn();
    act(() => {
      render(<Segmented id="tabs" options={[['movie', 'Movies'], ['show', 'Shows']]} value="movie" onPick={onPick} />, host);
    });
    const btns = Array.prototype.slice.call(host.querySelectorAll('button.seg-btn')) as HTMLButtonElement[];
    expect(btns.map((b) => b.getAttribute('data-key'))).toEqual(['tabs:movie', 'tabs:show']);
    expect(btns[0].textContent).toBe('Movies');
    expect(btns[0].classList.contains('on')).toBe(true);
    expect(btns[1].classList.contains('on')).toBe(false);
    act(() => btns[1].click());
    expect(onPick).toHaveBeenCalledWith('show');
  });

  it('entering the row from outside puts the focus on the current option; moving inside it does not', async () => {
    const { focusElement } = await import('../focus');
    act(() => {
      render(
        <div>
          <button data-focusable data-key="above">above</button>
          <Segmented id="days" options={[['7', '7 days'], ['30', '30 days'], ['90', '90 days']]} value="30" onPick={() => {}} />
        </div>,
        host,
      );
    });
    const key = (k: string) => host.querySelector<HTMLElement>('[data-key="' + k + '"]')!;
    act(() => focusElement(key('above'), host));
    const down = () => window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode: 40 }));
    const right = () => window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode: 39 }));
    act(() => {
      down();
      focusElement(key('days:7'), host); // Down from above lands on the nearest option
    });
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('days:30');
    act(() => {
      right();
      focusElement(key('days:90'), host); // Right inside the row
    });
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('days:90');
    act(() => focusElement(key('above'), host));
    act(() => {
      right();
      focusElement(key('days:7'), host); // sideways into the row keeps the nearest option
    });
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('days:7');
  });

  it('focus put on an option later (a redraw or late restore after a Down) stays where it was put', async () => {
    const { focusElement } = await import('../focus');
    act(() => {
      render(
        <div>
          <button data-focusable data-key="above">above</button>
          <Segmented id="days" options={[['7', '7 days'], ['30', '30 days']]} value="30" onPick={() => {}} />
        </div>,
        host,
      );
    });
    const key = (k: string) => host.querySelector<HTMLElement>('[data-key="' + k + '"]')!;
    act(() => focusElement(key('above'), host));
    act(() => {
      window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode: 40 }));
    });
    await new Promise((r) => setTimeout(r, 5));
    act(() => focusElement(key('days:7'), host));
    expect(host.querySelector('.focused')!.getAttribute('data-key')).toBe('days:7');
  });
});
