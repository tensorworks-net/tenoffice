import { describe, expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { encodePng } from '../../core/image/png.ts';
import { plainText } from '../../core/text/text.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import { measuring, sizeOf } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { toPage } from '../resolve/transform.ts';
import { drawingOf, shapeOf } from '../testing.ts';
import * as edit from './index.ts';

const measure = measuring({ fonts: fixedFonts() }), P: Path = ['pages', 0], at = (...path: number[]): Path => [...P, ...path.flatMap((i) => ['shapes', i])], pick = (...indexes: number[]) => edit.selectShapes(...indexes.map((i) => at(i)));
const done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, edit.settled(drawing, change, measure).ops);
const round = (value: number): number => Math.round(value * 100) / 100 + 0;
const frame = (drawing: VisioDocument, ...path: number[]): number[] => { const { x, y, width, height } = edit.frameOf(edit.viewAt(drawing, at(...path))!, sizeOf(drawing, drawing.pages[0]!)); return [x, y, width, height].map(round); };
// The corners of the way of a line, on the page.
function way(drawing: VisioDocument, index: number): number[][] {
  const view = edit.viewAt(drawing, at(index))!, size = sizeOf(drawing, drawing.pages[0]!), height = view.number('Height') * 72;
  return outlinesOf(view, 72)[0]!.path.flatMap((command) => { const [x, y] = command.slice(-2) as [number, number]; if (command[0] === 'Z') return []; const point = toPage(view, { x: x / 72, y: (height - y) / 72 }); return [[round(point.x * 72), round(size.height - point.y * 72)]]; });
}

const TWO = { width: 600, height: 400, shapes: [{ name: 'a', x: 50, y: 50, width: 100, height: 50, text: 'A' }, { name: 'b', x: 300, y: 200, width: 100, height: 50, text: 'B' }] };
const two = createDrawing({ pages: [TWO] }), joined = createDrawing({ pages: [{ ...TWO, lines: [{ from: 'a', to: 'b', text: 'yes', look: { ends: { end: 4 } } }] }], measure });

describe('new shapes', () => {
  test('stand where they are put, turned as they are said to be', () => {
    expect([frame(two, 0), frame(two, 1)]).toEqual([[50, 50, 100, 50], [300, 200, 100, 50]]);
    const turned = done(two, edit.insertShapes(two, P, [{ x: 10, y: 10, width: 40, height: 20, rotation: 90, outline: 'ellipse' }]));
    expect([frame(turned, 2), edit.viewAt(turned, at(2))!.number('Angle')]).toEqual([[10, 10, 40, 20], expect.closeTo(-Math.PI / 2)]);
  });

  test('with outlines that every office program has', async () => {
    const made = done(two, edit.insertShapes(two, P, [{ outline: 'flowChartDocument', x: 0, y: 0, width: 80, height: 60, text: 'Report' }], { presets: await loadPresets() }));
    expect(outlinesOf(edit.viewAt(made, at(2))!, 72)[0]!.path.length).toBeGreaterThan(4);
    expect(() => edit.insertShapes(two, P, [{ outline: 'cloud', x: 0, y: 0, width: 80, height: 60 }])).toThrow(RangeError);
    expect(() => edit.insertShapes(two, ['pages', 9], [])).toThrow(RangeError);
  });

  test('pictures keep their proportions', () => {
    const made = done(two, edit.insertPicture(two, P, { type: 'image/png', data: encodePng({ width: 400, height: 200, data: new Uint8Array(320_000) }) }, { x: 0, y: 0, width: 100, height: 100 }));
    expect(frame(made, 2)).toEqual([0, 25, 100, 50]);
    expect(Object.keys(made.media)).toEqual([made.pages[0]!.shapes[2]!.image!.media]);
  });
});

describe('lines that hold on to shapes', () => {
  test('go from side to side, and say so in formulas and to programs that read none', () => {
    const [first, last] = [way(joined, 2)[0], way(joined, 2).at(-1)], { cells } = joined.pages[0]!.shapes[2]!, [a, b, line] = joined.pages[0]!.shapes;
    expect([first, last]).toEqual([[150, 75], [350, 200]]);
    expect(joined.pages[0]!.connects).toMatchObject([{ from: line!.id, fromCell: 'BeginX', to: a!.id, toCell: 'PinX' }, { from: line!.id, fromCell: 'EndX', to: b!.id }]);
    expect([cells['BegTrigger']!.formula, cells['BeginX']!.formula]).toEqual([`_XFTRIGGER(Sheet.${a!.id}!EventXFMod)`, '_WALKGLUE(BegTrigger,EndTrigger,WalkPreference)']);
  });

  test('follow them when these are moved, and stay when they are moved themselves', () => {
    const moved = done(joined, edit.moveShapes(joined, pick(1), [0, -150]));
    expect(way(moved, 2)).toEqual([[150, 75], [300, 75]]);
    const alone = done(joined, edit.moveShapes(joined, pick(2), [10, 10]));
    expect(alone.pages[0]!.connects).toEqual([]);
    expect(way(alone, 2)[0]).toEqual([160, 85]);
    const all = done(joined, edit.moveShapes(joined, pick(0, 1, 2), [10, 10]));
    expect([all.pages[0]!.connects, way(all, 2)]).toEqual([joined.pages[0]!.connects, way(joined, 2).map(([x, y]) => [x! + 10, y! + 10])]);
  });

  test('may hold on to one point of a shape', () => {
    const [a] = two.pages[0]!.shapes, sites = edit.sitesOf(edit.viewAt(two, at(0))!, sizeOf(two, two.pages[0]!));
    expect(sites.map(({ side }) => side).sort()).toEqual(['bottom', 'left', 'right', 'top']);
    const top = sites.find(({ side }) => side === 'top')!, made = done(two, edit.connectShapes(two, P, { shape: a!.id, site: top.key }, [500, 300]));
    expect([way(made, 2)[0], edit.holdOf(edit.viewAt(made, at(2))!, 'Begin')]).toEqual([[100, 50], { shape: a!.id, site: top.key }]);
    expect(way(done(made, edit.moveShapes(made, pick(0), [20, 0])), 2)[0]).toEqual([120, 50]);
  });

  test('follow, detach and reconnect when the file specifies part numbers alone', async () => {
    const page = joined.pages[0]!, [a, b, line] = page.shapes;
    const top = edit.sitesOf(edit.viewAt(joined, at(0))!, sizeOf(joined, page)).find(({ side }) => side === 'top')!.key;
    const connects = [{ from: line!.id, fromPart: 9, to: a!.id, toPart: 100 + Number(top) }, { from: line!.id, fromPart: 12, to: b!.id, toPart: 3 }];
    for (const format of ['vdx', 'vsdx'] as const) {
      const file = await read(await write({ ...joined, pages: [{ ...page, connects }] }, format));
      const view = edit.viewAt(file, at(2))!;
      expect([edit.holdOf(view, 'Begin'), edit.holdOf(view, 'End')]).toEqual([{ shape: a!.id, site: top }, { shape: b!.id }]);
      const moved = done(file, edit.moveShapes(file, pick(0), [20, 0]));
      expect(way(moved, 2)[0]).toEqual([120, 50]);
      const free = done(moved, edit.moveEnd(moved, at(2), 'End', [500, 75]));
      expect(free.pages[0]!.connects).toEqual(connects.slice(0, 1));
      const back = done(free, edit.moveEnd(free, at(2), 'Begin', { shape: b!.id }));
      expect(back.pages[0]!.connects).toMatchObject([{ fromCell: 'BeginX', to: b!.id, toCell: 'PinX' }]);
    }
  });

  test('named points agree with the part number and the endpoint formula', () => {
    const page = two.pages[0]!, [a, b] = page.shapes;
    const rows = { Left: { cells: { X: { value: 0 }, Y: { value: 0 } } }, Right: { cells: { X: { value: 1 }, Y: { value: 0 } } } };
    const file = { ...two, pages: [{ ...page, shapes: [{ ...a!, sections: { ...a!.sections, Connection: { rows } } }, b!] }] };
    const target = { shape: a!.id, site: 'Right' }, made = done(file, edit.connectShapes(file, P, target, [500, 300])), saved = made.pages[0]!;
    expect(saved.connects).toMatchObject([{ toCell: 'Connections.Right.X', toPart: 101 }]);
    for (const connects of [[], [{ from: saved.shapes[2]!.id, fromPart: 9, to: a!.id, toPart: 101 }]]) {
      expect(edit.holdOf(edit.viewAt({ ...made, pages: [{ ...saved, connects }] }, at(2))!, 'Begin')).toEqual(target);
    }
  });

  test('are led elsewhere by one end', () => {
    const free = done(joined, edit.moveEnd(joined, at(2), 'End', [500, 75]));
    expect([way(free, 2), free.pages[0]!.connects!.length]).toEqual([[[150, 75], [500, 75]], 1]);
    const back = done(free, edit.moveEnd(free, at(2), 'End', { shape: joined.pages[0]!.shapes[1]!.id }));
    expect(way(back, 2).at(-1)).toEqual([350, 200]);
    expect(() => edit.moveEnd(joined, at(2), 'End', { shape: '99999' })).toThrow(RangeError);
  });

  test('go around what is put in their way', () => {
    const level = done(joined, edit.moveShapes(joined, pick(1), [0, -150])), blocked = done(level, edit.insertShapes(level, P, [{ x: 200, y: 40, width: 40, height: 70 }]));
    const again = done(blocked, edit.moveShapes(blocked, pick(0), [0, 0.5]));
    expect(way(again, 2).length).toBeGreaterThan(2);
  });

  test('let go of what is deleted', () => {
    const gone = done(joined, edit.deleteShapes(joined, pick(1))), { shapes, connects } = gone.pages[0]!;
    expect([shapes.length, connects!.length, shapes[1]!.cells['EndX']!.formula, shapes[1]!.cells['EndTrigger']]).toEqual([2, 1, undefined, undefined]);
    expect(way(gone, 1).at(-1)).toEqual([350, 200]);
  });
});

describe('place and size', () => {
  test('several are made larger as one, and turned about their middle', () => {
    const larger = done(two, edit.resizeShapes(two, pick(0, 1), 'se', [350, 200]));
    expect([frame(larger, 0), frame(larger, 1)]).toEqual([[50, 50, 200, 100], [550, 350, 200, 100]]);
    const turned = done(two, edit.rotateShapes(two, pick(0, 1), 180));
    expect([frame(turned, 0), frame(turned, 1)]).toEqual([[300, 200, 100, 50], [50, 50, 100, 50]]);
  });

  test('locks count', () => {
    const locked = done(two, edit.lockShapes(two, pick(0), ['move', 'delete'], true));
    expect([frame(done(locked, edit.moveShapes(locked, pick(0, 1), [10, 0])), 0), edit.locksOf(edit.viewAt(locked, at(0))!)]).toEqual([[50, 50, 100, 50], ['move', 'delete']]);
    expect(done(locked, edit.deleteShapes(locked, pick(0, 1))).pages[0]!.shapes).toHaveLength(1);
  });

  test('lined up, and with the same room between them', () => {
    const left = done(two, edit.alignShapes(two, pick(0, 1), 'left')), three = done(two, edit.insertShapes(two, P, [{ x: 160, y: 0, width: 20, height: 20 }])), even = done(three, edit.distributeShapes(three, pick(0, 1, 2), 'horizontal'));
    expect([frame(left, 0)[0], frame(left, 1)[0], frame(even, 2)[0]]).toEqual([50, 50, 215]);
  });
});

describe('groups', () => {
  const grouped = done(two, edit.groupShapes(two, pick(0, 1)));

  test('nothing moves when they are made or taken apart', () => {
    expect([frame(grouped, 0), frame(grouped, 0, 0), frame(grouped, 0, 1)]).toEqual([[50, 50, 350, 200], [50, 50, 100, 50], [300, 200, 100, 50]]);
    const apart = done(grouped, edit.ungroupShapes(grouped, pick(0)));
    expect([frame(apart, 0), frame(apart, 1), apart.pages[0]!.shapes.map(({ id }) => id)]).toEqual([[50, 50, 100, 50], [300, 200, 100, 50], two.pages[0]!.shapes.map(({ id }) => id)]);
  });

  test('what is in them grows and turns with them, also when read again', async () => {
    const larger = done(grouped, edit.resizeShapes(grouped, pick(0), 'se', [350, 200]));
    expect([frame(larger, 0, 0), frame(larger, 0, 1)]).toEqual([[50, 50, 200, 100], [550, 350, 200, 100]]);
    const back = await read(await write(larger));
    expect(frame(back, 0, 1)).toEqual([550, 350, 200, 100]);
  });

  test('free lines grow with them too', () => {
    const drawn = done(two, edit.insertShapes(two, P, [{ from: [150, 75], to: [300, 225] }])), made = done(drawn, edit.groupShapes(drawn, pick(0, 1, 2))), ends = (drawing: VisioDocument) => edit.endsOf(edit.viewAt(drawing, at(0, 2))!, sizeOf(drawing, drawing.pages[0]!)).map((end) => end.map(round));
    expect(ends(made)).toEqual([[150, 75], [300, 225]]);
    expect(ends(done(made, edit.resizeShapes(made, pick(0), 'se', [350, 200])))).toEqual([[250, 100], [550, 400]]);
  });

  test('go with the last of what is in them', () => {
    const one = done(grouped, edit.deleteShapes(grouped, edit.selectShapes(at(0, 0))));
    expect(one.pages[0]!.shapes[0]!.shapes).toHaveLength(1);
    expect(done(one, edit.deleteShapes(one, edit.selectShapes(at(0, 0)))).pages[0]!.shapes).toEqual([]);
  });

  test('lines hold on to what is in them', () => {
    const { selection, ...change } = edit.groupShapes(joined, pick(0, 1)), made = done(joined, { ...change, selection }), moved = done(made, edit.moveShapes(made, selection, [30, 0])), at = made.pages[0]!.shapes.findIndex(({ type }) => type !== 'group');
    expect(way(moved, at)).toEqual(way(joined, 2).map(([x, y]) => [x! + 30, y]));
  });
});

test('order, front to back', () => {
  const three = done(two, edit.insertShapes(two, P, [{ x: 0, y: 0, width: 9, height: 9 }])), ids = three.pages[0]!.shapes.map(({ id }) => id), order = (to: edit.Reorder, ...which: number[]) => done(three, edit.reorderShapes(three, pick(...which), to)).pages[0]!.shapes.map(({ id }) => ids.indexOf(id));
  expect([order('front', 0), order('back', 1, 2), order('forward', 0), order('backward', 0)]).toEqual([[1, 2, 0], [1, 2, 0], [1, 0, 2], [0, 1, 2]]);
});

describe('display levels', () => {
  const band = (id: string, level: number, guarded = false) => shapeOf(id, { DisplayLevel: guarded ? [level, `GUARD(${level})`] : level });
  const order = (drawing: VisioDocument) => drawing.pages[0]!.shapes.map(({ id, cells }) => [id, cells['DisplayLevel']?.value]);

  test('crossing a band sets the reserved value only on shapes that leave their band', async () => {
    const start = drawingOf([band('1', -25000), band('2', 0), band('3', 0), band('4', 25000)]);
    const moved = edit.reorderShapes(start, pick(0, 1), 'forward'), result = done(start, moved);
    expect(moved.selection).toEqual(pick(1, 2));
    for (const doc of [result, await read(await write(result)), await read(await write(result, 'vdx'))]) {
      expect(order(doc)).toEqual([['3', 0], ['1', -32768], ['2', 0], ['4', 25000]]);
    }
    expect(order(done(start, edit.reorderShapes(start, pick(2, 3), 'backward')))).toEqual([['1', -25000], ['3', 0], ['4', -32768], ['2', 0]]);
    expect(order(done(start, edit.reorderShapes(start, pick(3), 'back')))[0]).toEqual(['4', -32768]);
  });

  test('a guard allows same-band moves but prevents a change of band, even through a master', () => {
    const master = { id: '6', name: 'Box', sheet: { cells: {}, sections: {} }, shapes: [band('2', 1, true)] };
    const start = drawingOf([shapeOf('1', {}, { master: '6' }), band('2', 1), band('3', -32768), band('4', 2)], { masters: [master] });
    expect(edit.reorderShapes(start, pick(0), 'front').ops).toEqual([]);
    expect(order(done(start, edit.reorderShapes(start, pick(0), 'forward'))).map(([id]) => id)).toEqual(['2', '1', '3', '4']);
    expect(order(done(start, edit.reorderShapes(start, pick(1), 'forward')))[2]).toEqual(['2', 1]);
    const locked = drawingOf([shapeOf('1', { LockSelect: 1 }), band('2', 1)]);
    expect(edit.reorderShapes(locked, pick(0), 'front').ops).toEqual([]);
  });

  test('a protected selection retains its place when another member can move, and redirects remain formulas', () => {
    const redirect = shapeOf('2', { DisplayLevel: [1, 'SETATREF(User.Level)'] }, { sections: { User: { rows: { Level: { cells: { Value: { value: 1 } } } } } } });
    const drawing = drawingOf([band('1', 0, true), redirect, band('3', 2)]);
    const moved = edit.reorderShapes(drawing, pick(0, 1), 'front'), result = done(drawing, moved);
    expect(moved.selection).toEqual(pick(0, 2));
    const copy = result.pages[0]!.shapes[2]!;
    expect(copy.cells['DisplayLevel']).toEqual({ value: -32768, formula: 'SETATREF(User.Level)' });
    expect(copy.sections['User']!.rows['Level']!.cells['Value']?.value).toBe(-32768);
  });

  test('a sibling can move past a group while its members are being reordered', () => {
    const group = shapeOf('2', {}, { type: 'group', shapes: [band('3', 4), band('4', 5)] });
    const drawing = drawingOf([band('1', 0), group]);
    const moved = edit.reorderShapes(drawing, edit.selectShapes(at(0), at(1, 0)), 'front'), result = done(drawing, moved);
    expect(moved.selection).toEqual(edit.selectShapes(at(1), at(0, 1)));
    expect(result.pages[0]!.shapes[0]!.shapes?.map(({ id }) => id)).toEqual(['4', '3']);
  });
});

describe('elsewhere', () => {
  test('copies have numbers of their own, and lines among them hold on to the copies', () => {
    const made = edit.duplicateShapes(joined, pick(0, 1, 2)), twice = done(joined, made), { shapes, connects } = twice.pages[0]!;
    expect([new Set(shapes.map(({ id }) => id)).size, connects!.length, frame(twice, 3)]).toEqual([6, 4, [68, 68, 100, 50]]);
    expect(connects!.slice(2).every(({ from, to }) => shapes.slice(3).some(({ id }) => id === from) && shapes.slice(3).some(({ id }) => id === to))).toBe(true);
    expect(way(twice, 5)).toEqual(way(joined, 2).map(([x, y]) => [x! + 18, y! + 18]));
  });

  test('a line that is copied alone stays where it was', () => {
    const clip = edit.copyShapes(joined, pick(2))!;
    expect([clip.pages[0]!.connects, clip.pages[0]!.shapes[0]!.cells['BeginX']!.formula]).toEqual([undefined, undefined]);
    const other = createDrawing({ pages: [{ width: 600, height: 700 }] }), pasted = done(other, edit.pasteShapes(other, P, clip));
    expect(way(pasted, 0)).toEqual(way(joined, 2));
  });

  test('deleting a layer can remove just its exclusive shapes without orphaning lines', async () => {
    let doc = done(joined, edit.addLayer(joined, undefined, P, { name: 'Old' }));
    doc = done(doc, edit.addLayer(doc, undefined, P, { name: 'Current' }));
    doc = done(doc, edit.setShapeLayers(doc, pick(0, 1), ['0']));
    doc = done(doc, edit.setShapeLayers(doc, pick(1), ['1'], 'add'));
    const kept = done(doc, edit.removeLayer(doc, undefined, P, '0'));
    expect(kept.pages[0]!.shapes).toHaveLength(3);
    const removed = done(doc, edit.removeLayer(doc, undefined, P, '0', true));
    for (const saved of [removed, await read(await write(removed)), await read(await write(removed, 'vdx'))]) {
      const page = saved.pages[0]!;
      expect(page.shapes.map(({ id }) => id)).toEqual(doc.pages[0]!.shapes.slice(1).map(({ id }) => id));
      expect(edit.viewAt(saved, at(0))!.string('LayerMember')).toBe('1');
      expect(page.connects?.map(({ to }) => to)).toEqual([page.shapes[0]!.id]);
    }
    const locked = done(doc, edit.setLayer(doc, undefined, P, '0', { locked: true }));
    expect(edit.removeLayer(locked, undefined, P, '0', true).ops).toEqual([]);
    const protectedShape = done(doc, edit.lockShapes(doc, pick(0), ['delete'], true));
    expect(done(protectedShape, edit.removeLayer(protectedShape, undefined, P, '0', true)).pages[0]!.shapes).toHaveLength(3);
  });

  test('removing a group layer preserves shared children and independent callouts', () => {
    const grouped = done(two, edit.groupShapes(two, pick(0, 1)));
    let doc = done(grouped, edit.addLayer(grouped, undefined, P, { name: 'Old' }));
    doc = done(doc, edit.addLayer(doc, undefined, P, { name: 'Current' }));
    doc = done(doc, edit.setShapeLayers(doc, pick(0), ['0']));
    const all = done(doc, edit.removeLayer(doc, undefined, P, '0', true));
    expect(all.pages[0]!.shapes).toEqual([]);
    doc = done(doc, edit.setShapeLayers(doc, edit.selectShapes(at(0, 1)), ['1'], 'add'));
    const saved = done(doc, edit.removeLayer(doc, undefined, P, '0', true));
    expect(saved.pages[0]!.shapes[0]!.shapes).toHaveLength(1);
    expect(edit.viewAt(saved, at(0, 0))!.string('LayerMember')).toBe('1');
    let annotated = done(two, edit.addLayer(two, undefined, P, { name: 'Old' }));
    annotated = done(annotated, edit.setShapeLayers(annotated, pick(0), ['0']));
    annotated = done(annotated, edit.addCallout(annotated, at(0), { text: 'Keep this' }));
    const less = done(annotated, edit.removeLayer(annotated, undefined, P, '0', true));
    expect(less.pages[0]!.shapes).toHaveLength(2);
    expect(edit.targetOf(edit.viewAt(less, at(1))!)).toBeUndefined();
  });

  test('all active unlocked layers take new shapes, lines, pictures, containers and callouts', async () => {
    let drawing = two;
    for (const name of ['Pipes', 'Plan', 'Drawing']) drawing = done(drawing, edit.addLayer(drawing, undefined, P, { name, active: true, locked: name === 'Plan' }));
    const box = { x: 80, y: 40, width: 20, height: 20 }, image = { type: 'image/png', data: encodePng({ width: 1, height: 1, data: new Uint8Array(4) }) };
    const choices = [
      edit.insertShapes(drawing, P, [box, { from: [20, 30], to: [100, 60] }]),
      edit.insertPicture(drawing, P, image, box), edit.addCallout(drawing, at(0), { text: 'Note' }), edit.makeContainer(drawing, pick(0, 1)),
    ];
    for (const change of choices) {
      const added = done(drawing, change);
      for (const { path } of change.selection.shapes) expect(edit.viewAt(added, path)!.string('LayerMember')).toBe('0;2');
    }
    for (const type of ['vdx', 'vsdx'] as const) {
      const reopened = await read(await write(drawing, type));
      const added = done(reopened, edit.insertShapes(reopened, P, [box]));
      expect(edit.viewAt(added, at(2))!.string('LayerMember')).toBe('0;2');
    }
  });

  test('paste and master drops prefer predefined layers, refuse locked destinations, and assign otherwise unlayered shapes', () => {
    let from = done(two, edit.addLayer(two, undefined, P, { name: 'Wires' }));
    from = done(from, edit.setShapeLayers(from, pick(0), ['0']));
    const clip = edit.copyShapes(from, pick(0, 1))!;
    const stencil = { ...from, masters: from.pages[0]!.shapes.map((shape, i) => ({ id: String(i), name: `Part ${i}`, sheet: from.pages[0]!.sheet, shapes: [shape] })) };
    for (const locked of [true, false]) {
      let into = createDrawing();
      into = done(into, edit.addLayer(into, undefined, P, { name: 'Drawing', active: true }));
      into = done(into, edit.addLayer(into, undefined, P, { name: 'Wires', locked }));
      const pasted = done(into, edit.pasteShapes(into, P, clip)), dropped = done(into, edit.dropMasters(into, P, [
        { master: '0', in: stencil, at: [100, 100] }, { master: '1', in: stencil, at: [300, 100] },
      ]));
      for (const doc of [pasted, dropped]) {
        expect(edit.viewAt(doc, at(0))!.string('LayerMember')).toBe(locked ? '' : '1');
        expect(edit.viewAt(doc, at(1))!.string('LayerMember')).toBe('0');
      }
    }
  });

  test('a clip is a file, and brings masters, layers and pictures', async () => {
    const layer = edit.addLayer(two, undefined, P, { name: 'Pipes' });
    let from = done(two, layer);
    from = done(from, edit.setShapeLayers(from, pick(0), [layer.id]));
    const stencil: VisioDocument = { ...from, masters: [{ id: '2', name: 'Pump', sheet: from.pages[0]!.sheet, shapes: [from.pages[0]!.shapes[0]!] }] };
    const dropped = done(stencil, edit.dropMasters(stencil, P, [{ master: '2', at: [200, 100] }])), clip = await read(await write(edit.copyShapes(dropped, pick(0, 2))!));
    const pasted = done(createDrawing(), edit.pasteShapes(createDrawing(), P, clip, { at: [100, 100] }));
    expect(pasted.masters.map(({ name }) => name)).toEqual(['Pump']);
    expect(edit.layersIn(pasted, P).map(({ name }) => name)).toEqual(['Pipes']);
    expect(plainText(edit.viewAt(pasted, at(1))!.text!)).toBe('A');
    expect([...edit.validate(pasted)]).toEqual([]);
  });

  test('masters come from a stencil once, as large as they are or as they are to be', () => {
    const stencil: VisioDocument = { ...two, masters: [{ id: '7', name: 'Pump', sheet: two.pages[0]!.sheet, shapes: two.pages[0]!.shapes }] }, blank = createDrawing();
    const made = done(blank, edit.dropMasters(blank, P, [{ master: '7', in: stencil, at: [300, 300] }, { master: '7', in: stencil, at: [300, 300], width: 175, height: 100 }]));
    expect([made.masters.length, frame(made, 0), frame(made, 1), frame(made, 1, 0)]).toEqual([1, [125, 200, 350, 200], [212.5, 250, 175, 100], [212.5, 250, 50, 25]]);
    expect(() => edit.dropMasters(blank, P, [{ master: '1', at: [0, 0] }])).toThrow(RangeError);
  });

  test('masters with a scale are as large as they really are, or a picture of that where the scale is a very different one', () => {
    const plan = done(createDrawing(), edit.setPageLook(createDrawing(), undefined, 0, { scale: 48 })), shape = { ...two.pages[0]!.shapes[0]!, cells: { ...two.pages[0]!.shapes[0]!.cells, Width: { value: 36 }, Height: { value: 48 } } };
    const stencil: VisioDocument = { ...two, masters: [{ id: '7', name: 'Door', sheet: plan.pages[0]!.sheet, shapes: [shape] }] }, on = (scale: number): number[] => { const page = done(createDrawing(), edit.setPageLook(createDrawing(), undefined, 0, { scale })); return frame(done(page, edit.dropMasters(page, P, [{ master: '7', in: stencil, at: [300, 300] }])), 0).slice(2); };
    expect([on(48), on(24), on(1)]).toEqual([[54, 72], [108, 144], [54, 72]]);
  });

  test('a wall comes as long and as thick as it is to be, and a line as long', async () => {
    const stencil = (await import('../stencils/floor-plan.ts')).default, wall = stencil.masters.find(({ name }) => name === 'Outer wall')!.id, start = createDrawing();
    const drop = (size: object): number[] => { const made = done(start, edit.dropMasters(start, P, [{ master: wall, in: stencil, at: [300, 300], ...size }])); return frame(made, 0); };
    expect([drop({}), drop({ width: 90, height: 6 })]).toEqual([[210, 294, 180, 12], [255, 297, 90, 6]]);
  });
});
