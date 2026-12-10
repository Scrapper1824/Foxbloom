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
});
