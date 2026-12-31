import { describe, expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import type { PathData } from '../../core/paint/scene.ts';
import { encodePng } from '../../core/image/png.ts';
import { createDrawing, type NewDrawingPage, type NewShape } from '../create.ts';
import { holdOf } from '../edit/glue.ts';
import { addLayer, groupShapes, lockShapes, moveShapes, selectShapes, setLayer, setShapeLayers, setTextLook, viewAt } from '../edit/index.ts';
import { read } from '../files.ts';
import { toBoard } from '../board.ts';
import { caretAt } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { applyAll } from '../../core/document/op.ts';
import { settled } from '../edit/settle.ts';
import { CLIP_TYPE, readClip } from './clipboard.ts';
import type { ChartTool } from './drag.ts';
import { guidesOn, holdableAt } from './places.ts';
import { shapesIn } from './selection.ts';
import { Person } from './testing.ts';

const environment = { fonts: fixedFonts() };
const box = (name: string, x: number, y: number, text = ''): NewShape => ({ name, x, y, width: 100, height: 60, outline: 'rect', look: { fill: { type: 'solid', color: { rgb: 'FFEECC' } } }, ...(text && { text }) });
const A = box('a', 100, 100, 'one two three'), B = box('b', 400, 100), LINE = { from: 'a', to: 'b' };
const drawn = (page: NewDrawingPage): VisioDocument => createDrawing({ pages: [{ width: 800, height: 600, ...page }] });
const at = (page: NewDrawingPage, more?: ConstructorParameters<typeof Person>[2]): Person => new Person(drawn(page), environment, more);
const path = (...index: number[]) => ['pages', 0, ...index.flatMap((i) => ['shapes', i])];
const grouped = (drawing: VisioDocument, ...index: number[]): VisioDocument => applyAll(drawing, settled(drawing, groupShapes(drawing, selectShapes(...index.map((i) => path(i))))).ops);
const letter = ({ drawing }: Person, index: number, offset: number): Point => { const { from, to } = caretAt(drawing, { path: [...path(index), 'text'], offset }, environment)!; return [(from[0] + to[0]) / 2 + 0.5, (from[1] + to[1]) / 2]; };
const held = (me: Person, index: number, end: 'Begin' | 'End') => { const hold = holdOf(viewAt(me.shown, path(index))!, end); return hold && [me.drawing.pages[0]!.shapes.findIndex(({ id }) => id === hold.shape), hold.site].filter((one) => one !== undefined).join('.'); };

describe('selecting', () => {
  test('a click takes a shape, with Shift one more, and beside all of them nothing', () => {
    const me = at({ shapes: [A, B] });
    me.click([110, 110]);
    expect(me.selected).toBe('0');
    me.click([450, 130], { shiftKey: true });
    expect(me.selected).toBe('0 1');
    me.click([110, 110], { shiftKey: true });
    expect(me.selected).toBe('1');
    me.click([300, 400]);
    expect(me.selected).toBe('');
  });

  test('on a board a shape without a fill is taken by its inside as well, the smaller one of two', () => {
    const board = toBoard(createDrawing({ pages: [{ shapes: [{ ...A, look: { fill: { type: 'none' } }, text: '', width: 300, height: 300 }, { ...B, x: 150, y: 150, look: { fill: { type: 'none' } } }] }] })), person = new Person(board, environment);
    person.click([350, 350]);
    expect(shapesIn(person.selection).shapes.map(({ path }) => path[3])).toEqual([0]);
    person.click([200, 180]);
    expect(shapesIn(person.selection).shapes.map(({ path }) => path[3])).toEqual([1]);
    person.click([50, 50]);
    expect(shapesIn(person.selection).shapes).toEqual([]);
  });
  test('a rectangle takes what is whole in it', () => {
    const me = at({ shapes: [A, B] });
    const release = me.hold([[80, 80], [420, 200]]);
    release();
    expect(me.selected).toBe('0');
    me.drag([[380, 80], [560, 220]], { shiftKey: true });
    expect(me.selected).toBe('0 1');
  });

  test('a group is taken as one, a second click goes into it, and Escape out again', () => {
    const me = new Person(grouped(drawn({ shapes: [A, B, box('c', 100, 300)] }), 0, 1), environment), last = me.drawing.pages[0]!.shapes.findIndex(({ type }) => type === 'group');
    me.click([110, 110]);
    expect(me.selected).toBe(`${last}`);
    me.click([110, 110]);
    expect(me.selected).toBe(`${last}.0`);
    me.click([450, 130]);
    expect(me.selected).toBe(`${last}.1`);
    me.press({ does: 'escape' });
    expect(me.selected).toBe(`${last}`);
    me.press({ does: 'escape' });
    expect(me.selected).toBe('');
  });

  test('the keys go from one to the next, take all of them, move and delete', () => {
    const me = at({ shapes: [A, B] });
    expect(me.press({ does: 'tab', back: false })).toBe(false);
    me.press({ does: 'all' });
    expect(me.selected).toBe('0 1');
    me.click([110, 110]);
    me.press({ does: 'tab', back: false });
    expect(me.selected).toBe('1');
    me.press({ does: 'move', to: 'right', extend: false });
    me.press({ does: 'move', to: 'down', extend: true });
    expect(me.frame(1)).toEqual([401, 110, 100, 60]);
    me.press({ does: 'delete', back: true });
    expect(me.count).toBe(1);
  });

  test('Tab follows page order across gaps, wraps, and leaves a nested selection by its group', () => {
    const base = drawn({ shapes: [A, B, box('c', 150, 300), box('d', 300, 300), box('e', 400, 300)] }), page = base.pages[0]!;
    const shapes = page.shapes.map((shape, i) => i === 1 ? { ...shape, deleted: true as const }
      : i === 2 ? { ...shape, type: 'group' as const, shapes: [{ ...shape, id: '72' }] }
      : i === 3 ? { ...shape, cells: { ...shape.cells, LockSelect: { value: 1 } } } : shape);
    const me = new Person({ ...base, pages: [{ ...page, shapes }] }, environment);
    me.editor.selection = selectShapes(path(2, 0));
    for (const [back, result] of [[false, '4'], [false, '0'], [true, '4'], [true, '2'], [true, '0']] as const) {
      me.press({ does: 'tab', back });
      expect(me.selected).toBe(result);
    }
    me.press({ does: 'all' });
    expect(me.selected).toBe('0 2 4');
  });

  test('locked layers let clicks reach shapes behind them and stay out of marquee and keyboard selection', () => {
    const drawing = drawn({ shapes: [A, box('cover', 100, 100), B] }), layer = addLayer(drawing, undefined, path(), { name: 'Background' });
    const withLayer = applyAll(drawing, layer.ops), members = applyAll(withLayer, setShapeLayers(withLayer, selectShapes(path(1), path(2)), [layer.id]).ops);
    const locked = applyAll(members, setLayer(members, undefined, path(), layer.id, { locked: true }).ops);
    const me = new Person(locked, environment);
    me.click([110, 110]);
    expect(me.selected).toBe('0');
    me.click([410, 110]);
    expect(me.selected).toBe('');
    me.drag([[80, 80], [560, 220]]);
    expect(me.selected).toBe('0');
    me.press({ does: 'all' });
    expect(me.selected).toBe('0');
    me.other((before) => setLayer(before, undefined, path(), layer.id, { locked: false }));
    me.press({ does: 'all' });
    expect(me.selected).toBe('0 1 2');
  });

  test('what is locked against it is not selected', () => {
    const drawing = drawn({ shapes: [A] }), me = new Person(applyAll(drawing, lockShapes(drawing, selectShapes(path(0)), ['select'], true).ops), environment);
    me.click([110, 110]);
    expect(me.selected).toBe('');
  });
});

describe('dragging', () => {
  test('a shape goes along, with its line, and the drawing is as before until it is let go', () => {
    const me = at({ shapes: [A, B], lines: [LINE] }), before = me.drawing;
    const release = me.hold([[110, 110], [120, 130], [130, 210]]);
    expect([me.frame(0), me.drawing === before]).toEqual([[120, 200, 100, 60], true]);
    const [x, y] = me.ends(2);
    expect(x! >= 120 && x! <= 220 && y! >= 200 && y! <= 260).toBe(true);
    release();
    expect(me.frame(0)).toEqual([120, 200, 100, 60]);
  });

  test('with Shift it goes straight, with Ctrl a copy does', () => {
    const me = at({ shapes: [A] });
    me.drag([[110, 110], [120, 180]], { shiftKey: true });
    expect(me.frame(0)).toEqual([100, 170, 100, 60]);
    me.click([110, 180], { ctrlKey: true });
    expect(me.selected).toBe('');
    me.drag([[110, 180], [310, 180]], { ctrlKey: true });
    expect([me.count, me.frame(0), me.frame(1), me.selected]).toEqual([2, [100, 170, 100, 60], [300, 170, 100, 60], '1']);
  });

  test('it is aligned with others that are near, not with Alt', () => {
    const me = at({ shapes: [A, B] }, { snap: () => ({}) });
    me.drag([[110, 110], [150, 113]]);
    expect(me.frame(0)).toEqual([140, 100, 100, 60]);
    me.drag([[150, 110], [150, 113]], { altKey: true });
    expect(me.frame(0)).toEqual([140, 103, 100, 60]);
  });

  test('a layer with Snap off cannot be used to align other shapes but can still snap to them', () => {
    const drawing = drawn({ shapes: [A, B] }), layer = addLayer(drawing, undefined, path(), { name: 'Revisions', snap: false });
    const page = applyAll(drawing, layer.ops), members = applyAll(page, setShapeLayers(page, selectShapes(path(1)), [layer.id]).ops);
    const me = new Person(members, environment, { snap: () => ({}) });
    me.drag([[110, 110], [150, 113]]);
    expect(me.frame(0)).toEqual([140, 103, 100, 60]);
    me.drag([[410, 110], [430, 111]]);
    expect(me.frame(1)).toEqual([420, 103, 100, 60]);
    me.other((before) => setLayer(before, undefined, path(), layer.id, { snap: true }));
    me.drag([[150, 113], [170, 110]]);
    expect(me.frame(0)).toEqual([160, 103, 100, 60]);
  });

  test('a corner makes it larger, the handle beyond a corner turns it', () => {
    const me = at({ shapes: [A] });
    me.click([110, 110]);
    me.drag([[200, 160], [250, 200]]);
    expect(me.frame(0)).toEqual([100, 100, 150, 100]);
    const { at: [x, y] } = me.pointer.grips(me.drawing, me.selection).grips.find(({ grip }) => grip.does === 'rotate')!;
    me.drag([[x, y], [175 - (y - 150), 150 + (x - 175)]]);
    expect(me.frame(0)).toEqual([100, 100, 150, 100, 90]);
  });

  test('goes on from what somebody else has moved meanwhile, and Escape gives it up', () => {
    const me = at({ shapes: [A] }), release = me.hold([[110, 110], [130, 110]]);
    me.other((drawing) => moveShapes(drawing, selectShapes(path(0)), [0, 200]));
    expect(me.frame(0)).toEqual([120, 300, 100, 60]);
    me.press({ does: 'escape' });
    release();
    expect(me.frame(0)).toEqual([100, 300, 100, 60]);
  });
});

describe('lines', () => {
  const tool: ChartTool = { line: { route: 'corners' } };

  test('one that is drawn from a shape to another holds on to both, at a point that is near or as a whole', () => {
    const me = at({ shapes: [A, B] });
    me.pointer.tool = tool;
    const release = me.hold([[150, 130], [300, 130], [450, 130]]);
    expect([me.count, held(me, 2, 'Begin'), held(me, 2, 'End')]).toEqual([3, '0', '1']);
    release();
    expect([me.pointer.tool, me.selected]).toEqual([undefined, '2']);
    me.pointer.tool = tool;
    me.drag([[200, 130], [300, 300]]);
    expect([held(me, 3, 'Begin')?.startsWith('0.'), held(me, 3, 'End'), me.ends(3).slice(2)]).toEqual([true, undefined, [300, 300]]);
  });

  test('a layer can refuse new connections while existing lines stay attached', () => {
    const drawing = drawn({ shapes: [A, B], lines: [LINE] }), layer = addLayer(drawing, undefined, path(), { name: 'Revisions', glue: false });
    const page = applyAll(drawing, layer.ops), members = applyAll(page, setShapeLayers(page, selectShapes(path(1)), [layer.id]).ops);
    const me = new Person(members, environment);
    me.click([410, 110]);
    me.click([500 + 22, 130]);
    expect(me.count).toBe(3);
    me.pointer.tool = tool;
    me.drag([[150, 130], [450, 130]]);
    expect([held(me, 2, 'End'), held(me, 3, 'Begin'), held(me, 3, 'End')]).toEqual(['1', '0', undefined]);
    me.other((before) => setLayer(before, undefined, path(), layer.id, { glue: true, snap: false }));
    me.pointer.tool = tool;
    me.drag([[150, 130], [450, 130]]);
    expect([held(me, 4, 'Begin'), held(me, 4, 'End')]).toEqual(['0', '1']);
  });

  test('layer settings apply to ruler guides and to the shapes inside a group', () => {
    const base = drawn({ shapes: [A, B] }), first = base.pages[0]!;
    const guide = { ...base, pages: [{ ...first, shapes: [{ ...first.shapes[0]!, type: 'guide' as const }] }] };
    const group = grouped(base, 0, 1);
    const apply = (drawing: VisioDocument, snap: boolean, glue: boolean): VisioDocument => {
      const layer = addLayer(drawing, undefined, path(), { name: 'Revisions', snap, glue }), page = applyAll(drawing, layer.ops);
      return applyAll(page, setShapeLayers(page, selectShapes(path(0)), [layer.id]).ops);
    };
    expect(guidesOn(apply(guide, false, true), path())).toEqual([]);
    expect(guidesOn(apply(guide, true, false), path())).toHaveLength(1);
    expect(holdableAt(apply(group, false, true), path(), [150, 130], 4)?.path).toEqual(path(0, 0));
    expect(holdableAt(apply(group, true, false), path(), [150, 130], 4)).toBeUndefined();
  });

  test('its end is taken elsewhere, and with Alt it holds on to nothing', () => {
    const me = at({ shapes: [A, B], lines: [LINE] }), [, , x, y] = me.ends(2) as [number, number, number, number];
    me.click([300, 130]);
    expect(me.selected).toBe('2');
    me.drag([[x, y], [300, 400]]);
    expect([held(me, 2, 'End'), me.ends(2).slice(2)]).toEqual([undefined, [300, 400]]);
    me.drag([[300, 400], [450, 130]], { altKey: true });
    expect([held(me, 2, 'End'), me.ends(2).slice(2)]).toEqual([undefined, [450, 130]]);
  });

  test('the arrows beside a shape lead to another: a click to the next, or to a new one, a drag to anywhere', () => {
    const me = at({ shapes: [A, box('b', 260, 100)] });
    me.click([110, 110]);
    me.click([200 + 22, 130]);
    expect([me.count, held(me, 2, 'Begin'), held(me, 2, 'End')]).toEqual([3, '0', '1']);
    me.click([110, 110]);
    me.click([150, 160 + 22]);
    expect([me.count, me.frame(3), me.selected, me.text(3)]).toEqual([5, [100, 214, 100, 60], '3', 'one two three']);
    expect([held(me, 4, 'Begin'), held(me, 4, 'End')]).toEqual(['0', '3']);
    me.click([110, 110]);
    me.drag([[100 - 22, 130], [60, 130], [50, 300]]);
    expect([held(me, 5, 'Begin'), me.ends(5).slice(2)]).toEqual(['0', [50, 300]]);
  });
});

describe('drawing', () => {
  const make: ChartTool = { make: (at) => ({ ...at, outline: 'ellipse' }), size: [80, 40] };

  test('a shape is as large as it is drawn, or as usual with a click', () => {
    const me = at({});
    me.pointer.tool = make;
    me.drag([[300, 300], [200, 250]]);
    expect([me.frame(0), me.selected, me.pointer.tool]).toEqual([[200, 250, 100, 50], '0', undefined]);
    me.pointer.tool = { ...make, stays: true };
    me.click([500, 400]);
    me.drag([[300, 100], [350, 120]], { shiftKey: true });
    expect([me.frame(1), me.frame(2), me.pointer.tool !== undefined]).toEqual([[460, 380, 80, 40], [300, 100, 50, 50], true]);
    expect(me.press({ does: 'escape' })).toBe(true);
  });

  test('a stroke by hand keeps its way, and the eraser takes what it goes over', () => {
    const me = at({ shapes: [A] });
    me.pointer.tool = { stays: true, trace: (way) => { const xs = way.map(([x]) => x), ys = way.map(([, y]) => y), x = Math.min(...xs), y = Math.min(...ys); return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y, path: way.map(([px, py], i): PathData[number] => [i ? 'L' : 'M', px - x, py - y]) }; } };
    me.drag([[300, 300], [320, 340], [360, 310]]);
    expect([me.count, me.frame(1), me.selected]).toEqual([2, [300, 300, 60, 40], '']);
    me.pointer.tool = { stays: true, erases: true };
    const release = me.hold([[110, 60], [110, 300], [200, 300]]); // over it, though it was at no point that was told of
    expect(me.count).toBe(1);
    release();
    expect([me.count, me.frame(0)]).toEqual([1, [300, 300, 60, 40]]);
  });

  test('a master goes along with the pointer until it is put down', () => {
    const base = drawn({ shapes: [A] }), [shape] = base.pages[0]!.shapes, me = new Person({ ...base, masters: [{ id: '2', name: 'Box', sheet: base.pages[0]!.sheet, shapes: [shape!] }] }, environment);
    me.pointer.tool = { drop: { master: '2', width: 50, height: 30 } };
    expect([me.over([400, 300]), me.count, me.frame(1)]).toEqual([true, 2, [375, 285, 50, 30]]);
    expect(me.drawing.pages[0]!.shapes).toHaveLength(1);
    me.click([500, 300]);
    expect([me.count, me.frame(1), me.selected]).toEqual([2, [475, 285, 50, 30], '1']);
  });
});

describe('writing', () => {
  test('a double click goes into the text, typing takes the place of what was there', () => {
    const me = at({ shapes: [A] });
    me.doubleClick(letter(me, 0, 5));
    expect(me.selected).toBe('0: 5');
    me.type('X');
    expect(me.text(0)).toBe('one tXwo three');
    me.click(letter(me, 0, 1), { shiftKey: true });
    expect(me.selected).toBe('0: 6-1');
    me.press({ does: 'escape' });
    expect(me.selected).toBe('0');
    me.type('new');
    expect([me.text(0), me.selected]).toEqual(['new', '0: 3']);
  });

  test.each(['type', 'delete', 'paste', 'tab'])('a concurrent layer lock stops the next %s at an open caret', async (kind) => {
    const drawing = drawn({ shapes: [A] }), layer = addLayer(drawing, undefined, path(), { name: 'Notes' });
    const added = applyAll(drawing, layer.ops), member = applyAll(added, setShapeLayers(added, selectShapes(path(0)), [layer.id]).ops);
    const me = new Person(member, environment);
    me.doubleClick(letter(me, 0, 3));
    expect(me.selected).toBe('0: 3');
    me.other((before) => setLayer(before, undefined, path(), layer.id, { locked: true }));
    if (kind === 'type') me.type('x');
    if (kind === 'delete') me.input({ does: 'delete', unit: 'letter', direction: -1 });
    if (kind === 'paste') await me.paste({ 'text/plain': 'x' });
    if (kind === 'tab') me.press({ does: 'tab', back: false });
    expect([me.text(0), me.selected]).toEqual(['one two three', '']);
  });

  test('a double click on nothing begins a text there', () => {
    const me = at({ shapes: [A] });
    me.doubleClick([400, 300]);
    me.type('Hi');
    expect([me.count, me.text(1), me.selected]).toEqual([2, 'Hi', '1: 2']);
  });

  test('the arrows go by lines and letters, Home and End to the ends of one', () => {
    const me = at({ shapes: [{ ...A, text: 'a long line\nab\nanother line', width: 300 }] });
    me.doubleClick(letter(me, 0, 6));
    me.press({ does: 'move', to: 'down', extend: false });
    expect(me.selected).toBe('0: 13'); // lines stand in the middle
    me.press({ does: 'move', to: 'home', extend: false });
    expect(me.selected).toBe('0: 12');
    me.press({ does: 'move', to: 'right', extend: true });
    expect(me.selected).toBe('0: 12-13');
    me.press({ does: 'move', to: 'end', extend: false });
    expect(me.selected).toBe('0: 14');
  });

  test('formatting is for the text that is selected, or for all of the shapes', () => {
    const me = at({ shapes: [A, B] });
    me.doubleClick(letter(me, 0, 1));
    me.press({ does: 'all' });
    me.input({ does: 'toggle', what: 'bold' });
    expect((me.drawing.pages[0]!.shapes[0]!.text!.blocks[0] as { readonly content: readonly { readonly props: object }[] }).content[0]!.props).toMatchObject({ bold: true });
    me.press({ does: 'escape' });
    me.input({ does: 'toggle', what: 'bold' });
    expect((me.drawing.pages[0]!.shapes[0]!.text!.blocks[0] as { readonly content: readonly { readonly props: object }[] }).content[0]!.props).not.toMatchObject({ bold: true });
    me.input({ does: 'align', to: 'end' });
    expect(me.selected).toBe('0');
  });

  test('what is selected in a text is taken away with Backspace', () => {
    const me = at({ shapes: [A] });
    me.doubleClick(letter(me, 0, 5));
    me.click(letter(me, 0, 5), { clicks: 2 });
    me.input({ does: 'delete', unit: 'letter', direction: -1 });
    expect(me.text(0)).toBe('one three');
  });
});

describe('fingers', () => {
  test('only what is selected goes along, all else moves the page', () => {
    const me = at({ shapes: [A, B] });
    expect(me.finger([[150, 130], [250, 130]])).toBe(false);
    me.finger([[150, 130]]);
    expect(me.selected).toBe('0');
    expect(me.finger([[150, 130], [250, 150]])).toBe(true);
    expect(me.frame(0)).toEqual([200, 120, 100, 60]);
    expect(me.finger([[309, 187], [359, 217]])).toBe(true);
    expect(me.frame(0)).toEqual([200, 120, 150, 90]);
  });
});

describe('the clipboard', () => {
  test('shapes come beside where they were, and once more beside those, with their lines', async () => {
    const me = at({ shapes: [A, B], lines: [LINE] });
    me.press({ does: 'all' });
    const copied = await me.copy();
    expect(Object.keys(copied!)).toEqual([CLIP_TYPE, 'text/html', 'text/plain']);
    expect([copied!['text/plain'], /<img src="data:image\/svg/.test(copied!['text/html']!)]).toEqual(['one two three', true]);
    await me.paste(copied!);
    await me.paste(copied!);
    expect([me.count, me.frame(3), me.frame(6), me.selected]).toEqual([9, [114, 114, 100, 60], [128, 128, 100, 60], '6 7 8']);
    expect(held(me, 5, 'Begin')).toBe('3');
  });

  test('text goes into a text, or becomes one', async () => {
    const me = at({ shapes: [A] });
    await me.paste({ 'text/plain': 'Hello\r\nyou' });
    expect([me.count, me.text(1)]).toEqual([2, 'Hello\nyou']);
    me.doubleClick(letter(me, 0, 3));
    await me.paste({ 'text/plain': '!' });
    expect(me.text(0)).toBe('one! two three');
    me.press({ does: 'all' });
    const words = await me.copy();
    expect(words!['text/plain']).toBe('one! two three');
  });

  test('pictures are no larger than there is room', async () => {
    const me = at({}), file = new File([encodePng({ width: 1200, height: 600, data: new Uint8Array(1200 * 600 * 4).fill(90) })], 'a.png', { type: 'image/png' });
    await me.paste({}, [file]);
    expect(me.frame(0)).toEqual([120, 210, 360, 180]);
  });

  test('what is no drawing is not taken for one', () => {
    for (const source of ['', '{}', '[1]', '{"tenoffice":1,"shapes":{"kind":"visio","pages":5}}', '{"tenoffice":1,"text":{"blocks":7}}']) expect(readClip(source)).toBeUndefined();
  });
});

test('all that is copied can be saved and opened again', async () => {
  const { write } = await import('../files.ts'), me = at({ shapes: [A, B], lines: [LINE] });
  me.press({ does: 'all' });
  await me.paste((await me.copy())!);
  const again = await read(await write(me.drawing, 'vsdx'));
  expect(again.pages[0]!.shapes).toHaveLength(6);
});

test('a look for text that is set for shapes is what the next text has', () => {
  const me = at({ shapes: [B] });
  me.done(setTextLook(me.drawing, selectShapes(path(0)), { character: { size: 30 } }) as never);
  me.doubleClick([450, 130]);
  me.type('x');
  expect(me.text(0)).toBe('x');
});
