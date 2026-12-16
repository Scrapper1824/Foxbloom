import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { needsFetch, useServerImage } from './serverImage';

describe('needsFetch', () => {
  it('fetches only plain-http pictures on an https page', () => {
    expect(needsFetch('http://192.168.1.5:7979/api/avatars/k', 'https:')).toBe(true);
    expect(needsFetch('https://fox.example/api/avatars/k', 'https:')).toBe(false);
    expect(needsFetch('http://192.168.1.5:7979/api/avatars/k', 'http:')).toBe(false);
    expect(needsFetch('http://192.168.1.5:7979/api/avatars/k', 'file:')).toBe(false);
  });
});

function Probe({ src, out, page }: { src: string | null; out: { src: string | null; failed: boolean }[]; page?: string }) {
  out.push(useServerImage(src, page));
  return null;
}

describe('useServerImage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses the address as it is when no fetch is needed', () => {
    const out: { src: string | null; failed: boolean }[] = [];
    const box = document.createElement('div');
    render(<Probe src="https://fox.example/api/avatars/k" out={out} />, box);
    expect(out[out.length - 1]).toEqual({ src: 'https://fox.example/api/avatars/k', failed: false });
  });

  it('on an https page, shows a fetched copy of a plain-http picture, or reports a failure', async () => {
    const fetchMock = vi.fn((url: string) => Promise.resolve(url.indexOf('bad') >= 0 ? { ok: false, status: 404 } : { ok: true, blob: () => Promise.resolve(new Blob(['x'])) }));
    vi.stubGlobal('fetch', fetchMock);
    const created: string[] = [];
    URL.createObjectURL = () => {
      created.push('blob:1');
      return 'blob:1';
    };
    URL.revokeObjectURL = () => {};
    const out: { src: string | null; failed: boolean }[] = [];
    const box = document.createElement('div');
    await act(async () => {
      render(<Probe src="http://192.168.1.5:7979/api/avatars/k" out={out} page="https:" />, box);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(out[0]).toEqual({ src: null, failed: false });
    expect(out[out.length - 1]).toEqual({ src: 'blob:1', failed: false });
    expect(fetchMock).toHaveBeenCalledWith('http://192.168.1.5:7979/api/avatars/k');
    await act(async () => {
      render(<Probe src="http://192.168.1.5:7979/api/avatars/bad" out={out} page="https:" />, box);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(out[out.length - 1]).toEqual({ src: null, failed: true });
  });
});
