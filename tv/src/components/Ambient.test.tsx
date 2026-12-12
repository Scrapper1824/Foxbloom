import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const read = vi.fn();
vi.mock('../ambient', async () => {
  const real = await vi.importActual<typeof import('../ambient')>('../ambient');
  return { ...real, readColour: (src: string) => read(src), glowBackground: (c: number[]) => 'url(glow-' + c.join('-') + '.png)' };
});
import { Ambient } from './Ambient';

describe('Ambient', () => {
  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    read.mockReset();
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });

  it('is never the artwork itself: black until the colour is known, then soft pools of it', async () => {
    read.mockResolvedValue([120, 60, 140]);
    await act(async () => {
      render(<Ambient src="https://img/x.jpg" />, host);
    });
    await act(async () => {
      await Promise.resolve(); // the colour is read
    });
    expect(host.querySelector('img')).toBeNull();
    const el = host.querySelector<HTMLElement>('.ambient')!;
    expect(read).toHaveBeenCalledWith('https://img/x.jpg');
    expect(el.style.backgroundImage).toContain('glow-120-60-140'); // glowBackground's pools (tested in ambient.test.ts)
  });

  it('stays plain black when the colour cannot be read', async () => {
    read.mockResolvedValue(null);
    await act(async () => {
      render(<Ambient src="https://img/y.jpg" />, host);
    });
    expect(host.querySelector<HTMLElement>('.ambient')!.style.backgroundImage).toBe('');
  });
});
