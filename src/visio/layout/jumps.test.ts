import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Item } from '../../core/paint/scene.ts';
import { createDrawing } from '../create.ts';
import * as edit from '../edit/index.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { paintPage } from './index.ts';

const environment = { fonts: fixedFonts() }, box = (name: string, x: number, y: number) => ({ name, x, y, width: 40, height: 40 });
const crossed = createDrawing({ pages: [{ width: 300, height: 300, shapes: [box('left', 10, 130), box('right', 250, 130), box('top', 130, 10), box('bottom', 130, 250)], lines: [{ from: 'left', to: 'right' }, { from: 'top', to: 'bottom' }] }] });
const done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, edit.settled(drawing, change).ops), line = (i: number) => edit.selectShapes(['pages', 0, 'shapes', i]);
const scene = (drawing: VisioDocument) => paintPage(drawing, drawing.pages[0]!, environment);
const kinds = (item: Item | undefined): string => (item?.type === 'group' ? item.items.map(kinds).join(' ') : item?.type === 'path' ? item.path.map(([kind]) => kind).join('') : '');
const lines = (drawing: VisioDocument): string[] => scene(drawing).slice(4).map(kinds);

test('the line that goes across jumps over the other, unless the page says otherwise', () => {
  expect(lines(crossed)).toEqual(['MLCCL', 'ML']);
  expect(lines(done(crossed, edit.setPageJumps(crossed, undefined, 0, { which: 'none' })))).toEqual(['ML', 'ML']);
  expect(lines(done(crossed, edit.setPageJumps(crossed, undefined, 0, { which: 'upright', style: 'gap' })))).toEqual(['ML', 'MLML']);
  expect(lines(done(crossed, edit.setPageJumps(crossed, undefined, 0, { which: 'upper', style: 'square' })))).toEqual(['ML', 'MLLLLL']);
});

test('a line may say that it never jumps, or always', () => {
  const never = done(crossed, edit.setLineJumps(crossed, line(4), 'never'));
  expect(lines(never)).toEqual(['ML', 'ML']);
  expect(lines(done(never, edit.setLineJumps(never, line(5), 'always')))).toEqual(['ML', 'MLCCL']);
});

test('last routed follows a newly routed lower connector across saves and later edits', async () => {
  const last = done(crossed, edit.setPageJumps(crossed, undefined, 0, { which: 'last' }));
  expect(lines(last)).toEqual(['ML', 'MLCCL']);
  const moved = done(last, edit.moveShapes(last, line(0), [12, 0]));
  expect(lines(moved)).toEqual(['MLCCL', 'ML']);
  for (const drawing of [moved, await read(await write(moved)), await read(await write(moved, 'vdx'))]) {
    expect(lines(drawing)).toEqual(['MLCCL', 'ML']);
    const tinted = done(drawing, edit.setCell(drawing, undefined, ['pages', 0, 'shapes', 5], 'LineColor', 3));
    expect(lines(tinted)).toEqual(['MLCCL', 'ML']);
    const gap = done(tinted, edit.setPageJumps(tinted, undefined, 0, { style: 'gap' }));
    expect(lines(gap)).toEqual(['MLML', 'ML']);
    expect(lines(done(gap, edit.moveShapes(gap, line(2), [0, 10])))).toEqual(['ML', 'MLML']);
    expect(lines(done(tinted, edit.setPageJumps(tinted, undefined, 0, { which: 'upper' })))).toEqual(['ML', 'MLCCL']);
  }
});

test('only the page breaks a tie and neither connector overrides a prohibition', async () => {
  const off = done(crossed, edit.setPageJumps(crossed, undefined, 0, { which: 'none' }));
  const first = done(off, edit.setLineJumps(off, line(4), 'always'));
  expect(lines(first)).toEqual(['MLCCL', 'ML']);
  expect(lines(done(first, edit.setLineJumps(first, line(5), 'always')))).toEqual(['ML', 'ML']);
  const stop = done(first, edit.setLineJumps(first, line(5), 'neither'));
  const other = done(crossed, edit.setLineJumps(crossed, line(4), 'other'));
  expect(lines(other)).toEqual(['ML', 'MLCCL']);
  expect(lines(done(other, edit.setLineJumps(other, line(5), 'never')))).toEqual(['ML', 'ML']);
  for (const doc of [stop, await read(await write(stop)), await read(await write(stop, 'vdx'))]) {
    const view = pageSheets(doc, doc.pages[0]!).shapes[5]!;
    expect(edit.lineJumpsOf(view)).toBe('neither');
    expect(lines(doc)).toEqual(['ML', 'ML']);
  }
});

test('square and polygonal jumps keep their route and do not become draggable bends', async () => {
  const lower = done(crossed, edit.setPageJumps(crossed, undefined, 0, { which: 'last' }));
  for (const [style, count] of [['square', 3], ['corner', 2], ['threeSides', 3], ['fourSides', 4], ['fiveSides', 5], ['sixSides', 6], ['sevenSides', 7]] as const) {
    const arranged = done(lower, edit.setPageJumps(lower, undefined, 0, { style }));
    const moved = done(arranged, edit.moveShapes(arranged, line(0), [15, 0]));
    for (const drawing of [moved, await read(await write(moved)), await read(await write(moved, 'vdx'))]) {
      expect(lines(drawing), style).toEqual(['M' + 'L'.repeat(count + 2), 'ML']);
      expect(edit.bendsOf(drawing, ['pages', 0, 'shapes', 4])).toHaveLength(1);
      expect(lines(done(drawing, edit.setPageJumps(drawing, undefined, 0, { which: 'none' })))).toEqual(['ML', 'ML']);
    }
  }
});

test('a zero jump factor turns off that direction and a triangular arch differs from a square', () => {
  const factor = (n: number) => done(crossed, edit.setCell(crossed, undefined, ['pages', 0], 'LineJumpFactorX', n));
  expect(lines(factor(0))).toEqual(['ML', 'ML']);
  const points = (doc: VisioDocument) => {
    const [item] = scene(doc).slice(4, 5).flatMap((one) => one.type === 'group' ? one.items : []);
    return item?.type === 'path' ? item.path.map((command) => command.at(-2)) : [];
  };
  expect(points(factor(1 / 6))[1]).toBeCloseTo(99.25);
  expect(points(done(crossed, edit.setPageJumps(crossed, undefined, 0, { style: 'square' })))[2]).toBeCloseTo(97);
  expect(points(done(crossed, edit.setPageJumps(crossed, undefined, 0, { style: 'threeSides' })))[2]).toBeCloseTo(98.5);
});

test('a jump goes up, as wide as the page says, and is in the middle of the crossing', () => {
  const [item] = scene(crossed).slice(4, 5).flatMap((one) => (one.type === 'group' ? one.items : [])), path = item?.type === 'path' ? item.path : [];
  expect(path.flatMap((command) => (command[0] === 'C' || command[0] === 'L' ? [command.slice(-2).map((value) => Math.round(Number(value) * 10) / 10)] : []))).toEqual([[97, path[0]![2]], [100, expect.closeTo(path[0]![2] as number - 3, 1)], [103, path[0]![2]], [200, path[0]![2]]].map(([x, y]) => [x, typeof y === 'number' ? Math.round(y * 10) / 10 : y]));
});

test('only the line that jumps is painted again when the other is moved away', () => {
  const before = scene(crossed), away = done(crossed, edit.deleteShapes(crossed, line(5))), after = scene(away);
  expect(kinds(after[4])).toBe('ML');
  expect(after.slice(0, 4).every((item, i) => item === before[i])).toBe(true);
});

test('lines that meet at a shape do not jump', () => {
  const drawing = createDrawing({ pages: [{ width: 300, height: 300, shapes: [box('left', 10, 130), box('right', 250, 130), box('top', 130, 10)], lines: [{ from: 'left', to: 'right' }, { from: 'left', to: 'right' }] }] });
  expect(scene(drawing).slice(3).map(kinds).every((kind) => !kind.includes('C'))).toBe(true);
});

test('a line does not jump over a transparent connector or one left off the printed page', () => {
  const change = (cell: string) => done(crossed, edit.setCell(crossed, undefined, ['pages', 0, 'shapes', 5], cell, 1));
  expect(lines(change('LineColorTrans'))[0]).toBe('ML');
  const unprinted = change('NonPrinting');
  expect(lines(unprinted)).toEqual(['MLCCL', 'ML']);
  expect(paintPage(unprinted, unprinted.pages[0]!, { ...environment, printing: true }).slice(4).map(kinds)).toEqual(['ML']);
  expect(lines(unprinted)).toEqual(['MLCCL', 'ML']);
});
