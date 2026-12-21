// Figma-style constraints: how a child of a (non auto-layout) frame reacts
// when the frame is resized. Pure geometry, no document access.

import type { Rect } from './geometry';
import type { Constraints } from './types';

export const DEFAULT_CONSTRAINTS: Constraints = { h: 'left', v: 'top' };

function axis(pos: number, size: number, from0: number, fromSize: number, to0: number, toSize: number, mode: string): [number, number] {
  const before = pos - from0;
  const after = from0 + fromSize - (pos + size);
  switch (mode) {
    case 'right':
    case 'bottom':
      return [to0 + toSize - after - size, size];
    case 'left-right':
    case 'top-bottom':
      return [to0 + before, Math.max(1, toSize - before - after)];
    case 'center': {
      const off = pos + size / 2 - (from0 + fromSize / 2);
      return [to0 + toSize / 2 + off - size / 2, size];
    }
    case 'scale': {
      const k = toSize / (fromSize || 1);
      return [to0 + before * k, Math.max(1, size * k)];
    }
    default: // left / top
      return [to0 + before, size];
  }
}

/** New box of a child when its parent frame goes from `from` to `to`. */
export function constrainRect(child: Rect, from: Rect, to: Rect, c: Constraints = DEFAULT_CONSTRAINTS): Rect {
  const [x, width] = axis(child.x, child.width, from.x, from.width, to.x, to.width, c.h);
  const [y, height] = axis(child.y, child.height, from.y, from.height, to.y, to.height, c.v);
  return { x, y, width, height };
}
