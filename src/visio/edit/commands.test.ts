import { describe, expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { select, typeText } from '../../core/text/edit/index.ts';
import { plainText } from '../../core/text/text.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import { fillOf } from '../layout/fills.ts';
import { measuring, sizeOf } from '../layout/index.ts';
import type { VisioDocument, VisioField } from '../model.ts';
import * as edit from './index.ts';

const measure = measuring({ fonts: fixedFonts() }), P: Path = ['pages', 0], at = (i: number): Path => ['pages', 0, 'shapes', i], pick = (...indexes: number[]) => edit.selectShapes(...indexes.map(at));
const done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, edit.settled(drawing, change, measure).ops), view = (drawing: VisioDocument, i = 0) => edit.viewAt(drawing, at(i))!;
const start = createDrawing({ pages: [{ width: 600, height: 400, shapes: [{ x: 72, y: 72, width: 144, height: 72, text: 'Pump one' }, { x: 300, y: 200, width: 72, height: 72 }] }] }), ids = start.pages[0]!.shapes.map(({ id }) => id);

describe('cells', () => {
  test('a formula is worked out, and again whenever what it reads changes', () => {
    const made = done(start, edit.setCell(start, undefined, at(1), 'Height', { formula: `Sheet.${ids[0]}!Width/2` }));
    expect(made.pages[0]!.shapes[1]!.cells['Height']).toEqual({ value: 1, formula: `Sheet.${ids[0]}!Width/2` });
    const wider = done(made, edit.resizeShapes(made, pick(0), 'e', [144, 0]));
    expect(wider.pages[0]!.shapes[1]!.cells['Height']!.value).toBe(2);
    expect(view(wider, 1).number('LocPinY')).toBe(1);
  });

  test('shape data dates retain milliseconds and reject an impossible year', () => {
    const made = done(start, edit.setDatum(start, pick(0), 'Due', { type: 'date', value: 46308 + 86399.999 / 86400 }));
    expect(made.pages[0]!.shapes[0]!.sections['Property']!.rows['Due']!.cells['Value']?.value).toBe('2026-10-13T23:59:59.999');
    expect(() => edit.setDatum(start, pick(0), 'Due', { type: 'date', value: 1e99 })).toThrow(RangeError);
  });

  test('one that a file has without its value is left so, until what it reads changes', () => {
    const bare = applyAll(start, [{ path: [...at(1), 'cells', 'TxtWidth'], set: { formula: 'Height*2' } }]), cell = (drawing: VisioDocument) => drawing.pages[0]!.shapes[1]!.cells['TxtWidth'];
    expect(cell(done(bare, edit.setLook(bare, pick(1), { line: { width: 3 } })))).toEqual({ formula: 'Height*2' });
    expect(cell(done(bare, edit.resizeShapes(bare, pick(1), 's', [0, 72])))).toEqual({ value: 4, formula: 'Height*2' });
  });

  test('of rows and of the page, by name', () => {
    const made = done(done(start, edit.setCell(start, undefined, at(0), 'User.Rate', 5)), edit.setCell(start, undefined, P, 'PageWidth', 20));
    expect(view(made).number(edit.cellNamed('User.Rate'))).toBe(5);
    expect(sizeOf(made, made.pages[0]!).width).toBe(1440);
    expect(edit.cellsOf(view(made)).find(({ place }) => place.key === edit.cellNamed('User.Rate').key)).toMatchObject({ value: 5, own: true });
  });

  test('what is no formula or no cell is refused', () => {
    expect(() => edit.setCell(start, undefined, at(0), 'Width', { formula: 'Height*' })).toThrow(RangeError);
    expect(() => edit.setCell(start, undefined, at(0), '1+1', 3)).toThrow(RangeError);
    expect([edit.formulaProblem('Height*2'), edit.formulaProblem('IF(')]).toEqual([undefined, expect.any(String)]);
  });
});

describe('what people keep in shapes', () => {
  test('data, with a label and a type', () => {
    const made = done(start, edit.setDatum(start, pick(0, 1), 'Cost', { value: 12, label: 'Cost each', type: 'currency' }));
    expect(edit.dataOf(view(made, 1))).toEqual([{ key: 'Cost', label: 'Cost each', type: 'currency', value: 12 }]);
    expect(edit.dataOf(view(done(made, edit.removeDatum(made, pick(1), 'Cost')), 1))).toEqual([]);
    expect(() => edit.setDatum(start, pick(0), 'a b', {})).toThrow(RangeError);
  });

  test('links, but none that run something', () => {
    const made = done(start, edit.setShapeLink(start, pick(0), { url: 'https://example.com/a', description: 'More' }));
    expect(edit.linksOf(view(made))).toEqual([{ url: 'https://example.com/a', description: 'More' }]);
    expect(edit.linksOf(view(done(made, edit.setShapeLink(made, pick(0), null))))).toEqual([]);
    expect(() => edit.setShapeLink(start, pick(0), { url: 'javascript:alert(1)' })).toThrow(RangeError);
  });

  test('a layer lock blocks editing and joining a layer without changing individual protection cells', async () => {
    const added = edit.addLayer(start, undefined, P, { name: 'Pipes' }), first = done(start, added);
    const both = done(first, edit.addLayer(first, undefined, P, { name: 'Flow' }));
    const member = done(both, edit.setShapeLayers(both, pick(0), [added.id, '1']));
    const locked = done(member, edit.setLayer(member, undefined, P, added.id, { locked: true }));
    for (const doc of [locked, await read(await write(locked)), await read(await write(locked, 'vdx'))]) {
      expect(edit.locksOf(view(doc))).toEqual(edit.locksOf(view(member)));
      expect(edit.moveShapes(doc, pick(0), [20, 0]).ops).toEqual([]);
      expect(edit.deleteShapes(doc, pick(0)).ops).toEqual([]);
      expect(edit.reorderShapes(doc, pick(0), 'front').ops).toEqual([]);
      expect(edit.setLook(doc, pick(0), { line: { width: 8 } }).ops).toEqual([]);
      expect(edit.setShapeLayers(doc, pick(0), []).ops).toEqual([]);
      expect(edit.setShapeLayers(doc, pick(1), [added.id]).ops).toEqual([]);
      expect(edit.openText(doc, at(0))).toBeUndefined();
      const unlocked = done(doc, edit.setLayer(doc, undefined, P, added.id, { locked: false }));
      expect(edit.moveShapes(unlocked, pick(0), [20, 0]).ops.length).toBeGreaterThan(0);
    }
  });

  test('layer colors retain palette indices and formulas across transparency changes', async () => {
    const first = done(start, edit.addLayer(start, undefined, P, { name: 'Pipes', color: 4 }));
    const both = done(first, edit.addLayer(first, undefined, P, { name: 'New', color: '#0000ff', transparency: 0.5 }));
    const formula = done(both, edit.setCell(both, undefined, P, 'Layers.Color[2]', { formula: 'RGB(0,0,255)' }));
    const blue = done(formula, edit.setLayer(formula, undefined, P, '0', { transparency: 0.4 }));
    const changed = done(blue, edit.setLayer(blue, undefined, P, '1', { transparency: 0.1 }));
    const assigned = done(changed, edit.setShapeLayers(changed, pick(0), ['1', '0', '1']));
    for (const doc of [assigned, await read(await write(assigned)), await read(await write(assigned, 'vdx'))]) {
      expect(view(doc).string('LayerMember')).toBe('1;0');
      const rows = doc.pages[0]!.sheet.sections['Layer']!.rows;
      expect(rows['0']!.cells['Color']?.value).toBe(4);
      expect(rows['1']!.cells['Color']?.formula).toBe('RGB(0,0,255)');
      expect(edit.layersIn(doc, P).map(({ color, transparency }) => [color?.toLowerCase(), transparency])).toEqual([['#0000ff', 0.4], ['#0000ff', 0.1]]);
    }
    expect(() => edit.setLayer(assigned, undefined, P, '0', { transparency: Number.NaN })).toThrow(RangeError);
  });

  test('a guarded layer rejects the complete change and keeps the original cells', () => {
    const first = done(start, edit.addLayer(start, undefined, P, { name: 'Pipes', color: 4 }));
    for (const [cell, formula] of [['Color', 'GUARD(RGB(0,0,255))'], ['ColorTrans', 'GUARD(0%)']] as const) {
      const guarded = done(first, edit.setCell(first, undefined, P, `Layers.${cell}[1]`, { formula }));
      expect(edit.setLayer(guarded, undefined, P, '0', { color: '#c00000', transparency: 0.4 }).ops).toEqual([]);
    }
  });

  test('layers, with shapes on several', () => {
    const one = edit.addLayer(start, undefined, P, { name: 'Pipes', color: '#ff0000' }), first = done(start, one), other = edit.addLayer(first, undefined, P, { name: 'Wires', visible: false }), both = done(first, other);
    const made = done(both, edit.setShapeLayers(both, pick(0), [one.id, other.id]));
    expect(edit.layersIn(made, P)).toMatchObject([{ name: 'Pipes', color: '#ff0000', visible: true }, { name: 'Wires', visible: false }]);
    const less = done(made, edit.removeLayer(made, undefined, P, one.id));
    expect([edit.layersIn(less, P).length, view(less).string('LayerMember')]).toEqual([1, other.id]);
  });
});

describe('looks', () => {
  test('fills, lines and shadows, and back to what the style says', () => {
    const made = done(start, edit.setLook(start, pick(0), { fill: { type: 'gradient', angle: 90, stops: [{ at: 0, color: { rgb: 'FF0000' } }, { at: 1, color: { rgb: '0000FF', alpha: 0.5 } as never }] }, line: { width: 4, dash: 'dot' }, shadow: { dx: 3, dy: 4, color: { rgb: '000000' } } }));
    expect(fillOf(view(made))).toMatchObject({ type: 'gradient', angle: 90, stops: [{ at: 0 }, { at: 1 }] });
    expect([view(made).number('LineWeight') * 72, view(made).number('LinePattern'), view(made).number('ShapeShdwOffsetY') * 72].map((value) => Math.round(value * 1e6) / 1e6)).toEqual([4, 3, -4]);
    const clear = done(made, edit.clearLook(made, pick(0)));
    expect([fillOf(view(clear)), clear.pages[0]!.shapes[0]!.cells['LineWeight']]).toEqual([fillOf(view(start)), undefined]);
  });

  test('nothing is changed on what is locked', () => {
    const locked = done(start, edit.lockShapes(start, pick(0), ['format'], true));
    expect(edit.setLook(locked, pick(0), { rounding: 9 }).ops).toEqual([]);
  });

  test('a part that is to stand out from its group keeps its colors, unless it is picked itself', () => {
    const inner = (i: number): Path => [...at(0), 'shapes', i], group = done(start, edit.groupShapes(start, pick(0, 1))), apart = done(group, edit.setCell(group, undefined, inner(1), 'LockFromGroupFormat', '1'));
    const RED = { rgb: 'FF0000' }, fills = (drawing: VisioDocument): unknown[] => [0, 1].map((i) => fillOf(edit.viewAt(drawing, inner(i))!)), before = fills(apart);
    expect(fills(done(apart, edit.setLook(apart, pick(0), { fill: { type: 'solid', color: RED } })))).toEqual([expect.objectContaining({ type: 'solid' }), before[1]]);
    expect(fills(done(apart, edit.setLook(apart, edit.selectShapes(inner(1)), { fill: { type: 'solid', color: RED } })))[1]).not.toEqual(before[1]);
    const text = done(apart, edit.setTextLook(apart, pick(0), { character: { size: 20, color: RED } })), looks = [0, 1].map((i) => edit.textLookOf(edit.viewAt(text, inner(i))!).character);
    expect(looks.map(({ size }) => Math.round(size!))).toEqual([20, 20]);
    expect(looks[1]!.color).not.toEqual(looks[0]!.color);
  });
});

describe('texts', () => {
  test('are written in place, and look as the shape says', () => {
    const open = edit.openText(start, at(0))!, changed = done(start, typeText(applyAll(start, open.ops), open.selection, '!'));
    expect(plainText(view(changed).text!)).toBe('Pump one!');
    expect(edit.openText(done(start, edit.lockShapes(start, pick(0), ['text'], true)), at(0))).toBeUndefined();
    const empty = edit.openText(start, at(1))!, written = done(start, { ops: [...empty.ops, ...typeText(applyAll(start, empty.ops), empty.selection, 'new').ops], selection: undefined });
    expect(plainText(view(written, 1).text!)).toBe('new');
  });

  test('some letters, and then all of them', () => {
    const text = [...at(0), 'text'], bold = done(start, edit.formatText(start, select(text, 0, 4), { bold: true, size: 20 }));
    expect([edit.formattingOf(bold, select(text, 1, 2)).character.props.bold, edit.formattingOf(bold, select(text, 6, 7)).character.props.bold]).toEqual([true, false]);
    const all = done(bold, edit.setTextLook(bold, pick(0), { character: { size: 9, bold: false }, paragraph: { align: 'end' }, body: { anchor: 'bottom' } }));
    expect(edit.formattingOf(all, select(text, 0, 8)).character.props).toMatchObject({ size: 9, bold: false });
    expect(edit.textLookOf(view(all))).toMatchObject({ paragraph: { align: 'end' }, body: { anchor: 'bottom' } });
  });

  test('a field goes on saying what is so', () => {
    const text = [...at(0), 'text'], made = done(start, edit.insertField(start, select(text, 0, 0), edit.FIELDS.width, '0.0 u')), shown = (drawing: VisioDocument) => (view(drawing).text!.blocks[0] as unknown as { content: { embed?: VisioField }[] }).content[0]!.embed!.text;
    expect(shown(made)).toMatch(/^2\.0/);
    expect(shown(done(made, edit.resizeShapes(made, pick(0), 'e', [72, 0])))).toMatch(/^3\.0/);
  });

  test('the label of a line is as large as its text', () => {
    const line = (text: string) => { const made = done(start, edit.connectShapes(start, P, { shape: ids[0]! }, { shape: ids[1]! }, { text })); return view(made, 2).number('TxtWidth'); };
    expect(line('a much longer label than that')).toBeGreaterThan(line('no') * 1.5);
  });
});

describe('pages', () => {
  const second = edit.addPage(start, undefined), twice = done(start, second);

  test('new ones are like the one before, with a name of their own', () => {
    expect([second.index, twice.pages.map(({ name }) => name), sizeOf(twice, twice.pages[1]!).width]).toEqual([1, ['Page-1', 'Page-2'], 600]);
    expect(done(start, edit.duplicatePage(start, undefined, 0)).pages.map(({ name, shapes }) => [name, shapes.length])).toEqual([['Page-1', 2], ['Page-2', 2]]);
    const named = done(twice, edit.renamePage(twice, undefined, 1, 'Plan'));
    expect(named.pages[1]!.universalName ?? named.pages[1]!.name).toBe('Plan');
    expect(done(named, edit.renamePage(named, undefined, 1, 'Plan A')).pages[1]).toMatchObject({ name: 'Plan A', universalName: 'Plan' });
    expect(edit.renamePage(twice, undefined, 1, 'Page-1').ops).toEqual([]); // that one is taken
    expect(done(twice, edit.movePage(twice, undefined, 1, 0)).pages.map(({ name }) => name)).toEqual(['Page-2', 'Page-1']);
  });

  test('one is always left', () => {
    expect(edit.deletePages(start, undefined, [0]).ops).toEqual([]);
    expect(done(twice, edit.deletePages(twice, undefined, [0])).pages.map(({ name }) => name)).toEqual(['Page-2']);
  });

  test('shapes keep their distance from the top when a page grows', () => {
    const taller = done(start, edit.setPageLook(start, undefined, 0, { height: 800 })), size = sizeOf(taller, taller.pages[0]!);
    expect([size.height, edit.frameOf(view(taller), size).y].map(Math.round)).toEqual([800, 72]);
    const fitted = done(start, edit.fitPage(start, undefined, 0, 10)), paper = sizeOf(fitted, fitted.pages[0]!), { x, y } = edit.frameOf(view(fitted), paper);
    expect([paper.width, paper.height, x, y].map(Math.round)).toEqual([320, 220, 10, 10]);
  });

  test('a scale makes things as large as they are, and no smaller on paper', () => {
    const plan = done(start, edit.setPageLook(start, undefined, 0, { scale: 100 })), size = sizeOf(plan, plan.pages[0]!), made = done(plan, edit.insertShapes(plan, P, [{ x: 0, y: 0, width: 72, height: 36 }]));
    expect([size.width, size.scale, Math.round(view(made, 2).number('Width'))]).toEqual([expect.closeTo(600), 0.72, 100]);
  });

  test('what lies behind goes with its page', () => {
    const behind = edit.addPage(start, undefined, { background: true }), made = done(start, behind), { id } = made.pages[behind.index]!, set = done(made, edit.setBackground(made, undefined, 0, id));
    expect(set.pages[0]!.behind).toBe(id);
    expect(done(set, edit.deletePages(set, undefined, [behind.index])).pages[0]!.behind).toBeUndefined();
    expect(() => edit.setBackground(set, undefined, behind.index, id)).toThrow(RangeError);
  });
});

test('what is wrong is said, and put right the same way for all', () => {
  const [page] = start.pages, [shape] = page!.shapes, broken: VisioDocument = { ...start, pages: [{ ...page!, behind: '77', shapes: [shape!, shape!, { ...shape!, id: '9', type: 'group', shapes: [] }], connects: [{ from: '5555', to: shape!.id }] }, page!] };
  const faults = [...edit.validate(broken)];
  for (const part of ['two pages have the id', 'no background', 'two shapes have the id', 'is empty', 'is not there']) expect(faults.some((fault) => fault.includes(part)), part).toBe(true);
  const mended = applyAll(broken, edit.repair(broken));
  expect([[...edit.validate(mended)], edit.repair(mended)]).toEqual([[], []]);
  expect(edit.repair(start)).toEqual([]);
});

test('two people at once, and one who takes it back', () => {
  const ann = edit.editDrawing(start, { client: 1 }), bob = edit.editDrawing(start, { client: 2 });
  ann.apply(edit.settled(ann.document, edit.moveShapes(ann.document, pick(0), [10, 0])).ops);
  bob.apply(edit.settled(bob.document, edit.setDatum(bob.document, pick(0), 'Cost', { value: 3 })).ops);
  const [fromAnn, fromBob] = [ann.changes(), bob.changes()];
  ann.merge(fromBob);
  bob.merge(fromAnn);
  expect(ann.document).toEqual(bob.document);
  expect([Math.round(edit.frameOf(view(ann.document), sizeOf(start, start.pages[0]!)).x), edit.dataOf(view(ann.document)).length]).toEqual([82, 1]);
  ann.undo();
  expect([Math.round(edit.frameOf(view(ann.document), sizeOf(start, start.pages[0]!)).x), edit.dataOf(view(ann.document)).length]).toEqual([72, 1]);
});
