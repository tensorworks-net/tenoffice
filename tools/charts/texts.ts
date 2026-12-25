// The texts of a drawing with their places, to compare charts by what is written on them and where.
import type { ChartElement } from '../../src/core/chart/paint/elements.ts';
import { IDENTITY, multiply, type Matrix, type Scene } from '../../src/core/paint/scene.ts';

export interface PlacedText { readonly text: string; readonly x: number; readonly y: number; readonly size: number; readonly width: number; readonly part: string }

export function* textsIn(scene: Scene, outer: Matrix = IDENTITY, part = 'other'): Generator<PlacedText> {
  for (const item of scene) {
    if (item.type === 'group') yield* textsIn(item.items, item.transform ? multiply(outer, item.transform) : outer, (item.source as ChartElement | undefined)?.element ?? part);
    if (item.type !== 'text') continue;
    const [a, b, c, d, e, f] = outer, scale = Math.hypot(c, d);
    yield { text: item.text.trim(), x: a * item.x + c * item.y + e, y: b * item.x + d * item.y + f, size: item.font.size * scale, width: item.width * Math.hypot(a, b), part: Math.abs(b) > 0.01 ? `${part}, turned` : part };
  }
}
