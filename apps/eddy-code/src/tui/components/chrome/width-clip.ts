/**
 * Wrapper that clips every line its child renders to the viewport width.
 *
 * pi-tui treats a line wider than the terminal as fatal: it stops the UI
 * (restoring cooked mode, dropping the stdin listener) and throws from the
 * render loop, which leaves eddy alive but frozen. Wrapping the top-level
 * layout containers in this keeps one component's overflow — a long command
 * in a narrow terminal, an unwrapped path — from taking down the whole TUI.
 *
 * Inline image lines (Kitty / iTerm2 escapes) are passed through untouched,
 * matching pi-tui's own width check, since clipping would corrupt them.
 */

import { truncateToWidth, visibleWidth, type Component } from '@earendil-works/pi-tui';

const KITTY_IMAGE_PREFIX = '\u001B_G';
const ITERM2_IMAGE_PREFIX = '\u001B]1337;File=';

export class WidthClip implements Component {
  constructor(private readonly child: Component) {}

  /** Exposes the wrapped component so code walking the component tree still finds it. */
  get children(): readonly Component[] {
    return [this.child];
  }

  render(width: number): string[] {
    return this.child.render(width).map((line) => clipLine(line, width));
  }

  invalidate(): void {
    this.child.invalidate();
  }
}

export function clipLine(line: string, width: number): string {
  if (line.includes(KITTY_IMAGE_PREFIX) || line.includes(ITERM2_IMAGE_PREFIX)) return line;
  return visibleWidth(line) > width ? truncateToWidth(line, width) : line;
}
