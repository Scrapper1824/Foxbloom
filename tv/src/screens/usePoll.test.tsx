import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app';
import { saveState, type Profile } from '../profiles';
import { routeFetch } from '../testing';
import { Session } from '../session';
import { usePoll } from './usePoll';

const profile: Profile = { userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 };

let every = 1000;

describe('usePoll', () => {
  let host: HTMLElement;
  let latest: ReturnType<typeof usePoll<{ n: number }>>;
  let seenIntervals: Array<{ n: number } | null>;
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    seenIntervals = [];
    every = 1000;
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
    vi.useRealTimers();
  });

  function Probe({ session, path }: { session: Session; path: string | null }) {
    latest = usePoll<{ n: number }>(session, path, (d) => {
      seenIntervals.push(d);
      return every;
    });
    return <p>{latest.data ? 'n=' + latest.data.n : latest.error ? latest.error : 'loading'}</p>;
  }
  const mount = async (routes: Record<string, unknown>, path: string | null = '/api/x') => {
    saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
    const net = routeFetch(routes);
    const session = new Session(profile, net.fetchFn);
    await act(async () => {
      render(<App initial={{ name: 'probe', render: () => <Probe session={session} path={path} /> }} />, host);
    });
    await tick(0);
    return net;
  };
  const tick = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  const xCalls = (net: { calls: string[] }) => net.calls.filter((c) => c === '/api/x').length;

  it('loads, then fetches again every interval', async () => {
    let n = 0;
    const net = await mount({ '/api/x': () => Promise.resolve({ n: ++n }) });
    expect(host.textContent).toBe('n=1');
    await tick(999);
    expect(xCalls(net)).toBe(1);
    await tick(1);
    expect(xCalls(net)).toBe(2);
    expect(host.textContent).toBe('n=2');
    await tick(1000);
    expect(host.textContent).toBe('n=3');
  });

  it('asks for the interval with the data it has (null before the first answer)', async () => {
    await mount({ '/api/x': { n: 1 } });
    expect(seenIntervals.length).toBeGreaterThan(0);
    expect(seenIntervals[seenIntervals.length - 1]).toEqual({ n: 1 });
  });

  it('keeps the last data when a refresh fails, and keeps polling', async () => {
    let call = 0;
    let failing = false;
    const net = await mount({
      '/api/x': () => {
        call++;
        return failing ? Promise.reject(new Error('boom')) : Promise.resolve({ n: call });
      },
    });
    expect(host.textContent).toBe('n=1');
    failing = true;
    await tick(1000);
    expect(xCalls(net)).toBeGreaterThan(1);
    expect(host.textContent).toBe('n=1');
    expect(latest.error).toBeNull();
    failing = false;
    await tick(1000);
    expect(host.textContent).toBe('n=' + call);
    expect(call).toBeGreaterThan(1);
  });

  it('shows the same error text as useLoad when the first load fails, and retry loads again', async () => {
    const net = await mount({ '/api/x': 500 });
    expect(host.textContent).toContain('Something went wrong');
    expect(latest.data).toBeNull();
    await tick(5000);
    const before = xCalls(net); // the session retries a failed request once itself
    await tick(5000);
    expect(xCalls(net)).toBe(before); // no polling while there is nothing to show
    await act(async () => latest.retry());
    await tick(0);
    expect(xCalls(net)).toBeGreaterThan(before);
  });

  it('reload fetches at once without blanking the data', async () => {
    let n = 0;
    const net = await mount({ '/api/x': () => Promise.resolve({ n: ++n }) });
    let done = false;
    await act(async () => {
      latest.reload().then(() => (done = true));
    });
    expect(host.textContent).toBe('n=1');
    await tick(0);
    expect(xCalls(net)).toBe(2);
    expect(host.textContent).toBe('n=2');
    expect(done).toBe(true); // the promise ends with the fetch
  });

  it('an interval of 0 stops the polling, and a reload fetches (and polls) again', async () => {
    let n = 0;
    every = 0;
    const net = await mount({ '/api/x': () => Promise.resolve({ n: ++n }) });
    await tick(60000);
    expect(xCalls(net)).toBe(1);
    every = 1000;
    await act(async () => {
      latest.reload();
    });
    await tick(0);
    expect(xCalls(net)).toBe(2);
    await tick(1000);
    expect(xCalls(net)).toBe(3);
  });

  it('lets go of a reload that is still waiting when the screen goes', async () => {
    let n = 0;
    await mount({ '/api/x': () => (++n === 1 ? Promise.resolve({ n }) : new Promise(() => {})) });
    let done = false;
    await act(async () => {
      latest.reload().then(() => (done = true));
    });
    await tick(0);
    expect(done).toBe(false);
    act(() => {
      render(null, host);
    });
    await tick(0);
    expect(done).toBe(true);
  });

  it('makes no request after unmount', async () => {
    const net = await mount({ '/api/x': { n: 1 } });
    act(() => {
      render(null, host);
    });
    await tick(5000);
    expect(xCalls(net)).toBe(1);
  });

  it('a null path fetches nothing', async () => {
    const net = await mount({ '/api/x': { n: 1 } }, null);
    await tick(5000);
    expect(net.calls.filter((c) => c === '/api/x').length).toBe(0);
    expect(host.textContent).toBe('loading');
  });
});
