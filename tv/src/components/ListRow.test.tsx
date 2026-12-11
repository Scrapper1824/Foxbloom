import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ListRow } from './ListRow';

describe('ListRow', () => {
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
  const mount = (el: any) =>
    act(() => {
      render(el, host);
    });

  it('shows the title, sub line and badge, and one button per action keyed focusKey:action', () => {
    const picks: string[] = [];
    mount(
      <ListRow
        id={5}
        focusKey="req:5"
        title="A Show"
        sub="Requested by ann"
        badge={{ text: 'Pending', tone: 'warn' }}
        actions={[
          { key: 'approve', label: 'Approve', onPick: () => picks.push('approve') },
          { key: 'decline', label: 'Decline', danger: true, onPick: () => picks.push('decline') },
          { key: 'wait', label: 'Wait', disabled: true, onPick: () => picks.push('wait') },
        ]}
      />,
    );
    expect(host.textContent).toContain('A Show');
    expect(host.textContent).toContain('Requested by ann');
    expect(host.querySelector('.badge')!.className).toContain('warn');
    expect(host.querySelector('.badge')!.textContent).toBe('Pending');
    const keys = Array.prototype.slice.call(host.querySelectorAll('[data-focusable]')).map((e: Element) => e.getAttribute('data-key'));
    expect(keys).toEqual(['req:5:approve', 'req:5:decline', 'req:5:wait']);
    (host.querySelector('[data-key="req:5:decline"]') as HTMLElement).click();
    (host.querySelector('[data-key="req:5:wait"]') as HTMLElement).click();
    expect(picks).toEqual(['decline']);
    expect(host.querySelector('[data-key="req:5:decline"]')!.className).toContain('danger');
  });

  it('a row without actions has one focusable body keyed focusKey', () => {
    mount(<ListRow id={1} focusKey="hist:1" title="Done" sub="today" actions={[]} />);
    const f = host.querySelectorAll('[data-focusable]');
    expect(f.length).toBe(1);
    expect(f[0].getAttribute('data-key')).toBe('hist:1');
    expect(host.querySelector('.badge')).toBeNull();
  });

  it('shows a poster (or the first letter), a note after the badge and an error line', () => {
    mount(<ListRow id={1} focusKey="r:1" title="Zed" image={null} badge={{ text: 'Approved', tone: 'ok' }} badgeNote="by bob" error="No can do" actions={[]} />);
    expect(host.querySelector('.list-row-poster')!.textContent).toBe('Z');
    expect(host.querySelector('.list-row-note')!.textContent).toBe('by bob');
    expect(host.querySelector('.list-row-error')!.textContent).toBe('No can do');
    mount(<ListRow id={2} focusKey="r:2" title="Pic" image="https://x.test/p.jpg" actions={[]} />);
    expect(host.querySelector('.list-row-poster img')!.getAttribute('src')).toBe('https://x.test/p.jpg');
  });

  it('onOpen makes the body focusable (keyed focusKey) next to the action buttons', () => {
    const opened: string[] = [];
    mount(<ListRow id={3} focusKey="r:3" title="Open" onOpen={() => opened.push('open')} actions={[{ key: 'a', label: 'A', onPick: () => {} }]} />);
    const keys = Array.prototype.slice.call(host.querySelectorAll('[data-focusable]')).map((e: Element) => e.getAttribute('data-key'));
    expect(keys).toEqual(['r:3', 'r:3:a']);
    (host.querySelector('[data-key="r:3"]') as HTMLElement).click();
    expect(opened).toEqual(['open']);
    mount(<ListRow id={4} focusKey="r:4" title="Plain" onOpen={() => opened.push('plain')} actions={[]} />);
    (host.querySelector('[data-key="r:4"]') as HTMLElement).click();
    expect(opened).toEqual(['open', 'plain']);
  });
});
