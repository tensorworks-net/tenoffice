import { describe, expect, it } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { plainText } from '../../core/text/text.ts';
import { createDrawing } from '../create.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import FLOWCHART from '../stencils/flowchart.ts';
import { addComment, addLayer, commentsOn, connectShapes, dataOf, frameOf, layersIn, lookOf, makeContainer, membersOf, moveEnd, replaceShapes, selectShapes, setDatum, setLook, setShapeLayers, settled, sitesOf, viewAt, holdOf, dropMasters } from './index.ts';

const P: Path = ['pages', 0], at = (i: number): Path => [...P, 'shapes', i], done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, settled(drawing, change).ops);
const two = (): VisioDocument => createDrawing({ pages: [{ shapes: [{ name: 'a', x: 40, y: 60, width: 100, height: 60, text: 'Order', look: { fill: { type: 'solid', color: { rgb: 'CC2222' } } } }, { name: 'b', x: 300, y: 60, width: 80, height: 40, text: 'Next' }] }] });
const view = (drawing: VisioDocument, i: number) => viewAt(drawing, at(i))!, frame = (drawing: VisioDocument, i: number) => { const { x, y, width, height } = frameOf(view(drawing, i), sizeOf(drawing, drawing.pages[0]!)); return [x, y, width, height].map(Math.round); };
const DECISION = { master: FLOWCHART.masters.find(({ name }) => name === 'Decision')!.id, in: FLOWCHART };

describe('another shape in place of one', () => {
  it('stands where it did, with its text, number and look', () => {
    for (const by of [{ outline: 'diamond' }, DECISION]) {
      const start = two(), drawing = done(start, replaceShapes(start, selectShapes(at(0)), by)), now = view(drawing, 0);
      expect([now.id, plainText(now.text!), frame(drawing, 0)]).toEqual([start.pages[0]!.shapes[0]!.id, 'Order', [40, 60, 100, 60]]);
      expect(lookOf(now).fill).toEqual({ type: 'solid', color: { rgb: 'CC2222' } });
      expect(now.rows('Geometry1').length).not.toBe(0);
    }
  });

  it('keeps lines that hold on to it, at the nearest point', () => {
    const start = two(), [a, b] = start.pages[0]!.shapes, right = sitesOf(view(start, 0), sizeOf(start, start.pages[0]!)).find(({ side }) => side === 'right')!;
    const lined = done(start, connectShapes(start, P, { shape: a!.id, site: right.key }, { shape: b!.id })), drawing = done(lined, replaceShapes(lined, selectShapes(at(0), at(1)), DECISION));
    const [from, to] = [holdOf(view(drawing, 2), 'Begin')!, holdOf(view(drawing, 2), 'End')!], site = sitesOf(view(drawing, 0), sizeOf(drawing, drawing.pages[0]!)).find(({ key }) => key === from.site)!;
    expect([from.shape, to]).toEqual([a!.id, { shape: b!.id }]);
    expect(site.at.map(Math.round)).toEqual([140, 90]);
    expect([view(drawing, 2).number('BeginX') * 72, view(drawing, 2).number('EndX') * 72].map(Math.round)).toEqual([140, 300]);
  });

  it('keeps data, comments, layers and the container that it is in', () => {
    let drawing = done(two(), setDatum(two(), selectShapes(at(0)), 'Cost', { value: 5 }));
    drawing = done(drawing, addComment(drawing, undefined, at(0), { author: 'Ann', text: 'why?' }));
    drawing = done(drawing, addLayer(drawing, undefined, P, { name: 'Extra' }));
    drawing = done(drawing, setShapeLayers(drawing, selectShapes(at(0)), [layersIn(drawing, P)[0]!.id], 'only'));
    drawing = done(drawing, makeContainer(drawing, selectShapes(at(0)), { title: 'Box' }));
    const i = drawing.pages[0]!.shapes.findIndex(({ name }) => name === 'a'), box = drawing.pages[0]!.shapes.findIndex((_, k) => membersOf(view(drawing, k)).length > 0);
    drawing = done(drawing, replaceShapes(drawing, selectShapes(at(i)), DECISION));
    expect(dataOf(view(drawing, i)).find(({ key }) => key === 'Cost')).toMatchObject({ value: 5 });
    expect(commentsOn(drawing)).toHaveLength(1);
    expect(view(drawing, i).string('LayerMember')).toBe(layersIn(drawing, P)[0]!.id);
    expect(membersOf(view(drawing, box)).map(({ id }) => id)).toEqual([view(drawing, i).id]);
  });

  it('goes from one master to another, with what was done by hand', () => {
    const master = FLOWCHART.masters.find(({ name }) => name === 'Process')!.id, start = createDrawing(), placed = done(start, dropMasters(start, P, [{ master, in: FLOWCHART, at: [200, 200] }]));
    const red = done(placed, setLook(placed, selectShapes(at(0)), { line: { fill: { type: 'solid', color: { rgb: 'AA0000' } } } })), drawing = done(red, replaceShapes(red, selectShapes(at(0)), DECISION));
    expect([drawing.masters.find(({ id }) => id === view(drawing, 0).shape!.master)?.name, lookOf(view(drawing, 0)).line?.color]).toEqual(['Decision', { rgb: 'AA0000' }]);
    expect(lookOf(view(drawing, 0)).fill).toEqual(lookOf(view(placed, 0)).fill);
  });

  it('lets lines be', () => {
    const start = two(), [a, b] = start.pages[0]!.shapes, lined = done(start, connectShapes(start, P, { shape: a!.id }, { shape: b!.id }));
    expect(replaceShapes(lined, selectShapes(at(2)), { outline: 'diamond' }).ops).toEqual([]);
    expect(moveEnd(lined, at(2), 'End', [10, 10]).ops).not.toEqual([]);
  });
});
