import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ActionState, useActionState } from './actionState';

function Probe({ state, reload }: { state: ActionState; reload: () => void }) {
  useActionState(state, reload);
  return <p>{state.busy.a ? 'busy' : 'idle'}</p>;
}

describe('useActionState', () => {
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

  it('hands over update and reload while rendering, before any effect has run (the action starts right after the PIN screen goes)', () => {
    const state = new ActionState();
    const reload = () => {};
    render(<Probe state={state} reload={reload} />, host); // not inside act: effects have not run
    expect(state.update).not.toBeNull();
    expect(state.reload).toBe(reload);
  });

  it('shows the busy look as soon as the action starts', async () => {
    const state = new ActionState();
    await act(async () => {
      render(<Probe state={state} reload={() => {}} />, host);
    });
    expect(host.textContent).toBe('idle');
    await act(async () => {
      state.busy.a = true;
      state.update!();
    });
    expect(host.textContent).toBe('busy');
  });

  it("lets go when the screen goes, but a newer instance's hand-over is not undone by the older one leaving", async () => {
    const state = new ActionState();
    await act(async () => {
      render(<Probe state={state} reload={() => {}} />, host);
    });
    await act(async () => {
      render(null, host);
    });
    expect(state.update).toBeNull();
    expect(state.reload).toBeNull();

    const other = document.createElement('div');
    document.body.appendChild(other);
    const first = () => {};
    await act(async () => {
      render(<Probe state={state} reload={first} />, host);
    });
    const second = () => {};
    await act(async () => {
      render(<Probe state={state} reload={second} />, other);
    });
    await act(async () => {
      render(null, host); // the older instance leaves after the newer one rendered
    });
    expect(state.update).not.toBeNull();
    expect(state.reload).toBe(second);
    await act(async () => {
      render(null, other);
    });
    other.remove();
  });
});
