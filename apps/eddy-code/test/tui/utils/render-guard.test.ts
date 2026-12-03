import type { TUI } from '@earendil-works/pi-tui';
import { describe, expect, it, vi } from 'vitest';

import {
  MAX_RENDER_FAILURES,
  RENDER_FAILURE_WINDOW_MS,
  installRenderGuard,
} from '#/tui/utils/render-guard';

/** Minimal stand-in for pi-tui's TUI: doRender throws like the width check does. */
function fakeUi(render: () => void) {
  const ui = {
    stopped: false,
    doRender: render,
    start: vi.fn(() => {
      ui.stopped = false;
    }),
    stop: vi.fn(() => {
      ui.stopped = true;
    }),
    requestRender: vi.fn(),
  };
  return ui;
}

function overflowingUi() {
  const ui = fakeUi(() => {
    // pi-tui stops the UI before throwing on an over-wide line.
    ui.stopped = true;
    throw new Error('Rendered line 17 exceeds terminal width (105 > 78).');
  });
  return ui;
}

describe('installRenderGuard', () => {
  it('logs the error and restarts a UI that pi-tui stopped', () => {
    const ui = overflowingUi();
    const logError = vi.fn();
    const giveUp = vi.fn();
    installRenderGuard(ui as unknown as TUI, { logError, giveUp, now: () => 0 });

    ui.doRender();

    expect(logError).toHaveBeenCalledWith('tui render failed', expect.any(Error));
    expect(ui.start).toHaveBeenCalledOnce();
    expect(ui.requestRender).toHaveBeenCalledWith(true);
    expect(ui.stopped).toBe(false);
    expect(giveUp).not.toHaveBeenCalled();
  });

  it('does not restart when the UI is still running', () => {
    const ui = fakeUi(() => {
      throw new Error('component bug');
    });
    installRenderGuard(ui as unknown as TUI, { logError: vi.fn(), giveUp: vi.fn(), now: () => 0 });

    ui.doRender();

    expect(ui.start).not.toHaveBeenCalled();
  });

  it('gives up with the terminal restored once failures keep happening', () => {
    const ui = fakeUi(() => {
      throw new Error('component bug');
    });
    const giveUp = vi.fn();
    let t = 0;
    installRenderGuard(ui as unknown as TUI, { logError: vi.fn(), giveUp, now: () => t });

    for (let i = 0; i < MAX_RENDER_FAILURES; i += 1) {
      t += 100;
      ui.doRender();
    }

    expect(giveUp).toHaveBeenCalledOnce();
    expect(ui.stop).toHaveBeenCalledOnce();
  });

  it('forgets failures older than the window', () => {
    const ui = overflowingUi();
    const giveUp = vi.fn();
    let t = 0;
    installRenderGuard(ui as unknown as TUI, { logError: vi.fn(), giveUp, now: () => t });

    for (let i = 0; i < MAX_RENDER_FAILURES; i += 1) {
      t += RENDER_FAILURE_WINDOW_MS;
      ui.doRender();
    }

    expect(giveUp).not.toHaveBeenCalled();
  });

  it('passes successful renders straight through', () => {
    const render = vi.fn();
    const ui = fakeUi(render);
    const logError = vi.fn();
    installRenderGuard(ui as unknown as TUI, { logError, giveUp: vi.fn() });

    ui.doRender();

    expect(render).toHaveBeenCalledOnce();
    expect(logError).not.toHaveBeenCalled();
  });
});
