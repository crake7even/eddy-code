import type { Session, EddyHarness } from '@eddy-code/sdk';
import { GutterContainer } from '../components/chrome/gutter-container';
import { WidthClip } from '../components/chrome/width-clip';
import { CHROME_GUTTER } from '../constant/rendering';
import type { AuthFlowController } from './auth-flow';
import type { SessionEventHandler } from './session-event-handler';
import type { SessionReplayRenderer } from './session-replay';
import type { SessionManager } from '../managers/session-manager';
import { createEddyTUIThemeBundle } from '../theme/bundle';
import type { ResolvedTheme } from '../theme/colors';
import type { Theme } from '../theme/index';
import type { AppState, EddyTUIOptions } from '../types';
import type { TUIState } from '../tui-state';
import { checkCcConnectActive } from '../utils/cc-connect-status';
import { isDeadTerminalError } from '../utils/dead-terminal';
import { installTerminalFocusTracking } from '../utils/terminal-focus';
import { installTerminalThemeTracking } from '../utils/terminal-theme';
import { CLEAR_SCREEN } from '../constant/terminal';
import { MoonLoader, type SpinnerStyle } from '../components/chrome/moon-loader';
import { PulseWaveLoader } from '../components/chrome/pulse-wave-loader';
import { ActivityPaneComponent, type ActivityPaneMode } from '../components/panes/activity-pane';
import chalk from 'chalk';

type EffectiveActivityPaneMode = ActivityPaneMode | 'idle' | 'session';

export interface LifecycleControllerHost {
  readonly state: TUIState;
  readonly options: EddyTUIOptions;
  readonly harness: EddyHarness;
  session: Session | undefined;

  setStartupReady(): void;
  appendStartupNotice(extra: string): void;
  refreshSkillCommands(session?: Session): Promise<void>;
  refreshSessionTitle(): void;
  syncRuntimeState(session?: Session): Promise<void>;
  closeSession(): Promise<void>;
  stop(exitCode?: number): Promise<void>;
  showStatus(message: string, color?: string): void;
  applyResolvedAutoTheme(resolved: ResolvedTheme): void;
  applyTheme(theme: Theme, resolved?: ResolvedTheme): void;
  updateActivityPane(): void;
  hasLiveActivity(): boolean;
  setAppState(patch: Partial<AppState>): void;
  updateEditorBorderHighlight(text?: string): void;

  readonly authFlow: AuthFlowController;
  readonly sessionManager: SessionManager;
  readonly sessionEventHandler: SessionEventHandler;
  readonly sessionReplay: SessionReplayRenderer;

  onEmergencyExit(exitCode?: number): never;
}

export class LifecycleController {
  private signalCleanupHandlers: Array<() => void> = [];
  private ccConnectPollTimer: ReturnType<typeof setInterval> | undefined;
  private memoryIdleTimer: ReturnType<typeof setTimeout> | undefined;
  private lastMemoryExtractionTime = 0;
  private terminalFocusTrackingDispose: (() => void) | undefined;
  private terminalThemeTrackingDispose: (() => void) | undefined;
  private lastActivityMode: string | undefined;

  private static readonly MEMORY_IDLE_MS = 15 * 60 * 1000; // 15 minutes
  private static readonly MEMORY_EXTRACT_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes

  constructor(private readonly host: LifecycleControllerHost) {}

  installSignalHandlers(): void {
    this.uninstallSignalHandlers();

    const signals: NodeJS.Signals[] = ['SIGTERM'];
    if (process.platform !== 'win32') {
      signals.push('SIGHUP');
    }

    for (const signal of signals) {
      const handler = (): void => {
        if (signal === 'SIGHUP') {
          this.host.onEmergencyExit();
          return;
        }
      this.host.stop(143).then(
        () => {
          process.exit(143);
        },
        () => {
          this.host.onEmergencyExit(143);
        },
      );
      };
      process.prependListener(signal, handler);
      this.signalCleanupHandlers.push(() => {
        process.off(signal, handler);
      });
    }

    const terminalErrorHandler = (error: Error): void => {
      if (isDeadTerminalError(error)) {
        this.host.onEmergencyExit();
      }
    };
    process.stdout.on('error', terminalErrorHandler);
    process.stderr.on('error', terminalErrorHandler);
    this.signalCleanupHandlers.push(() => {
      process.stdout.off('error', terminalErrorHandler);
    });
    this.signalCleanupHandlers.push(() => {
      process.stderr.off('error', terminalErrorHandler);
    });
  }

  uninstallSignalHandlers(): void {
    const handlers = this.signalCleanupHandlers;
    this.signalCleanupHandlers = [];
    for (const cleanup of handlers) cleanup();
  }

  onEmergencyExit(exitCode = 129): never {
    this.host.onEmergencyExit(exitCode);
  }

  startCcConnectPolling(): void {
    const POLL_INTERVAL_MS = 30_000;
    void checkCcConnectActive().then((active) => {
      this.host.state.appState.ccConnectActive = active;
    });
    this.ccConnectPollTimer = setInterval(() => {
      void checkCcConnectActive().then((active) => {
        this.host.state.appState.ccConnectActive = active;
      });
    }, POLL_INTERVAL_MS);
  }

  stopCcConnectPolling(): void {
    if (this.ccConnectPollTimer !== undefined) {
      clearInterval(this.ccConnectPollTimer);
      this.ccConnectPollTimer = undefined;
    }
  }

  refreshCcStatus(): void {
    setTimeout(() => {
      void checkCcConnectActive().then((active) => {
        this.host.state.appState.ccConnectActive = active;
      });
    }, 3000);
  }

  startMemoryIdleTimer(): void {
    this.stopMemoryIdleTimer();
    this.memoryIdleTimer = setTimeout(() => {
      void this.performIdleMemoryExtraction();
    }, LifecycleController.MEMORY_IDLE_MS);
  }

  stopMemoryIdleTimer(): void {
    if (this.memoryIdleTimer !== undefined) {
      clearTimeout(this.memoryIdleTimer);
      this.memoryIdleTimer = undefined;
    }
  }

  private async performIdleMemoryExtraction(): Promise<void> {
    const now = Date.now();
    if (now - this.lastMemoryExtractionTime < LifecycleController.MEMORY_EXTRACT_COOLDOWN_MS) return;
    const { state, session } = this.host;
    if (state.appState.streamingPhase !== 'idle') return;
    if (state.appState.isCompacting) return;
    if (state.appState.isReplaying) return;
    if (session === undefined) return;

    state.footer.setTransientHint('正在整理会话记忆...');
    state.ui.requestRender();
    try {
      await session.extractMemoriesOnExit();
      this.lastMemoryExtractionTime = Date.now();
      this.host.showStatus('已沉淀关键信息至记忆备忘录');
    } catch {
      // Silent fail — don't bother the user
    } finally {
      state.footer.setTransientHint(null);
      state.ui.requestRender();
    }
  }

  markMemoryExtracted(): void {
    this.lastMemoryExtractionTime = Date.now();
  }

  onTurnCompleted(): void {
    this.startMemoryIdleTimer();
  }

  startEventLoop(): void {
    this.host.state.terminal.write(CLEAR_SCREEN);
    this.host.state.ui.start();
    this.host.state.ui.requestRender(true);
    this.terminalFocusTrackingDispose = installTerminalFocusTracking(this.host.state);
    this.refreshTerminalThemeTracking();
  }

  buildLayout(): void {
    const { ui } = this.host.state;
    ui.clear();
    // Each region is clipped to the terminal width: pi-tui stops the whole UI on
    // any over-wide line, so one component's overflow must not freeze eddy.
    ui.addChild(new WidthClip(this.host.state.transcriptContainer));
    ui.addChild(new WidthClip(this.host.state.activityContainer));
    ui.addChild(new WidthClip(this.host.state.todoPanelContainer));
    ui.addChild(new WidthClip(this.host.state.queueContainer));
    ui.addChild(new WidthClip(this.host.state.editorContainer));
  }

  mountFooter(): void {
    const footerWrap = new GutterContainer(CHROME_GUTTER, CHROME_GUTTER);
    footerWrap.addChild(this.host.state.footer);
    this.host.state.ui.addChild(new WidthClip(footerWrap));
  }

  refreshTerminalThemeTracking(): void {
    this.stopTerminalThemeTracking();
    if (this.host.state.appState.theme !== 'auto') return;

    this.terminalThemeTrackingDispose = installTerminalThemeTracking(this.host.state, (resolved) => {
      this.host.applyResolvedAutoTheme(resolved);
    });
  }

  private stopTerminalThemeTracking(): void {
    this.terminalThemeTrackingDispose?.();
    this.terminalThemeTrackingDispose = undefined;
  }

  disposeTerminalTracking(): void {
    this.stopTerminalThemeTracking();
    this.terminalFocusTrackingDispose?.();
    this.terminalFocusTrackingDispose = undefined;
  }

  applyTheme(theme: Theme, resolved?: ResolvedTheme): void {
    const nextTheme = createEddyTUIThemeBundle(theme, resolved);
    const { state } = this.host;
    Object.assign(state.theme.colors, nextTheme.colors);
    state.theme.resolvedTheme = nextTheme.resolvedTheme;
    state.theme.styles = nextTheme.styles;
    state.theme.markdownTheme = nextTheme.markdownTheme;
    this.host.setAppState({ theme });
    this.host.updateEditorBorderHighlight();
    for (const child of state.transcriptContainer.children) {
      child.invalidate?.();
    }
    state.ui.requestRender(true);
  }

  updateActivityPane(): void {
    const effectiveMode = this.resolveActivityPaneMode();
    const showsProgress = this.shouldShowTerminalProgress(effectiveMode);
    this.syncTerminalProgress(showsProgress);
    // A live activity run already shows its own spinner in the transcript header.
    const visualMode: EffectiveActivityPaneMode =
      showsProgress && this.host.hasLiveActivity() ? 'hidden' : effectiveMode;

    if (visualMode === this.lastActivityMode) {
      return;
    }

    this.lastActivityMode = visualMode;
    const { state } = this.host;
    state.activityContainer.clear();

    switch (visualMode) {
      case 'hidden':
        this.stopActivitySpinner();
        this.stopPulseWave();
        state.ui.requestRender();
        return;
      case 'waiting': {
        this.stopActivitySpinner();
        const pulseWave = this.ensurePulseWave();
        state.activityContainer.addChild(
          new ActivityPaneComponent({
            mode: 'waiting',
            pulseWave,
          }),
        );
        break;
      }
      case 'thinking': {
        this.stopActivitySpinner();
        this.stopPulseWave();
        break;
      }
      case 'composing': {
        const spinner = this.ensureActivitySpinner('braille', 'working...', (s) =>
          chalk.hex(state.theme.colors.primary)(s),
        );
        state.activityContainer.addChild(
          new ActivityPaneComponent({
            mode: 'composing',
            spinner,
          }),
        );
        break;
      }
      case 'tool': {
        this.stopActivitySpinner();
        const pulseWave = this.ensurePulseWave();
        state.activityContainer.addChild(
          new ActivityPaneComponent({
            mode: 'tool',
            pulseWave,
          }),
        );
        break;
      }
      case 'idle':
      case 'session': {
        this.stopActivitySpinner();
        this.stopPulseWave();
        break;
      }
    }
    state.ui.requestRender();
  }

  private resolveActivityPaneMode(): EffectiveActivityPaneMode {
    const { state } = this.host;
    if (state.activeDialog === 'session-picker' || state.activeDialog === 'memory-picker') return 'hidden';
    if (state.livePane.pendingApproval !== null) return 'hidden';
    if (state.appState.isCompacting) return 'hidden';
    if (state.livePane.pendingQuestion !== null) return 'hidden';

    const streamingPhase = state.appState.streamingPhase;
    if (state.livePane.mode === 'idle') {
      if (streamingPhase === 'thinking' || streamingPhase === 'composing') {
        return streamingPhase;
      }
    }

    return state.livePane.mode;
  }

  private shouldShowTerminalProgress(effectiveMode: EffectiveActivityPaneMode): boolean {
    if (this.host.state.appState.isCompacting) return true;
    return (
      effectiveMode === 'waiting' ||
      effectiveMode === 'thinking' ||
      effectiveMode === 'composing' ||
      effectiveMode === 'tool'
    );
  }

  private syncTerminalProgress(active: boolean): void {
    if (this.host.state.terminalState.progressActive === active) return;
    this.host.state.terminal.setProgress(active);
    this.host.state.terminalState.progressActive = active;
  }

  private ensureActivitySpinner(
    style: SpinnerStyle,
    label = '',
    colorFn?: (s: string) => string,
  ): MoonLoader {
    if (this.host.state.activitySpinner?.style !== style) {
      this.stopActivitySpinner();
    }

    if (this.host.state.activitySpinner === null) {
      const instance = new MoonLoader(this.host.state.ui, style, colorFn, label);
      this.host.state.activitySpinner = { instance, style };
      return instance;
    }

    this.host.state.activitySpinner.instance.setLabel(label);
    if (colorFn !== undefined) {
      this.host.state.activitySpinner.instance.setColorFn(colorFn);
    }
    return this.host.state.activitySpinner.instance;
  }

  private stopActivitySpinner(): void {
    if (this.host.state.activitySpinner !== null) {
      this.host.state.activitySpinner.instance.stop();
      this.host.state.activitySpinner = null;
    }
  }

  private ensurePulseWave(): PulseWaveLoader {
    if (this.host.state.pulseWave !== null) return this.host.state.pulseWave;
    const instance = new PulseWaveLoader(this.host.state.ui, this.host.state.theme.colors.primary);
    this.host.state.pulseWave = instance;
    return instance;
  }

  private stopPulseWave(): void {
    if (this.host.state.pulseWave !== null) {
      this.host.state.pulseWave.stop();
      this.host.state.pulseWave = null;
    }
  }
}
