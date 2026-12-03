import { visibleWidth, type Component } from '@earendil-works/pi-tui';
import { describe, expect, it, vi } from 'vitest';

import { WidthClip, clipLine } from '#/tui/components/chrome/width-clip';

function fixed(lines: string[]): Component {
  return { render: () => lines, invalidate: vi.fn() };
}

describe('WidthClip', () => {
  it('clips over-wide lines, including double-width CJK, to the viewport', () => {
    const clip = new WidthClip(
      fixed([
        'short',
        '等待你批准：运行命令 cd /Users/yuzhaodai/Documents && find . -type f | wc -l',
        '\u001B[32m' + 'x'.repeat(200) + '\u001B[39m',
      ]),
    );

    const lines = clip.render(40);
    expect(lines[0]).toBe('short');
    for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(40);
  });

  it('leaves lines that already fit untouched', () => {
    const line = '\u001B[1mfits\u001B[22m';
    expect(clipLine(line, 10)).toBe(line);
  });

  it('passes inline image lines through unchanged', () => {
    const kitty = `\u001B_Gf=100;${'A'.repeat(500)}\u001B\\`;
    const iterm = `\u001B]1337;File=inline=1:${'A'.repeat(500)}\u0007`;
    expect(clipLine(kitty, 20)).toBe(kitty);
    expect(clipLine(iterm, 20)).toBe(iterm);
  });

  it('forwards invalidate to the wrapped component', () => {
    const child = fixed([]);
    new WidthClip(child).invalidate();
    expect(child.invalidate).toHaveBeenCalledOnce();
  });
});
