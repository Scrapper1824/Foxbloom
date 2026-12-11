import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App, useNav, type Screen } from '../app';
import { settle } from '../testing';
import { choiceScreen } from './Choice';

describe('choiceScreen', () => {
  let host: HTMLElement;
  let picked: string[];
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    picked = [];
  });
  afterEach(() => {
    act(() => {
      render(null, host);
    });
    host.remove();
  });

  function Under({ next }: { next: () => Screen }) {
    const nav = useNav();
    return (
      <button data-focusable data-key="go" onClick={() => nav.push(next())}>
        go
      </button>
    );
  }
  const open = async (focus?: number) => {
    const next = () =>
      choiceScreen({
        title: 'Remove this?',
        message: 'It cannot be undone.',
        focus,
        choices: [
          { label: 'Keep', onPick: () => picked.push('keep') },
          { label: 'Remove', danger: true, onPick: () => picked.push('remove') },
        ],
      });
    await act(async () => {
      render(<App initial={{ name: 'under', render: () => <Under next={next} /> }} />, host);
    });
    await act(async () => (host.querySelector('[data-key="go"]') as HTMLElement).click());
    await settle();
  };
  const buttons = () => Array.prototype.slice.call(host.querySelectorAll('button')) as HTMLElement[];
  const back = async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 10009 }));
    });
    await settle();
  };

  it('shows the title, message and one full-width button per choice, danger ones marked', async () => {
    await open();
    expect(host.querySelector('h2')!.textContent).toBe('Remove this?');
    expect(host.textContent).toContain('It cannot be undone.');
    expect(buttons().map((b) => b.textContent)).toEqual(['Keep', 'Remove']);
    expect(buttons()[1].className).toContain('danger');
    expect(buttons()[0].className).not.toContain('danger');
  });

  it('starts on the first choice, or on choices[focus]', async () => {
    await open();
    expect(buttons()[0].className).toContain('focused');
    act(() => {
      render(null, host);
    });
    await open(1);
    expect(buttons()[1].className).toContain('focused');
    expect(buttons()[0].className).not.toContain('focused');
  });

  it('OK on a choice closes the dialog, then runs that choice', async () => {
    await open(1);
    await act(async () => buttons()[1].click());
    await settle();
    expect(picked).toEqual(['remove']);
    expect(host.querySelector('[data-key="go"]')).not.toBeNull();
    expect(host.textContent).not.toContain('Remove this?');
  });

  it('Back closes the dialog and runs nothing', async () => {
    await open();
    await back();
    expect(picked).toEqual([]);
    expect(host.querySelector('[data-key="go"]')).not.toBeNull();
  });

  it('a choice that opens another screen leaves Back returning to the first screen with its focus', async () => {
    const other: Screen = { name: 'other', render: () => <p>other</p> };
    const next = () => choiceScreen({ title: 'T', choices: [{ label: 'Open', onPick: () => navRef.push(other) }] });
    let navRef: ReturnType<typeof useNav>;
    function Holder() {
      navRef = useNav();
      return <Under next={next} />;
    }
    await act(async () => {
      render(<App initial={{ name: 'under', render: () => <Holder /> }} />, host);
    });
    await act(async () => (host.querySelector('[data-key="go"]') as HTMLElement).click());
    await settle();
    await act(async () => buttons()[0].click());
    await settle();
    expect(host.textContent).toContain('other');
    await back();
    expect(host.querySelector('[data-key="go"]')!.className).toContain('focused');
  });
});
