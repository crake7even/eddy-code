/**
 * Render safety net for pi-tui.
 *
 * pi-tui's doRender() runs inside process.nextTick + setTimeout, so a throw
 * would otherwise surface as an uncaughtException. Some of its errors (a line
 * wider than the terminal) also call `stop()` *before* throwing, which puts
 * the terminal back in cooked mode and drops the stdin listener. Swallowing
 * such an error silently leaves eddy alive but frozen, so the guard:
 *
 *   1. logs the error to the eddy log file (never to the terminal),
 *   2. restarts the UI if pi-tui stopped it, so input works again,
 *   3. gives up — restoring the terminal and exiting — when renders keep
 *      failing, instead of hanging.
 */

import type { TUI } from '@earendil-works/pi-tui';

export const RENDER_FAILURE_WINDOW_MS = 10_000;
export const MAX_RENDER_FAILURES = 3;

export interface RenderGuardDeps {
  readonly logError: (message: string, error: unknown) => void;
  readonly giveUp: () => void;
  readonly now?: () => number;
}

export function installRenderGuard(ui: TUI, deps: RenderGuardDeps): void {
  const uiAny = ui as unknown as Record<string, unknown>;
  const originalDoRender = (uiAny['doRender'] as () => void).bind(ui);
  const now = deps.now ?? Date.now;
  let failures: number[] = [];

  uiAny['doRender'] = (): void => {
    try {
      originalDoRender();
    } catch (error) {
      const at = now();
      failures = [...failures.filter((t) => at - t < RENDER_FAILURE_WINDOW_MS), at];
      deps.logError('tui render failed', error);

      if (failures.length >= MAX_RENDER_FAILURES) {
        if (uiAny['stopped'] !== true) ui.stop();
        deps.giveUp();
        return;
      }
      if (uiAny['stopped'] === true) {
        ui.start();
        ui.requestRender(true);
      }
    }
  };
}
