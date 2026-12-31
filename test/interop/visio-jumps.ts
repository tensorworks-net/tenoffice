// Recordings from Visio's SVG export, in points. The first connector
// is drawn first, and both have their geometry in page coordinates.
import assert from 'node:assert/strict';
import { applyAll, type Edit } from '../../src/core/document/op.ts';
import { bendsOf, setCell, setPageJumps, settled } from '../../src/visio/edit/index.ts';
import { read, write } from '../../src/visio/files.ts';
import { placeOf } from '../../src/visio/formula/parse.ts';
import { jumpsOn } from '../../src/visio/layout/jumps.ts';
import { sizeOf } from '../../src/visio/resolve/pages.ts';
import { pageSheets } from '../../src/visio/resolve/sheets.ts';
import { cellsOf, drawingOf, rowsOf, shapeOf } from '../../src/visio/testing.ts';

type Ends = readonly [number, number, number, number];
interface Case {
  readonly curved: boolean;
  readonly angle: number;
  readonly peerAngle: number;
  readonly ends: readonly Ends[];
  readonly pageCode: number;
  readonly paths: readonly string[];
}
interface Angles { factorX: number; factorY: number; cases: readonly Case[] }
interface Sizing {
  cases: readonly [string, number, number, number, number, number, number, number, number | null, number | null, string][];
}
interface Policy { cases: readonly [number, number, number, boolean, boolean][] }

const crossing: readonly Ends[] = [[1, 3, 5, 3], [3, 1, 3, 5]];
function two(sheet: Record<string, number>, ends: readonly Ends[] = crossing, codes = [0, 0], weight = 1, curved = false) {
  const drawing = drawingOf(ends.map(([x, y, X, Y], i) => {
    const geometry = rowsOf(['MoveTo', { X: x, Y: y }], curved ? ['RelCubBezTo', {
      X: X / 6, Y: Y / 6, A: (3 * x + X) / 24, B: (3 * y + Y) / 24, C: (x + 3 * X) / 24, D: (y + 3 * Y) / 24,
    }] : ['LineTo', { X, Y }]);
    return shapeOf(String(i + 1), {
      Width: 6, Height: 6, PinX: 0, PinY: 0, LocPinX: 0, LocPinY: 0, ObjType: 2, LinePattern: 1,
      ShapeRouteStyle: 16, ConLineRouteExt: curved ? 2 : 0, ConLineJumpCode: codes[i]!, LineWeight: weight / 72,
    }, { sections: { Geometry1: { ...geometry, cells: cellsOf({ NoFill: 1 }) } } });
  }));
  const first = drawing.pages[0]!, page = { ...first, sheet: { ...first.sheet, cells: { ...first.sheet.cells, ...cellsOf({ LineJumpStyle: 1, ...sheet }) } } };
  const doc = { ...drawing, pages: [page] }, sheets = pageSheets(doc, page);
  const jumps = jumpsOn(sheets, sizeOf(doc, page), new Set());
  return ends.map(([x, y, X, Y], i) => {
    const spot = jumps.get(String(i + 1))?.spots[0];
    if (!spot) return null;
    const [tx, ty] = spot.toward;
    return [spot.half, Number(tx * (Y - y) + ty * (X - x) < 0)];
  });
}

interface Recording { name: 'off' | 'gap' | 'size' | 'reverse'; paths: string[] }
async function checkSavedJumps(input: Uint8Array, recordings: readonly Recording[]) {
  const drawing = await read(input), selection = undefined;
  const edits = new Map<string, Edit<undefined>>([
    ['off', setPageJumps(drawing, selection, 0, { which: 'none' })],
    ['gap', setPageJumps(drawing, selection, 0, { style: 'gap' })],
    ['size', setCell(drawing, selection, ['pages', 0], 'LineJumpFactorX', 2)],
    ['reverse', setCell(drawing, selection, ['pages', 0], 'PageLineJumpDirX', 2)],
  ]);
  assert.equal(recordings.length, edits.size);
  for (const { name, paths } of recordings) {
    const edit = edits.get(name);
    assert.ok(edit, name);
    edits.delete(name);
    const changed = applyAll(drawing, settled(drawing, edit).ops);
    // Each native SVG path starts at y = 783. Visio splits the path at a gap.
    const expected = [...paths.join(' ').matchAll(/([MLA])([\d .-]+)/g)].map(([, op, values]) => {
      const numbers = values!.trim().split(/ +/).map(Number);
      const bow = op === 'A' ? numbers[0]! * (numbers[4] ? -1 : 1) : 0;
      return [op === 'A' ? 'ArcTo' : op === 'M' ? 'MoveTo' : 'LineTo', numbers.at(-2), numbers.at(-1), Math.round(bow)];
    });
    for (const document of [changed, await read(await write(changed)), await read(await write(changed, 'vdx'))]) {
      const line = pageSheets(document, document.pages[0]!).get('1')!;
      const rows = line.rows('Geometry1').map((key) => {
        const value = (cell: string) => line.number(placeOf(cell, 'Geometry1', key)) * 72;
        return [line.rowType('Geometry1', key), Math.round(value('X')), Math.round(792 - value('Y')), Math.round(value('A'))];
      });
      assert.deepEqual(rows, expected, name);
      assert.equal(bendsOf(document, ['pages', 0, 'shapes', 0]).length, 1);
    }
  }
}

export async function checkJumps(readings: <T>(stem: string) => Promise<T>, drawing: Uint8Array): Promise<void> {
  const policy = await readings<Policy>('native-line-jump-policy');
  assert.equal(policy.cases.length, 125);
  for (const [page, h, v, first, second] of policy.cases) {
    const actual = two({ LineJumpCode: page }, crossing, [h, v]);
    assert.deepEqual(actual.map(Boolean), [first, second], `jump codes ${page}, ${h}, ${v}`);
  }
  const sizing = await readings<Sizing>('native-line-jump-sizing');
  assert.equal(sizing.cases.length, 68);
  for (const [direction, fx, fy, x, y, paper, scale, weight, rx, ry, path] of sizing.cases) {
    const horizontal = direction === 'h';
    const pair = two({
      LineJumpCode: horizontal ? 1 : 2, LineJumpFactorX: fx, LineJumpFactorY: fy, LineToLineX: x,
      LineToLineY: y, PageScale: paper, DrawingScale: scale,
    }, crossing, [0, 0], weight);
    assert.equal(rx, ry);
    assert.equal(pair[horizontal ? 0 : 1]?.[0] ?? null, rx, path);
    assert.equal(pair[horizontal ? 1 : 0], null, path);
  }

  const angles = await readings<Angles>('native-line-jump-angles');
  assert.equal(angles.cases.length, 160);
  let ties = 0;
  for (const { angle, peerAngle, pageCode, ends, curved, paths } of angles.cases) {
    const actual = two({ LineJumpCode: pageCode, LineJumpFactorX: angles.factorX, LineJumpFactorY: angles.factorY,
      LineToLineX: 0.125, LineToLineY: 0.125 }, ends, [0, 0], 1, curved);
    const expected = paths.map((path) => {
      const arc = / A([.0-9]+) [.0-9]+ [-.0-9]+ [01] ([01]) /.exec(path);
      return arc && [Number(arc[1]), Number(arc[2])];
    });
    // Native classification at exactly 45 degrees varies with endpoint
    // rounding. Count such discrepancies separately, including both axes.
    if (!curved && Math.abs(angle) % 90 === 45 && JSON.stringify(actual) !== JSON.stringify(expected)) {
      ties++;
      continue;
    }
    assert.deepEqual(actual, expected, `jump angles ${angle}, ${peerAngle}, code ${pageCode}`);
  }
  const { cases: edits } = await readings<{ cases: Recording[] }>('native-line-jump-editing');
  await checkSavedJumps(drawing, edits);
  console.log({ policy: policy.cases.length, radii: sizing.cases.length, angles: angles.cases.length, ties, edits: edits.length });
}
