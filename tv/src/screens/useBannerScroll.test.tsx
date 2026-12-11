import { act } from 'preact/test-utils';
import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useBannerScroll } from './useScrolled';

function Page({ dep }: { dep: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  useBannerScroll(ref, dep);
  return (
    <div class="scroller" ref={ref}>
      <div class="banner-media" />
    </div>
  );
}

describe('useBannerScroll', () => {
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
  const scrollTo = async (y: number) => {
    const s = host.querySelector('.scroller') as HTMLElement;
    s.scrollTop = y;
    await act(async () => {
      s.dispatchEvent(new Event('scroll'));
    });
  };
  const media = () => host.querySelector('.banner-media') as HTMLElement;

  it('moves the art up by the scroller\'s scrollTop, so it scrolls away with the content', async () => {
    await act(async () => {
      render(<Page dep={1} />, host);
    });
    expect(media().style.transform).toBe('');
    await scrollTo(300);
    expect(media().style.transform).toBe('translateY(-300px)');
    expect((media().style as any).webkitTransform).toBe('translateY(-300px)');
    await scrollTo(0);
    expect(media().style.transform).toBe('translateY(0px)');
  });

  it('stops listening when the page goes away', async () => {
    await act(async () => {
      render(<Page dep={1} />, host);
    });
    const s = host.querySelector('.scroller') as HTMLElement;
    const m = media();
    await act(async () => {
      render(null, host);
    });
    s.scrollTop = 50;
    s.dispatchEvent(new Event('scroll'));
    expect(m.style.transform).toBe('');
  });
});
