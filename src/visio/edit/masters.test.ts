import { describe, expect, it } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { plainText } from '../../core/text/text.ts';
import { newPage } from '../blank.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import type { Master, VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import FLOWCHART from '../stencils/flowchart.ts';
import { cellsOf, drawingOf, PLACED, shapeOf } from '../testing.ts';
import { applyLook, copyLook, copyShapes, deleteMasters, dropMasters, frameOf, lookOf, makeMaster, mastersInUse, pasteShapes, renameMaster, selectShapes, setLook, settled, stencilOf, viewAt } from './index.ts';

const P: Path = ['pages', 0], at = (i: number): Path => [...P, 'shapes', i], done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, settled(drawing, change).ops);
const RED = { rgb: 'CC2222' }, two = (): VisioDocument => createDrawing({ pages: [{ shapes: [{ name: 'a', x: 40, y: 60, width: 100, height: 60, text: 'Order', look: { fill: { type: 'solid', color: RED } } }, { name: 'b', x: 300, y: 80, width: 80, height: 40 }], lines: [{ from: 'a', to: 'b', route: 'corners' }] }] });
const view = (drawing: VisioDocument, i: number) => viewAt(drawing, at(i))!, frame = (drawing: VisioDocument, i: number) => { const { x, y, width, height } = frameOf(view(drawing, i), sizeOf(drawing, drawing.pages[0]!)); return [x, y, width, height].map(Math.round); };

describe('masters', () => {
  it('are made of a shape, and dropped again as large as it was', () => {
    const start = two(), made = makeMaster(start, selectShapes(at(0)), { name: 'Order', words: 'buy' }), drawing = done(start, made), [master] = drawing.masters;
    expect([master!.name, master!.id, Math.round(sizeOf(drawing, master!).width), drawing.pages[0]!.shapes.length]).toEqual(['Order', made.id, 100, 3]);
    const dropped = done(drawing, dropMasters(drawing, P, [{ master: made.id!, at: [400, 300] }]));
    expect([frame(dropped, 3), plainText(view(dropped, 3).text!), lookOf(view(dropped, 3)).fill]).toEqual([[350, 270, 100, 60], 'Order', { type: 'solid', color: RED }]);
  });

  it('are made of several shapes, which come as a group with the line between them', () => {
    const start = two(), made = makeMaster(start, selectShapes(at(0), at(1), at(2))), drawing = done(start, made), dropped = done(drawing, dropMasters(drawing, P, [{ master: made.id!, at: [400, 300] }])), group = view(dropped, 3);
    expect([group.type, group.shapes.length, frame(dropped, 3)]).toEqual(['group', 3, [230, 270, 340, 60]]);
    const line = group.shapes[2]!, [from, to] = [line.number('BeginX'), line.number('EndX')].map((x) => Math.round(x * 72));
    expect([from, to]).toEqual([100, 260]);
  });

  it('stand by themselves when they are made of copies', () => {
    const start = createDrawing(), decision = FLOWCHART.masters.find(({ name }) => name === 'Decision')!.id, dropped = done(start, dropMasters(start, P, [{ master: decision, in: FLOWCHART, at: [200, 200] }])), drawing = done(dropped, makeMaster(dropped, selectShapes(at(0)), { name: 'Mine' }));
    const [, mine] = drawing.masters;
    expect([mine!.name, mine!.shapes[0]!.master, Object.keys(mine!.shapes[0]!.sections).includes('Geometry1')]).toEqual(['Mine', undefined, true]);
    expect([...mastersInUse(drawing)]).toEqual([drawing.masters[0]!.id]);
  });

  it('get other names, each its own', () => {
    let drawing = done(two(), makeMaster(two(), selectShapes(at(0)), { name: 'One' }));
    drawing = done(drawing, makeMaster(drawing, selectShapes(at(1)), { name: 'One' }));
    expect(drawing.masters.map(({ name }) => name)).toEqual(['One', 'One-2']);
    expect(done(drawing, renameMaster(drawing, undefined, drawing.masters[1]!.id, 'Two')).masters[1]).toMatchObject({ name: 'Two', universalName: 'One-2' });
  });

  it('leave their copies as they look when they go', () => {
    const start = createDrawing(), { masters } = FLOWCHART, wanted = masters.filter(({ shapes }) => shapes.some((shape) => shape.shapes?.length)).slice(0, 2).concat(masters.slice(0, 2));
    const dropped = done(start, dropMasters(start, P, wanted.map(({ id }, i) => ({ master: id, in: FLOWCHART, at: [100 + i * 120, 200] as const })))), red = done(dropped, setLook(dropped, selectShapes(at(0)), { fill: { type: 'solid', color: RED } }));
    const drawing = done(red, deleteMasters(red, undefined, red.masters.map(({ id }) => id)));
    expect(drawing.masters).toEqual([]);
    for (const i of wanted.keys()) { expect(lookOf(view(drawing, i))).toEqual(lookOf(view(red, i))); expect(frame(drawing, i)).toEqual(frame(red, i)); expect(view(drawing, i).shapes.length).toBe(view(red, i).shapes.length); }
  });

  it('leave no formula behind that would be about another shape', () => {
    const start = two(), made = done(start, makeMaster(start, selectShapes(at(0)))), [master] = made.masters, [shape] = master!.shapes, asks = { value: 0.5, formula: 'Sheet.99!Width' };
    const odd: VisioDocument = { ...made, masters: [{ ...master!, shapes: [{ ...shape!, cells: { ...shape!.cells, Rounding: asks } }] }] }, dropped = done(odd, dropMasters(odd, P, [{ master: master!.id, at: [400, 300] }])), drawing = done(dropped, deleteMasters(dropped, undefined, [master!.id]));
    expect(view(drawing, 3).find({ cell: 'Rounding', key: 'Rounding' })?.formula).toBeUndefined();
    expect(view(drawing, 3).number('Rounding')).toBe(view(dropped, 3).number('Rounding'));
  });

  it('are taken elsewhere as a stencil', async () => {
    const made = done(two(), makeMaster(two(), selectShapes(at(0)), { name: 'Order' })), again = await read(await write(stencilOf(made, undefined, 'Mine'), 'vssx')), other = createDrawing(), dropped = done(other, dropMasters(other, P, [{ master: again.masters[0]!.id, in: again, at: [100, 100] }]));
    expect([again.masters.map(({ name }) => name), again.properties.title, lookOf(view(dropped, 0)).fill]).toEqual([['Order'], 'Mine', { type: 'solid', color: RED }]);
  });
});

describe('masters used as patterns', () => {
  const ink = (id: string, name: string, flags = 4): Master => ({ ...newPage(id, name), attributes: { PatternFlags: String(flags) }, shapes: [shapeOf('1', { ...PLACED, Width: Number(id) })] });
  const shape = shapeOf('1', { ...PLACED, FillPattern: [254, 'GUARD(USE("Fabric"))'], LinePattern: [254, 'USE("Cord")'], BeginArrow: [254, 'USE("Cap")'], EndArrow: [254, 'USE("Cap")'] });
  const cloth = { ...ink('8', 'Fabric'), uniqueId: '{4C1610B4-0006-0000-8E40-00608CF305B2}' };
  const picked = selectShapes(at(0));
  it('travel with copied shapes and master shapes, while unused masters stay behind', async () => {
    const source = drawingOf([shape], { masters: [cloth, ink('9', 'Cord', 1), ink('10', 'Cap', 2), ink('11', 'Unused')] });
    expect([...mastersInUse(source)]).toEqual(['8', '9', '10']);
    const clip = copyShapes(source, picked)!;
    expect(clip.masters.map(({ name }) => name)).toEqual(['Fabric', 'Cord', 'Cap']);
    const made = done(source, makeMaster(source, picked, { name: 'Custom' }));
    const stencil = await read(await write(stencilOf(made, [made.masters.at(-1)!.id]), 'vssx'));
    expect(stencil.masters.map(({ name }) => name).sort()).toEqual(['Cap', 'Cord', 'Custom', 'Fabric']);
  });

  it('do not bind to a different pattern of the same name on paste, or duplicate on a second paste', () => {
    const source = drawingOf([shape], { masters: [cloth] }), target = drawingOf([], { masters: [ink('7', 'FABRIC')] });
    const pasted = done(target, pasteShapes(target, P, source)), twice = done(pasted, pasteShapes(pasted, P, source));
    expect(twice.masters.map(({ name }) => name)).toEqual(['FABRIC', 'Fabric-2']);
    expect(twice.pages[0]!.shapes.map(({ cells }) => cells['FillPattern']?.formula)).toEqual(['GUARD(USE("Fabric-2"))', 'GUARD(USE("Fabric-2"))']);
    expect([...mastersInUse(twice)]).toEqual([twice.masters[1]!.id]);
  });

  it('replace a local reference by the universal name when pasting into a drawing with a namesake', () => {
    const source = drawingOf([shape], { masters: [{ ...cloth, universalName: 'Cloth' }] });
    const target = drawingOf([], { masters: [ink('6', 'Fabric')] }), pasted = done(target, pasteShapes(target, P, source));
    expect(pasted.pages[0]!.shapes[0]!.cells['FillPattern']?.formula).toBe('GUARD(USE("Cloth"))');
    expect([...mastersInUse(pasted)]).toEqual([pasted.masters[1]!.id]);
  });

  it('survive a new line color and the format painter, even in another drawing', () => {
    const source = drawingOf([shape], { masters: [cloth, ink('9', 'Cord', 1)] });
    const colored = done(source, setLook(source, picked, { line: { fill: { type: 'solid', color: RED } } }));
    expect(colored.pages[0]!.shapes[0]!.cells['LinePattern']).toMatchObject({ value: 254, formula: 'USE("Cord")' });
    const other = drawingOf([shapeOf('2')], { masters: [ink('4', 'Fabric')] });
    const painted = done(other, applyLook(other, picked, copyLook(view(colored, 0))));
    const { cells } = painted.pages[0]!.shapes[0]!;
    expect(cells['FillPattern']?.formula).toBe('GUARD(USE("Fabric-2"))');
    expect(cells['LinePattern']?.formula).toBe('USE("Cord")');
    expect(painted.masters.map(({ name }) => name)).toEqual(['Fabric', 'Cord', 'Fabric-2']);
  });

  it('come along when only a style names them and the other drawing already has that style name', () => {
    const styled = shapeOf('1', PLACED, { fillStyle: '14' }), blank = drawingOf([]), style = { id: '14', name: 'Texture', cells: cellsOf({ FillPattern: [254, 'USE("Fabric")'] }), sections: {} };
    const source = drawingOf([styled], { masters: [cloth], styles: [...blank.styles, style] }), clip = copyShapes(source, picked)!;
    expect(clip.masters).toEqual([cloth]);
    const target = drawingOf([], { styles: [...blank.styles, { ...style, cells: cellsOf({ FillPattern: 1 }) }] }), pasted = done(target, pasteShapes(target, P, clip));
    expect(view(pasted, 0).number('FillPattern')).toBe(254);
    expect(pasted.styles.at(-1)!.name).toBe('Texture-2');
    expect(pasted.masters.map(({ name }) => name)).toEqual(['Fabric']);
    const twice = done(pasted, pasteShapes(pasted, P, clip));
    expect(twice.styles).toEqual(pasted.styles);
    expect(view(twice, 1).number('FillPattern')).toBe(254);
  });
});
