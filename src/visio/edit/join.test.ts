import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import type { PathData } from '../../core/paint/scene.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { sizeOf } from '../resolve/pages.ts';
import { viewIn } from '../testing.ts';
import { mergeShapes, selectShapes, settled } from './index.ts';
import { joined } from './join.ts';

const line = (path: PathData) => ({ path, filled: false, lined: true });

test('walks both ways from the last path, reversing the controls of a curve with it', () => {
  const [one] = joined([
    line([['M', 1, 0], ['C', 1, 1, 0, 2, 0, 0]]),
    line([['M', 3, 0], ['L', 2, 0]]),
    line([['M', 1, 0], ['L', 2, 0]]),
  ]);
  expect(one).toEqual(line([['M', 3, 0], ['L', 2, 0], ['L', 1, 0], ['C', 1, 1, 0, 2, 0, 0]]));
});

test('closes a loop but does not turn a crossing or a near miss into a joint', () => {
  const paths = joined([
    line([['M', 0, 0], ['L', 5, 0], ['L', 5, 5]]),
    line([['M', 0, 0], ['L', 0, 5], ['L', 5, 5]]),
    line([['M', -1, 2], ['L', 6, 2]]),
    line([['M', 6.01, 2], ['L', 7, 2]]),
  ]);
  expect(paths).toHaveLength(3);
  expect(paths.filter(({ filled }) => filled).map(({ path }) => path.at(-1))).toEqual([['Z']]);
});

test('thousands of pieces in mixed order form one continuous path', () => {
  const parts = Array.from({ length: 10_000 }, (_, i) => {
    const x = 4999 * i % 10_000;
    return line([['M', x, 0], ['L', x + 1, 0]]);
  });
  const paths = joined(parts);
  expect(paths).toHaveLength(1);
  expect(paths[0]!.path).toHaveLength(parts.length + 1);
});

test('adjoining connectors become one open geometry in both XML formats', async () => {
  const drawing = createDrawing({ pages: [{ lines: [
    { from: [0, 72], to: [72, 0], route: 'straight' }, { from: [144, 72], to: [72, 0], route: 'straight' },
  ] }] });
  const change = mergeShapes(drawing, selectShapes(['pages', 0, 'shapes', 0], ['pages', 0, 'shapes', 1]), 'join');
  const made = applyAll(drawing, settled(drawing, change).ops);
  for (const doc of [made, await read(await write(made)), await read(await write(made, 'vdx'))]) {
    const page = doc.pages[0]!;
    expect(page.shapes).toHaveLength(1);
    const paths = outlinesOf(viewIn(doc, change.ids[0]!), sizeOf(doc, page).scale);
    expect(paths).toHaveLength(1);
    expect(paths[0]!.filled).toBe(false);
    expect(paths[0]!.path.map((one) => one[0])).toEqual(['M', 'L', 'L']);
  }
});
