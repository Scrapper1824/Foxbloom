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
});
