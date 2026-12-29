// Every shape of every stencil: that it can be found, works everything out, and stays right on its way to a page and a file.
import { describe, expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { blankDrawing } from '../blank.ts';
import * as edit from '../edit/index.ts';
import { read, write } from '../files.ts';
import { placeOf } from '../formula/parse.ts';
import { loadPainters, measuring, paintContents, sizeOf } from '../layout/index.ts';
import type { Cells, Master, Sheet, VisioDocument, VisioShape } from '../model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { STENCILS } from './index.ts';

const fonts = fixedFonts(), measure = measuring({ fonts }), P: Path = ['pages', 0], ALL = await Promise.all(STENCILS.map(async (stencil) => ({ ...stencil, drawing: await stencil.load() })));
const done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, edit.settled(drawing, change, measure).ops);
const named = (id: string, name: string): { readonly in: VisioDocument; readonly master: string } => { const { drawing } = ALL.find((one) => one.id === id)!; return { in: drawing, master: drawing.masters.find((master) => master.name === name)!.id }; };
const shapesIn = (shapes: readonly VisioShape[]): VisioShape[] => shapes.flatMap((shape) => [shape, ...shapesIn(shape.shapes ?? [])]);
const twice = <T>(all: readonly T[]): T[] => all.filter((one, i) => all.indexOf(one) !== i);
const edges = (drawing: VisioDocument, path: Path): number[] => { const { x, y, width, height } = edit.frameOf(edit.viewAt(drawing, path)!, sizeOf(drawing, drawing.pages[0]!)); return [x, y, x + width, y + height].map((value) => Math.round(value * 10) / 10 + 0); };
// A page with each of these masters once, in rows.
function filled(stencil: VisioDocument, scale: number): VisioDocument {
  const blank = blankDrawing({ width: 6000, height: 6000 }), page = scale === 72 ? blank : done(blank, edit.setPageLook(blank, undefined, 0, { scale: 72 / scale }));
  return done(page, edit.dropMasters(page, P, stencil.masters.map(({ id }, i) => ({ master: id, in: stencil, at: [300 + (i % 10) * 600, 300 + Math.floor(i / 10) * 600] as const }))));
}

test('ids and names are there once, and each shape has a name and words to find it by', () => {
  expect(twice(ALL.flatMap(({ id, name }) => [id, name]))).toEqual([]);
  expect(twice(ALL.flatMap(({ drawing }) => drawing.masters.map(({ uniqueId }) => uniqueId)))).toEqual([]);
  for (const { id, drawing } of ALL) {
    expect([id, twice(drawing.masters.map(({ name }) => name)), twice(drawing.masters.map((master) => master.id))]).toEqual([id, [], []]);
    for (const { name, shapes } of drawing.masters) expect([name, shapes.length, typeof shapes[0]!.cells['ShapeKeywords']?.value]).toEqual([expect.stringMatching(/^[A-Z]/), 1, 'string']);
  }
  expect(ALL.reduce((sum, { drawing }) => sum + drawing.masters.length, 0)).toBeGreaterThan(600);
});

// With no values beside the formulas a mistake in one cannot hide behind what was there before.
const bare = <T extends Sheet>(sheet: T): T => {
  const cells = (all: Cells): Cells => Object.fromEntries(Object.entries(all).map(([name, { value, ...cell }]) => [name, cell.formula === undefined ? { ...cell, value } : cell])) as Cells;
  return { ...sheet, cells: cells(sheet.cells), sections: Object.fromEntries(Object.entries(sheet.sections).map(([name, section]) => [name, { ...section, rows: Object.fromEntries(Object.entries(section.rows).map(([key, row]) => [key, { ...row, cells: cells(row.cells) }])) }])) };
};
const bareShape = (shape: VisioShape): VisioShape => ({ ...bare(shape), ...(shape.shapes && { shapes: shape.shapes.map(bareShape) }) });
function mistakes(drawing: VisioDocument, master: Master): string[] {
  const own = { ...master, shapes: master.shapes.map(bareShape) }, views = pageSheets({ ...drawing, masters: drawing.masters.map((one) => (one === master ? own : one)) }, own, true);
  return shapesIn(own.shapes).flatMap((shape) => {
    const view = views.get(shape.id)!, wrong = (cells: Cells, section?: string, row?: string): string[] => Object.entries(cells).filter(([name, { formula }]) => formula !== undefined && !/^SETF|TheText/.test(formula) && // what is run or measured
       view.value(placeOf(name, section, row)) === undefined).map(([name, { formula }]) => `${master.name}/${shape.id}!${section ?? ''}.${row ?? ''}.${name}: ${formula}`);
    return [...wrong(shape.cells), ...Object.entries(shape.sections).flatMap(([name, { rows }]) => Object.entries(rows).flatMap(([key, { cells }]) => wrong(cells, name, key)))];
  });
}

describe.for(ALL)('$name', ({ drawing: stencil }) => {
  const { scale } = sizeOf(stencil, stencil.masters[0]!);

  test('all formulas come to something', () => { expect(stencil.masters.flatMap((master) => mistakes(stencil, master))).toEqual([]); });

  test('all shapes go on a page, as large as they are, and through a file', { timeout: 30_000 }, async () => {
    const page = filled(stencil, scale), environment = { fonts, ...await loadPainters(stencil) }, frames = (drawing: VisioDocument): number[][] => drawing.pages[0]!.shapes.map((_, i) => { const { width, height } = edit.frameOf(edit.viewAt(drawing, [...P, 'shapes', i])!, sizeOf(drawing, drawing.pages[0]!)); return [width, height].map(Math.round); });
    expect(frames(page)).toEqual(stencil.masters.map((master) => { const { width, height } = edit.frameOf(pageSheets(stencil, master).shapes[0]!, sizeOf(stencil, master)); return [width, height].map(Math.round); }));
    const larger = done(page, edit.resizeShapes(page, edit.selectShapes(...page.pages[0]!.shapes.map((_, i): Path => [...P, 'shapes', i])), 'se', [-1200, -2400]));
    for (const one of [page, larger]) {
      expect([...edit.validate(one)]).toEqual([]);
      const again = await read(await write(one));
      expect([again.masters.map(({ name }) => name), [...edit.validate(again)]]).toEqual([stencil.masters.map(({ name }) => name), []]);
      const [before, after] = [one, again].map((drawing) => JSON.stringify(paintContents(drawing, drawing.pages[0]!, environment), (_, value: unknown) => (typeof value === 'number' ? Math.round(value * 10) / 10 + 0 : value)));
      expect(before!.length).toBeGreaterThan(1000);
      expect(after!.length / before!.length).toBeCloseTo(1, 1);
      expect(before).not.toMatch(/NaN|null,null/);
    }
  });
});

describe('on a page', () => {
  const page = blankDrawing({ width: 800, height: 600 }), drop = (id: string, name: string, more: object = {}, on = page): VisioDocument => done(on, edit.dropMasters(on, P, [{ ...named(id, name), at: [400, 300], ...more }])), first: Path = [...P, 'shapes', 0];
  const corners = (drawing: VisioDocument, path = first): number[][] => outlinesOf(edit.viewAt(drawing, path)!, 72)[0]!.path.flatMap((command) => (command[0] === 'Z' ? [] : [command.slice(-2).map((value) => Math.round(Number(value) * 10) / 10 + 0)]));

  test('corners stay as they are when a shape gets larger, and give way when it is too small for them', () => {
    const cut = (more: object): number[][] => corners(drop('basic', 'Cut corner', more)), [, before, after] = cut({ width: 200, height: 100 }), [, large, larger] = cut({ width: 400, height: 300 }), [, small, smaller] = cut({ width: 8, height: 8 });
    expect([after![0]! - before![0]!, larger![0]! - large![0]!].map((value) => Math.round(value))).toEqual([12, 12]);
    expect(smaller![0]! - small![0]!).toBeLessThanOrEqual(8);
  });

  test('signs in a corner of a group stay there, as large as they are', () => {
    const sign = (more: object): number[] => { const drawing = drop('bpmn', 'User task', more), [x, y, right, below] = edges(drawing, [...first, 'shapes', 0]) as [number, number, number, number], [left, top] = edges(drawing, first) as [number, number]; return [x - left, y - top, right - x, below - y].map(Math.round); };
    expect(sign({ width: 400, height: 300 })).toEqual(sign({}));
  });

  test('containers, lists and callouts are what they say', () => {
    const kinds = (id: string, name: string): unknown[] => { const view = edit.viewAt(drop(id, name), first)!; return [edit.structureOf(view), view.shapes.map((one) => edit.structureOf(one)).filter(Boolean)]; };
    expect([kinds('containers', 'Container'), kinds('swimlanes', 'Horizontal pool'), kinds('kanban', 'Column'), kinds('containers', 'Callout'), kinds('basic', 'Rectangle')]).toEqual([['container', ['heading']], ['list', ['heading']], ['list', ['heading']], ['callout', []], [undefined, []]]);
    const board = drop('kanban', 'Column', { at: [400, 300] }), card = done(board, edit.dropMasters(board, P, [{ ...named('kanban', 'Card'), at: [100, 100] }])), [column, one] = card.pages[0]!.shapes.map(({ id }) => id), held = done(card, edit.putInto(card, edit.selectShapes([...P, 'shapes', 1]), first));
    expect(edit.itemsOf(edit.viewAt(held, edit.pathTo(held, P, column!)!)!).map(({ id }) => id)).toEqual([one]);
  });

  test('lines hold on to shapes at their points', () => {
    let drawing = drop('flowchart', 'Process', { at: [200, 300] });
    drawing = drop('flowchart', 'Decision', { at: [500, 300] }, drawing);
    drawing = drop('connectors', 'Arrow', {}, drawing);
    const [a, b] = drawing.pages[0]!.shapes, line: Path = [...P, 'shapes', 2];
    for (const [end, to] of [['Begin', a!.id], ['End', b!.id]] as const) drawing = done(drawing, edit.moveEnd(drawing, line, end, { shape: to }));
    expect(edit.endsOf(edit.viewAt(drawing, line)!, sizeOf(drawing, drawing.pages[0]!)).map((point) => point.map(Math.round))).toEqual([[edges(drawing, first)[2], 300], [edges(drawing, [...P, 'shapes', 1])[0], 300]]);
    expect(edit.sitesOf(edit.viewAt(drawing, first)!, sizeOf(drawing, drawing.pages[0]!)).length).toBeGreaterThanOrEqual(4);
  });

  test('what is drawn on a shape is seen on it in every theme, and what is exact keeps its corners', () => {
    const light = (color: unknown): number => { const [red = 0, green = 0, blue = 0] = String(color).match(/[\dA-F]{2}/gi)!.map((two) => parseInt(two, 16)); return (Math.max(red, green, blue) + Math.min(red, green, blue)) / 2; };
    for (const theme of edit.THEMES) {
      const page = done(blankDrawing({ width: 2000, height: 2000 }), edit.applyTheme(blankDrawing({ width: 2000, height: 2000 }), undefined, theme));
      const drawing = done(page, edit.dropMasters(page, P, [['network', 'Firewall'], ['flowchart', 'Predefined process'], ['floor-plan', 'Outer wall'], ['piping', 'Valve'], ['network', 'Dish']].map(([id, name], i) => ({ ...named(id!, name!), at: [200 + i * 300, 300] as const }))));
      const sheets = pageSheets(drawing, drawing.pages[0]!), [wall, process, outer, valve, dish] = sheets.shapes, ink = (view = process!) => { const { line } = edit.lookOf(view); return line ? light((line.color as { rgb: string }).rgb) : NaN; };
      const filled = (view = process!): number => { const { fill } = edit.lookOf(view); return fill.type === 'solid' ? light((fill.color as { rgb: string }).rgb) : NaN; };
      const bricks = sheets.get(wall!.shape!.shapes!.at(-1)!.id)!;
      expect([theme.name, Math.abs(ink(bricks) - filled(wall)) > 30 || Number.isNaN(filled(wall))]).toEqual([theme.name, true]);
      expect([theme.name, Math.abs(ink(process) - filled(process)) > 30 || Number.isNaN(filled(process))]).toEqual([theme.name, true]);
      expect([outer, valve].map((view) => view!.number('Rounding'))).toEqual([0, 0]);
      expect(dish!.shape!.shapes!.length).toBeGreaterThan(3);
    }
  });

  test('text is dark on a light color and light on a dark one, also after it was given another', () => {
    const text = (color: string): unknown => { const chip = drop('kanban', 'Feature'); return edit.textLookOf(edit.viewAt(done(chip, edit.setLook(chip, edit.selectShapes(first), { fill: { type: 'solid', color: { rgb: color } } })), first)!).character.color; };
    expect([text('102030'), text('FFE680')]).toEqual([{ rgb: 'FFFFFF' }, { rgb: '1F2D42' }]);
  });
});
