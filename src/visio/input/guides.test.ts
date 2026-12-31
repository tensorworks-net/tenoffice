import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { createDrawing } from '../create.ts';
import { addGuide, addLayer, frameOf, moveGuide, selectShapes, setShapeLayers, settled, viewAt } from '../edit/index.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { Person } from './testing.ts';

const page = ['pages', 0], path = (index: number) => [...page, 'shapes', index], env = { fonts: fixedFonts() };
const position = (drawing: VisioDocument) => {
  const view = viewAt(drawing, path(2))!, { x, y } = frameOf(view, sizeOf(drawing, drawing.pages[0]!));
  return [Math.round(x), Math.round(y)];
};

function plan(): VisioDocument {
  const start = createDrawing({ pages: [{ width: 792, height: 612, shapes: [{ x: 72, y: 72, width: 144, height: 72 }] }] });
  const one = applyAll(start, addGuide(start, page, 'horizontal', [300, 216]).ops);
  return applyAll(one, addGuide(one, page, 'vertical', [360, 150]).ops);
}

test('a shape dropped at two guides keeps both contacts in XML and can be freed one axis at a time', async () => {
  const me = new Person(plan(), env, { snap: () => ({}) });
  me.drag([[144, 108], [286, 179]]);
  const dropped = me.drawing, [vertical, horizontal, from] = dropped.pages[0]!.shapes.map(({ id }) => id);
  expect(position(dropped)).toEqual([216, 144]);
  for (const drawing of [dropped, await read(await write(dropped)), await read(await write(dropped, 'vdx'))]) {
    expect(drawing.pages[0]!.connects).toEqual([
      { from, fromCell: 'AlignRight', fromPart: 3, to: vertical, toCell: 'Angle', toPart: 4 },
      { from, fromCell: 'AlignBottom', fromPart: 4, to: horizontal, toCell: 'Angle', toPart: 4 },
    ]);
    const cells = drawing.pages[0]!.shapes[2]!.cells;
    expect(cells['AlignRight']?.formula).toContain(`INTERSECTX(Sheet.${vertical}!PinX,Sheet.${vertical}!PinY,Sheet.${vertical}!Angle,`);
    expect(cells['AlignBottom']?.formula).toContain(`INTERSECTY(Sheet.${horizontal}!PinX,Sheet.${horizontal}!PinY,Sheet.${horizontal}!Angle,`);
    expect(cells['AlignMiddle']?.formula).toBe('_MARKER(1)');
    const moved = applyAll(drawing, settled(drawing, moveGuide(drawing, path(0), [432, 120])).ops);
    expect(position(moved)).toEqual([288, 144]);
    const next = new Person(moved, env, { snap: () => ({}) });
    next.drag([[360, 180], [300, 180]]);
    expect(position(next.drawing)).toEqual([228, 144]);
    expect(next.drawing.pages[0]!.connects?.map((one) => one.fromCell)).toEqual(['AlignBottom']);
    next.done(moveGuide(next.drawing, path(1), [360, 252]));
    expect(position(next.drawing)).toEqual([228, 180]);
  }
  me.editor.undo();
  expect(position(me.drawing)).toEqual([72, 72]);
  expect(me.drawing.pages[0]!.connects ?? []).toEqual([]);
});

test('snap alone, guide-layer glue disabled, and Alt-drag each remain independent', () => {
  const start = plan(), justSnap = { ...start, settings: { ...start.settings, extra: '<vis:GlueSettings>8</vis:GlueSettings>' } };
  const layer = addLayer(start, undefined, page, { name: 'No glue', glue: false }), made = applyAll(start, layer.ops);
  const layered = applyAll(made, setShapeLayers(made, selectShapes(path(0), path(1)), [layer.id]).ops);
  for (const drawing of [justSnap, layered, start]) {
    const me = new Person(drawing, env, { snap: () => ({}) });
    me.drag([[144, 108], [286, 179]], { altKey: drawing === start });
    expect(position(me.drawing)).toEqual(drawing === start ? [214, 143] : [216, 144]);
    expect(me.drawing.pages[0]!.connects ?? []).toEqual([]);
  }
});

test('the document may disable guide snapping without hiding guides', () => {
  const start = plan();
  for (const mask of [0, 291, 32772]) {
    const drawing = { ...start, settings: { ...start.settings, extra: `<vis:SnapSettings>${mask}</vis:SnapSettings>` } };
    const me = new Person(drawing, env, { snap: () => ({}) });
    me.drag([[144, 108], [286, 179]]);
    expect(position(me.drawing)).toEqual([214, 143]);
    expect(me.drawing.pages[0]!.connects ?? []).toEqual([]);
  }
});

test('a guide never overwrites a shape’s own alignment formulas', () => {
  const start = plan(), first = start.pages[0]!, [vertical, horizontal, shape] = first.shapes;
  const own = { value: 2, formula: 'Width' };
  const shapes = [vertical!, horizontal!, { ...shape!, cells: { ...shape!.cells, AlignRight: own, AlignCenter: own } }];
  const me = new Person({ ...start, pages: [{ ...first, shapes }] }, env, { snap: () => ({}) });
  me.drag([[144, 108], [286, 179]]);
  expect(me.drawing.pages[0]!.connects?.map((link) => link.fromCell)).toEqual(['AlignBottom']);
  expect(me.drawing.pages[0]!.shapes[2]!.cells).toMatchObject({ AlignRight: own, AlignCenter: own });
});
