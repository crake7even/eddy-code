import {
  Container,
  ProcessTerminal,
  TUI,
} from '@earendil-works/pi-tui';
import { log } from '@eddy-code/sdk';

import { FooterComponent } from './components/chrome/footer';
import { GutterContainer } from './components/chrome/gutter-container';
import { TranscriptContainer } from './components/chrome/transcript-container';
import type { MoonLoader, SpinnerStyle } from './components/chrome/moon-loader';
import type { PulseWaveLoader } from './components/chrome/pulse-wave-loader';
import { TodoPanelComponent } from './components/chrome/todo-panel';
import type { SessionRow } from './components/dialogs/session-picker';
import { CustomEditor } from './components/editor/custom-editor';
import { CHROME_GUTTER } from './constant/rendering';
import type { TasksBrowserState } from './controllers/tasks-browser';
import { createEddyTUIThemeBundle, type EddyTUIThemeBundle } from './theme/bundle';
import { installRenderGuard } from './utils/render-guard';
import { createTerminalState, type TerminalState } from './utils/terminal-state';
import { PRODUCT_NAME } from '#/constant/app';
import type { GitLsFilesCache } from '#/utils/git/git-ls-files';
import { createGitLsFilesCache } from '#/utils/git/git-ls-files';
import { detectFdPath } from '#/utils/process/fd-detect';
import {
  INITIAL_LIVE_PANE,
  type AppState,
  type EddyTUIOptions,
  type LivePaneState,
  type QueuedMessage,
  type TranscriptEntry,
  type TUIStartupState,
} from './types';

export interface TUIState {
  ui: TUI;
  terminal: ProcessTerminal;
  transcriptContainer: Container;
  activityContainer: Container;
  todoPanelContainer: Container;
  todoPanel: TodoPanelComponent;
  queueContainer: Container;
  editorContainer: Container;
  footer: FooterComponent;
  editor: CustomEditor;
  theme: EddyTUIThemeBundle;
  appState: AppState;
  startupState: TUIStartupState;
  livePane: LivePaneState;
  transcriptEntries: TranscriptEntry[];
  terminalState: TerminalState;
  activitySpinner: { instance: MoonLoader; style: SpinnerStyle } | null;
  pulseWave: PulseWaveLoader | null;
  toolOutputExpanded: boolean;
  planExpanded: boolean;
  sessions: SessionRow[];
  loadingSessions: boolean;
  activeDialog: 'session-picker' | 'memory-picker' | 'help' | null;
  tasksBrowser: TasksBrowserState | undefined;
  externalEditorRunning: boolean;
  queuedMessages: QueuedMessage[];
  fdPath: string | null;
  gitLsFilesCache: GitLsFilesCache;
}

export function createTUIState(options: EddyTUIOptions): TUIState {
  const initialAppState = options.initialAppState;
  const theme = createEddyTUIThemeBundle(initialAppState.theme, options.resolvedTheme);

  const terminal = new ProcessTerminal();
  const ui = new TUI(terminal);
  // Keep differential rendering when content shrinks (e.g. transcript commit,
  // tool-call collapse). Without this, pi-tui 0.78.1 defaults to clearing the
  // whole screen and recalculating the viewport, which causes visible jumps.
  ui.setClearOnShrink(false);

  // ── Render safety net ──────────────────────────────────────────────
  // See render-guard.ts: log render errors, restart the UI if pi-tui stopped
  // it, and exit cleanly if renders keep failing rather than hanging frozen.
  installRenderGuard(ui, {
    logError: (message, error) => {
      log.error(message, error);
    },
    giveUp: () => {
      process.stderr.write(
        `\n${PRODUCT_NAME} 界面渲染反复出错，已退出。详情见 ~/.eddy-code/logs/eddy-code.log，` +
          '可用 `eddy -C` 继续上一个会话。\n',
      );
      process.exit(1);
    },
  });

  const transcriptContainer = new TranscriptContainer(CHROME_GUTTER, CHROME_GUTTER);
  const activityContainer = new GutterContainer(CHROME_GUTTER, CHROME_GUTTER);
  const todoPanelContainer = new GutterContainer(CHROME_GUTTER, CHROME_GUTTER);
  const todoPanel = new TodoPanelComponent(theme.colors);
  const queueContainer = new GutterContainer(CHROME_GUTTER, CHROME_GUTTER);
  const editorContainer = new GutterContainer(CHROME_GUTTER, CHROME_GUTTER);
  const editor = new CustomEditor(ui, theme.colors);
  editor.thinking = initialAppState.thinking;
  const footer = new FooterComponent({ ...initialAppState }, theme.colors, ui, () => {
    ui.requestRender();
  });

  return {
    ui,
    terminal,
    transcriptContainer,
    activityContainer,
    todoPanelContainer,
    todoPanel,
    queueContainer,
    editorContainer,
    footer,
    editor,
    theme,
    appState: { ...initialAppState },
    startupState: 'pending',
    livePane: { ...INITIAL_LIVE_PANE },
    transcriptEntries: [],
    terminalState: createTerminalState(),
    activitySpinner: null,
    pulseWave: null,
    toolOutputExpanded: false,
    planExpanded: false,
    sessions: [],
    loadingSessions: false,
    activeDialog: null,
    tasksBrowser: undefined,
    externalEditorRunning: false,
    queuedMessages: [],
    fdPath: detectFdPath(),
    gitLsFilesCache: createGitLsFilesCache(initialAppState.workDir),
  };
}
