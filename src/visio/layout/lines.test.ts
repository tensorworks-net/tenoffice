import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { solid, type PathData, type Stroke } from '../../core/paint/scene.ts';
import { cellsOf, drawingOf, PLACED, rowsOf, shapeOf } from '../testing.ts';
import { lineWithEnds } from './lines.ts';
import { paintPage } from './paint.ts';

const stroke: Stroke = { paint: solid([0, 0, 0, 1]), width: 1 };
const both = { begin: 4, beginSize: 2, end: 4, endSize: 2 }; // each covers twice (1 pt + 0.035 inches)

test('NoFill controls arrowheads independently of the fill pattern and whether the outline closes', () => {
  const open = rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 1, Y: 0 }]);
  const closed = rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 1, Y: 0 }], ['LineTo', { X: 1, Y: 1 }], ['LineTo', { X: 0, Y: 0 }]);
  for (const section of [open, closed]) for (const NoFill of [0, 1]) {
    const line = shapeOf('1', { ...PLACED, BeginArrow: 4, EndArrow: 4, FillPattern: 0 }, { sections: { Geometry1: { ...section, cells: cellsOf({ NoFill }) } } });
    const doc = drawingOf([line]), [group] = paintPage(doc, doc.pages[0]!, { fonts: fixedFonts() });
    expect(group?.type === 'group' && group.items.length).toBe(NoFill ? 3 : 1);
  }
});

test('two ends on a single curve cut by distance even when the parameter changes speed', () => {
  const [line, first, last] = lineWithEnds([['M', 0, 0], ['Q', 0, 0, 100, 0]], stroke, both);
  expect(first).toMatchObject({ fill: stroke.paint });
  expect(last).toMatchObject({ fill: stroke.paint });
  expect(line?.type === 'path' && line.path).toEqual([
    ['M', expect.closeTo(7.04, 2), 0], ['Q', expect.closeTo(Math.sqrt(7.04 * 92.96), 2), 0, expect.closeTo(92.96, 2), 0],
  ]);
});

test('the exposed line can span several segments and stays whole behind overlapping heads', () => {
  const path: PathData = [['M', 0, 0], ['L', 0, 0], ['L', 4, 0], ['L', 10, 0], ['L', 16, 0], ['L', 20, 0]];
  const [line] = lineWithEnds(path, stroke, both);
  expect(line?.type === 'path' && line.path).toEqual([['M', expect.closeTo(7.04), 0], ['L', 10, 0], ['L', expect.closeTo(12.96), 0]]);
  expect(lineWithEnds(path.slice(0, 4), stroke, both)[0]).toMatchObject({ path: path.slice(0, 4) });
  expect(lineWithEnds(path.slice(0, 2), stroke, both)).toEqual([]);
});

test('an undashed head does not remove dashes from the line', () => {
  const path: PathData = [['M', 0, 0], ['L', 30, 1], ['Z'], ['M', 0, 0], ['C', 10, 5, 10, 30, 20, 40]];
  const parts = lineWithEnds(path, { ...stroke, dash: [2, 1] }, { ...both, begin: 0, end: 3 });
  expect(parts).toHaveLength(2);
  expect(parts[0]).toMatchObject({ stroke: { dash: [2, 1] } });
  expect(parts[1]).toMatchObject({ stroke: { cap: 'round' } });
  expect(parts[1]?.type === 'path' && parts[1].stroke?.dash).toBeUndefined();
});

test('the seven built-in sizes add fixed paper lengths to the weight and scale the marker outline', () => {
  for (const width of [0.36, 0.72, 1.44]) {
    for (const [size, extra] of [1.44, 1.8, 2.52, 3.24, 3.96, 9, 18].entries()) {
      const [line, tip] = lineWithEnds([['M', 0, 0], ['L', 144, 0]], { ...stroke, width }, { ...both, begin: 0, endSize: size });
      const half = width + extra, back = 144 - 2 * half;
      expect(line).toMatchObject({ path: [['M', 0, 0], ['L', expect.closeTo(back), 0]] });
      expect(tip).toMatchObject({ path: [['M', 144, 0], ['L', expect.closeTo(back), half], ['L', expect.closeTo(back), -half], ['Z']] });
    }
  }
});

test('a short segment keeps the full head, including one past the length of the segment', () => {
  const ends = { ...both, begin: 0, endSize: 0 }, width = 0.36;
  for (const [length, to] of [[1.8, 1.8], [3.6, 0.36], [4, 0.4]] as const) {
    const [line, tip] = lineWithEnds([['M', 0, 0], ['L', length, 0]], { ...stroke, width }, ends);
    expect(line).toMatchObject({ path: [['M', 0, 0], ['L', expect.closeTo(to), 0]] });
    expect(tip?.type === 'path' && tip.path[1]![1]).toBeCloseTo(length - 3.6);
  }
  const elbow: PathData = [['M', 0, 0], ['L', 20, 0], ['L', 20, 2]];
  expect(lineWithEnds(elbow, { ...stroke, width }, ends)[0]).toMatchObject({ path: elbow });
});

test('one pair of tips follows the outside points across several parts, including a move on its own', () => {
  const path: PathData = [['M', 10, 12], ['M', 10, 1], ['L', 60, 1], ['M', 0, 10], ['L', 60, 10], ['M', 75, 10], ['L', 75, 10]];
  const result = lineWithEnds(path, stroke, both);
  expect(result).toHaveLength(3);
  expect(result[0]).toMatchObject({ path: path.slice(1, 5) });
  expect(result[1]?.type === 'path' && result[1].path[0]).toEqual(['M', 10, 12]);
  expect(result[2]?.type === 'path' && result[2].path[0]).toEqual(['M', 75, 10]);
});

test('a curve is cut by the distance from the tip, including on a tight bend', () => {
  const [line] = lineWithEnds([['M', 0, 0], ['C', 0, 20, 20, 20, 20, 0]], stroke, both);
  if (line?.type !== 'path') throw new Error('Expected the remaining curve');
  const [a, b] = line.path;
  if (a?.[0] !== 'M' || b?.[0] !== 'C') throw new Error('Expected a cubic');
  expect(Math.hypot(a[1], a[2])).toBeCloseTo(7.04, 4);
  expect(Math.hypot(b[5] - 20, b[6])).toBeCloseTo(7.04, 4);
});

test('a control point repeated at the tip still gives a precise cut on a long curve', () => {
  const [line] = lineWithEnds([['M', 0, 0], ['C', 0, 0, 4_000_000, -4_000_000, 5_000_000, -3_000_000]], stroke, { ...both, end: 0 });
  const a = line?.type === 'path' && line.path[0];
  if (!a || a[0] !== 'M') throw new Error('Expected the exposed line');
  expect(Math.hypot(a[1], a[2])).toBeCloseTo(7.04, 4);
});
