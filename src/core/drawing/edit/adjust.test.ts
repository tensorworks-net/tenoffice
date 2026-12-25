import { expect, test } from 'vitest';
import type { Shape } from '../model.ts';
import { PRESET_SHAPES } from '../geometry/preset-shapes.ts';
import { loadPresets } from '../geometry/presets.ts';
import { resolveHandles } from '../geometry/shape.ts';
import { applyAll } from '../../document/op.ts';
import { adjust, adjusted, handlesOf } from './adjust.ts';

const presets = await loadPresets();
const selection = { drawings: [{ path: ['shapes', 0] }] };
const on = (shape: Partial<Shape>) => ({ shapes: [{ type: 'shape' as const, id: '1', frame: { x: 0, y: 0, width: 100, height: 40 }, ...shape }] });

test('a handle goes to the pointer, and no further than it can', () => {
  const document = on({ geometry: { preset: 'roundRect' } });
  expect(adjust(document, selection, 0, [10, 0], { presets }).ops).toEqual([{ path: ['shapes', 0, 'geometry', 'adjust'], set: { adj: 25000 } }]);
  expect(adjust(document, selection, 0, [90, 0], { presets }).ops).toEqual([{ path: ['shapes', 0, 'geometry', 'adjust'], set: { adj: 50000 } }]);
  const adjustedBefore = on({ geometry: { preset: 'roundRect', adjust: { adj: 1 } } });
  expect(adjust(adjustedBefore, selection, 0, [10, 0], { presets }).ops).toEqual([{ path: ['shapes', 0, 'geometry', 'adjust', 'adj'], set: 25000 }]);
});

test('the pointer is on the page, the shape turned and mirrored', () => {
  const document = on({ geometry: { preset: 'roundRect' }, frame: { x: 50, y: 50, width: 100, height: 40, rotation: 90, flipH: true } });
  const [x, y] = handlesOf(document.shapes[0]!, document.shapes[0]!.frame!, { presets })[0]!;
  const after = applyAll(document, adjust(document, selection, 0, [x, y - 5], { presets }).ops);
  const [toX, toY] = handlesOf(after.shapes[0]!, after.shapes[0]!.frame!, { presets })[0]!;
  expect(toX).toBeCloseTo(x);
  expect(toY).toBeCloseTo(y - 5, 2);
});

test('every handle of every preset can be dragged to where it can be', () => {
  const wrong: string[] = [];
  const [width, height] = [200, 120];
  for (const name of Object.keys(PRESET_SHAPES)) {
    const geometry = { preset: name };
    for (const [i, { handle }] of resolveHandles(geometry, width, height, presets).entries()) {
      const ranges = handle.type === 'xy' ? [handle.horizontal, handle.vertical] : [handle.radius, handle.angle];
      for (const share of [0.3, 0.8]) {
        const values = Object.fromEntries(ranges.flatMap((range) => {
          if (!range) return [];
          const low = Math.max(Number(range.min), -100_000), high = Math.min(Number(range.max), Number(range.max) > 1e9 ? 100_000 : Infinity);
          return [[range.adjust, Math.round(low + (high - low) * share)]];
        }));
        const goal = resolveHandles({ preset: name, adjust: values }, width, height, presets)[i]!;
        const found = adjusted(geometry, width, height, i, [goal.x, goal.y], { presets });
        const got = resolveHandles({ preset: name, adjust: found }, width, height, presets)[i]!;
        const off = Math.hypot(got.x - goal.x, got.y - goal.y);
        if (off > 0.1) wrong.push(`${name} ${i} ${share}: ${off.toFixed(1)} off, ${JSON.stringify(values)} → ${JSON.stringify(found)}`);
      }
    }
  }
  expect(wrong).toEqual([]);
});
