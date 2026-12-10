import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PosterGrid } from './PosterGrid';
import { PosterRow, type TileData } from './PosterRow';

const tile = (i: number, more?: boolean): TileData => ({ key: 't' + i, title: 'T' + i, image: null, onSelect: () => {}, more });

describe('PosterGrid and PosterRow', () => {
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

  const focusAt = (index: number) => {
    // Tiles beyond the drawn window don't exist yet, so announce the focus from a stand-in for that tile.
    const el = document.createElement('span');
    el.setAttribute('data-row', 'g');
    el.setAttribute('data-index', String(index));
    host.querySelector('.poster-grid')!.appendChild(el);
    act(() => {
      el.dispatchEvent(new Event('foxfocus', { bubbles: true }));
    });
  };

  it('asks for more when the focus reaches the last two rows', () => {
    const onNearEnd = vi.fn();
    const tiles: TileData[] = [];
    for (let i = 0; i < 30; i++) tiles.push(tile(i));
    act(() => {
      render(<PosterGrid gridId="g" tiles={tiles} cols={7} onNearEnd={onNearEnd} />, host);
    });
    focusAt(3);
    expect(onNearEnd).not.toHaveBeenCalled();
    focusAt(22);
    expect(onNearEnd).toHaveBeenCalledTimes(1);
  });

  it('draws a See all tile', () => {
    act(() => {
      render(<PosterRow rowId="r" title="Row" tiles={[tile(1), tile(2, true)]} />, host);
    });
    const more = host.querySelector('.tile.more')!;
    expect(more).toBeTruthy();
    expect(more.textContent).toBe('See all');
    expect(more.querySelector('img')).toBeNull();
  });
});
