import { expect, test } from 'vitest';
import { BLACK } from '../../core/color.ts';
import { type PathCommand, solid } from '../../core/paint/scene.ts';
import type { CellBorder } from '../model.ts';
import { heavier, Lines, paintBorders } from './borders.ts';
import type { BorderPaint } from './look.ts';

const paint = solid(BLACK), border = (style: CellBorder['style']): BorderPaint => ({ style, paint });
const linesOf = (path: readonly PathCommand[]) => path.flatMap((command, i) => (command[0] === 'L' ? [[...path[i - 1]!.slice(1), ...command.slice(1)]] : []));

test('of two neighbors the one with the heavier border has its way', () => {
  const [thin, thick, hair, medium] = [border('thin'), border('thick'), border('hair'), border('medium')] as const;
  expect(heavier(thin, thick)).toBe(thick);
  expect(heavier(hair, thin)).toBe(thin);
  expect(heavier(medium, undefined)).toBe(medium);
  const other = border('thin');
  expect(heavier(thin, other)).toBe(thin);
});

const boxAround = (style: CellBorder['style'], rows: number, columns: number) => {
  const edge = border(style), lines = new Lines();
  paintBorders(lines, {
    vertical: (r, c) => (r < rows && (c === 0 || c === columns) ? edge : undefined),
    horizontal: (r, c) => (c < columns && (r === 0 || r === rows) ? edge : undefined),
  }, Array.from({ length: columns + 1 }, (_, i) => i * 10), Array.from({ length: rows + 1 }, (_, i) => i * 10));
  return lines.scene();
};

test('a border around many cells is four lines that meet', () => {
  const [item, ...others] = boxAround('medium', 3, 4);
  expect(others).toEqual([]);
  expect(item).toMatchObject({ type: 'path', stroke: { width: 1.5 } });
  expect(linesOf(item!.type === 'path' ? item!.path : [])).toEqual([[-0.75, 0, 40.75, 0], [-0.75, 30, 40.75, 30], [0, -0.75, 0, 30.75], [40, -0.75, 40, 30.75]]);
});

test('the inner line of a double border ends at the corner of the inner lines', () => {
  const [item] = boxAround('double', 1, 1), [upper, lower] = linesOf(item!.type === 'path' ? item!.path : []);
  expect(upper).toEqual([-1.125, -0.75, 11.125, -0.75]);
  expect(lower).toEqual([0.375, 0.75, 9.625, 0.75]);
});

test('a line lies on the last pixel before its edge, but not before the sheet begins', () => {
  const edge = border('thin'), at = (begin: number) => {
    const lines = new Lines(0.75);
    paintBorders(lines, { vertical: () => edge, horizontal: () => undefined }, [0, 7.5], [0, 7.5], { x: begin, y: 0 });
    const [item] = lines.scene();
    return linesOf(item!.type === 'path' ? item!.path : []).map(([x]) => x);
  };
  expect(at(0)).toEqual([0.375, 7.125]);
  expect(at(-100)).toEqual([-0.375, 7.125]);         // a tile further on
  expect(at(-Infinity)).toEqual([-0.375, 7.125]);    // from right to left it begins on the other side
});

test('lines are whole pixels thick and on whole pixels at any zoom', () => {
  const at = (style: CellBorder['style'], pixel: number) => {
    const lines = new Lines(pixel);
    paintBorders(lines, { vertical: (_, c) => (c ? border(style) : undefined), horizontal: () => undefined }, [0, 100 * pixel], [0, 10 * pixel]);
    const [item] = lines.scene();
    if (item?.type !== 'path') return [];
    const width = item.stroke!.width / pixel;
    return linesOf(item.path).map(([x]) => [Number(x) / pixel - width / 2, Number(x) / pixel + width / 2].map((side) => Math.round(side * 1000) / 1000));
  };
  expect([0.75, 1.5, 0.5, 0.375, 3].map((pixel) => at('thin', pixel))).toEqual([[[99, 100]], [[99, 100]], [[99, 100]], [[98, 100]], [[99, 100]]]);
  expect([0.75, 0.5, 0.375].map((pixel) => at('medium', pixel))).toEqual([[[98, 100]], [[98, 101]], [[97, 101]]]);
  expect([0.75, 0.5, 0.375].map((pixel) => at('double', pixel))).toEqual([[[98, 99], [100, 101]], [[98, 99], [100, 101]], [[96, 98], [100, 102]]]);
});

test('a hair line has gaps in Excel, and none in OpenDocument', () => {
  const dashOf = (style: BorderPaint['style']): readonly number[] | undefined => {
    const lines = new Lines();
    lines.add({ style, paint: solid(BLACK) }, ['M', 0, 0], ['L', 10, 0]);
    const [item] = lines.scene();
    return item?.type === 'path' ? item.stroke?.dash : undefined;
  };
  expect(dashOf('hair')).toHaveLength(2);
  expect(dashOf('hairline')).toBeUndefined();
});
