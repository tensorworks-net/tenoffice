import { describe, expect, test } from 'vitest';
import { newChart, setLabels, setLegend, setTitle, type ChartSelection } from '../../core/chart/edit/index.ts';
import { boundsOfElement, layoutChart, type ChartElement } from '../../core/chart/paint/index.ts';
import { paintChart } from '../../core/chart/paint/paint.ts';
import { chartText } from '../../core/chart/paint/texts.ts';
import type { ChartFrame, Drawing, Group, Shape, TableFrame } from '../../core/drawing/model.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { insertDiagram, pointsOfText } from '../../core/drawing/edit/diagram/index.ts';
import { insertRows, line, move, shape, table, textBox } from '../../core/drawing/edit/index.ts';
import { eraser, isInk, pen, pointByPoint } from '../../core/drawing/edit/pointer/modes/index.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { painters } from '../../core/drawing/paint/testing.ts';
import { DRAWINGS_TYPE } from '../../core/edit/clipboard.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { encodePng } from '../../core/image/png.ts';
import { typeText, caret as caretAt, type TextSelection } from '../../core/text/edit/index.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, paragraph, plainText, richText, run } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import { read, write } from '../files.ts';
import { toggleText } from '../edit/text.ts';
import { chartEnvironmentFor } from '../layout/environment.ts';
import { caretAt as placeOf, loadPainters, type SlideEnvironment } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { sheetAt } from '../resolve/index.ts';
import { caretOf, selectedRects } from './moving.ts';
import { isText, onCells, onDrawn, onText } from './selection.ts';
import { after, Person } from './testing.ts';

const environment: SlideEnvironment = { fonts: fixedFonts(), ...painters, presets: await loadPresets() };
const blank = createPresentation(), layout = (name: string): string => Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === name)!;
const on = (...shapes: Drawing[]): Presentation => ({ ...blank, slides: [{ id: '256', layout: layout('Blank'), shapes }] });
const red = { type: 'solid', color: { rgb: 'FF0000' } } as const;
const box = (id: string, x: number, y: number, text = '', more: Partial<Shape> = {}): Shape => ({ ...textBox({ x, y, width: 200, height: 50 }, text), id, ...more });
const filled = (id: string, x: number, y: number, text = ''): Shape => ({ ...shape('rect', { x, y, width: 200, height: 100 }, { fill: red, ...(text && { text }) }), id });
const grid = (rows: number, columns: number, y = 100): TableFrame => ({ ...table(rows, columns, { x: 100, y, width: 100 * columns, height: 40 * rows }), id: 't' });
const at = (presentation: Presentation, more?: ConstructorParameters<typeof Person>[2]): Person => new Person(presentation, environment, more);

const propsIn = ({ document }: Person, index: number): readonly ParagraphProps[] => (document.slides[0]!.shapes[index] as Shape).text!.blocks.filter(isParagraph).map(({ props }) => props);

// Where a letter is, on its line.
function letter({ document }: Person, path: readonly (string | number)[], offset: number): Point {
  const { from, to } = placeOf(sheetAt(document, ['slides', 0])!, { path: ['slides', 0, 'shapes', ...path, 'text'], offset }, environment)!;
  return [(from[0] + to[0]) / 2 + 0.5, (from[1] + to[1]) / 2];
}

describe('text', () => {
  test('a click on it places the caret, dragging selects, a second click takes the word', () => {
    const me = at(on(box('2', 100, 100, 'one two three')));
    me.click(letter(me, [0], 4));
    expect(me.selected).toBe('0: 4');
    me.drag([letter(me, [0], 1), letter(me, [0], 6)]);
    expect(me.selected).toBe('0: 1-6');
    me.click(letter(me, [0], 9), { shiftKey: true });
    expect(me.selected).toBe('0: 1-9');
    me.doubleClick(letter(me, [0], 5));
    expect(me.selected).toBe('0: 4-8');
    me.type('x');
    expect(me.text(0)).toBe('one x three');
  });

  test('selected text is dragged elsewhere, with Ctrl a copy of it, and a click in it only places the caret', () => {
    const me = at(on(box('2', 100, 100, 'one two three'), box('3', 100, 300, 'other')));
    me.drag([letter(me, [0], 0), letter(me, [0], 4)]);
    const release = me.hold([letter(me, [0], 1), letter(me, [0], 6), letter(me, [0], 8)]);
    expect([me.selected, me.desk.pointer.goal?.offset]).toEqual(['0: 0-4', 8]);
    release();
    expect([me.text(0), me.selected]).toEqual(['two one three', '0: 4-7']);
    me.drag([letter(me, [0], 5), letter(me, [1], 0)], { ctrlKey: true });
    expect([me.text(0), me.text(1), me.selected]).toEqual(['two one three', 'one other', '1: 0-3']);
    me.click(letter(me, [1], 2));
    expect(me.selected).toBe('1: 2');
  });

  test('dragging goes on from what others have moved, and out of the shape', () => {
    const me = at(on(box('2', 100, 100, 'one two three')));
    const release = me.hold([letter(me, [0], 1), letter(me, [0], 3)]);
    me.other((document) => typeText(document, caretAt(['slides', 0, 'shapes', 0, 'text'], 0), 'zero '));
    release();
    expect(me.selected).toBe('0: 6-8');
    me.drag([letter(me, [0], 6), [2000, letter(me, [0], 6)[1]]]);
    expect(me.selected).toBe('0: 6-18');
  });

  test('the arrows go by lines, and keep to where they were', () => {
    const me = at(on(box('2', 100, 100, 'a long line\nab\nanother long line')));
    me.click(letter(me, [0], 6));
    me.press({ does: 'move', to: 'down', extend: false });
    expect(me.selected).toBe('0: 14');
    me.press({ does: 'move', to: 'down', extend: false });
    expect(me.selected).toBe('0: 21');
    me.press({ does: 'move', to: 'home', extend: true });
    expect(me.selected).toBe('0: 21-15');
    expect(me.press({ does: 'move', to: 'pageDown', extend: false })).toBe(false); // that is the next slide
  });

  test('Escape leaves the text, and then the shape; Enter goes in again', () => {
    const me = at(on(box('2', 100, 100, 'one')));
    me.click(letter(me, [0], 1));
    me.press({ does: 'escape' });
    expect(me.selected).toBe('0');
    me.input({ does: 'enter' });
    expect(me.selected).toBe('0: 3');
    me.press({ does: 'escape' });
    me.type('!?');
    expect(me.text(0)).toBe('one!?');
    me.press({ does: 'escape' });
    me.press({ does: 'escape' });
    expect(me.selected).toBe('');
    expect(me.press({ does: 'escape' })).toBe(false);
  });

  test('in a list Tab leads deeper, and Backspace takes away the bullet before it joins', () => {
    const items = richText([paragraph([run('one')]), paragraph([run('two')], { bullet: { type: 'character', text: '•' } })]), me = at(on(box('2', 100, 100, '', { text: items })));
    me.editor.selection = caretAt(['slides', 0, 'shapes', 0, 'text'], 4);
    const props = () => propsIn(me, 0).at(-1)!;
    me.press({ does: 'tab', back: false });
    expect(props().level).toBe(1);
    me.press({ does: 'tab', back: true });
    expect(props().level).toBeUndefined();
    me.input({ does: 'delete', unit: 'letter', direction: -1 });
    expect([me.text(0), props().bullet?.type ?? 'none']).toEqual(['one\ntwo', 'none']);
    me.input({ does: 'delete', unit: 'letter', direction: -1 });
    expect(me.text(0)).toBe('onetwo');
    me.press({ does: 'tab', back: false });
    expect(me.text(0)).toBe('one\ttwo');
  });

  test('what is typed is put right, and signs make lists, but not of a title', () => {
    const me = at(on(box('2', 100, 100), box('3', 100, 300, '', { placeholder: { type: 'title' } }))), bullets = (index: number) => propsIn(me, index).map(({ bullet }) => bullet?.text ?? bullet?.scheme);
    me.click([110, 110]);
    me.type('* it\'s a--b');
    me.input({ does: 'enter' });
    me.type('c');
    expect([me.text(0), bullets(0)]).toEqual(['it\u2019s a\u2014b\nc', ['\u2022', '\u2022']]);
    me.editor.selection = { drawings: [{ path: ['slides', 0, 'shapes', 1] }] };
    me.type('1. x');
    expect([me.text(1), bullets(1)]).toEqual(['1. x', [undefined]]);
    const other = at(on(box('2', 100, 100)));
    other.click([110, 110]);
    other.type('(a) x');
    expect(propsIn(other, 0)[0]).toMatchObject({ bullet: { type: 'number', scheme: 'alphaLcParenBoth' } });
    const plain = at(on(box('2', 100, 100)), { rules: [] });
    plain.click([110, 110]);
    plain.type('* a--b');
    expect(plain.text(0)).toBe('* a--b');
  });

  test('Ctrl+Enter goes on to the next place for text', () => {
    const holder = (id: string, type: 'title' | 'body', index: number): Shape => ({ type: 'shape', id, placeholder: { type, index }, text: richText([paragraph()]) });
    const me = at({ ...blank, slides: [{ id: '256', layout: layout('Title and Content'), shapes: [holder('2', 'title', 0), holder('3', 'body', 1)] }] });
    me.editor.selection = { drawings: [{ path: ['slides', 0, 'shapes', 0] }] };
    me.type('Title');
    me.press({ does: 'enter', held: 'command' });
    expect(me.selected).toBe('1: 0');
    expect(me.press({ does: 'enter', held: 'command' })).toBe(false);
  });

  test('a button formats what is selected, or all that is written in the drawings', () => {
    const bold = onText((document, selection, context) => toggleText(document, selection, 'bold', context)), me = at(on(box('2', 100, 100, 'one two'), box('3', 100, 300, 'three')));
    const looks = (index: number) => (me.document.slides[0]!.shapes[index] as Shape).text!.blocks.flatMap((block) => ('content' in block ? block.content.map(({ text, props }) => `${text}${props.bold ? '*' : ''}`) : []));
    me.drag([letter(me, [0], 0), letter(me, [0], 3)]);
    me.done(bold(me.document, me.selection));
    expect(looks(0)).toEqual(['one*', ' two']);
    me.press({ does: 'escape' });
    me.press({ does: 'all' });
    me.input({ does: 'toggle', what: 'bold' });
    expect([...looks(0), ...looks(1)]).toEqual(['one two*', 'three*']);
  });
});

test('while one writes, a box grows with its text, what holds on to it goes along, and text shrinks into another', () => {
  const arrow: Shape = { ...line([200, 150], [600, 400]), id: '4', connector: { start: { shape: '2', site: 2 }, end: { shape: '3', site: 0 } } };
  const me = at(on(box('2', 100, 100, 'one', { body: { fit: { type: 'shape' } } }), box('3', 500, 400, 'one', { body: { fit: { type: 'text' } } }), arrow)), words = ' and one two three four five six seven eight nine ten'.repeat(3);
  const [grows, shrinks, holds] = [0, 1, 2].map((index) => (): Shape => me.document.slides[0]!.shapes[index] as Shape) as [() => Shape, () => Shape, () => Shape];
  me.click(letter(me, [0], 2));
  for (const word of words.split(/(?= )/)) me.type(word);
  const { y, height } = grows().frame!;
  expect(height).toBeGreaterThan(90);
  expect(holds().frame!.y).toBeCloseTo(y + height, 1);
  me.click(letter(me, [1], 2));
  me.type(words);
  expect([shrinks().frame!.height, shrinks().body!.fit]).toMatchObject([50, { type: 'text', scale: expect.any(Number) }]);
  me.press({ does: 'all' });
  me.type('short');
  expect(shrinks().body!.fit).toEqual({ type: 'text' });
});

describe('drawings', () => {
  test('are selected beside their text, moved, and gone into with a double click', () => {
    const me = at(on(filled('2', 100, 100, 'x'), filled('3', 400, 100)));
    me.drag([[110, 110], [130, 140]]);
    expect([me.selected, me.document.slides[0]!.shapes[0]!.frame]).toMatchObject(['0', { x: 120, y: 130 }]);
    me.doubleClick([500, 150]);
    expect(me.selected).toBe('1: 0');
    me.type('new');
    expect(me.text(1)).toBe('new');
    me.drag([[50, 50], [700, 300]]);
    expect(me.selected).toBe('0 1');
  });

  test('while it is dragged it is only shown elsewhere, and Escape puts it back', () => {
    const me = at(on(filled('2', 100, 100))), before = me.document;
    const release = me.hold([[110, 110], [130, 140]]);
    expect(me.document).toBe(before);
    expect(me.shown.slides[0]!.shapes[0]!.frame).toMatchObject({ x: 120, y: 130 });
    expect(me.shown).toBe(me.shown);
    me.press({ does: 'escape' });
    release();
    expect([me.document === before, me.selected]).toEqual([true, '0']);
  });

  test('one can go on writing in a shape while it is sized and turned', () => {
    const me = at(on(box('2', 100, 100, 'one two')));
    me.click(letter(me, [0], 2));
    me.drag([[300, 150], [350, 150]]);
    expect(me.document.slides[0]!.shapes[0]!.frame).toMatchObject({ width: 250 });
    expect(me.selected).toBe('0: 2');
    me.drag([[160, 100], [180, 100]]); // on its line, between the handles
    expect([me.selected, me.document.slides[0]!.shapes[0]!.frame!.x]).toEqual(['0', 120]);
  });

  test('keys move, turn, copy, group and delete them', () => {
    const me = at(on(filled('2', 100, 100), filled('3', 400, 100))), shapes = () => me.document.slides[0]!.shapes;
    me.press({ does: 'tab', back: false });
    expect(me.selected).toBe('0');
    me.press({ does: 'move', to: 'right', extend: false });
    expect(shapes()[0]!.frame!.x).toBe(106);
    me.key('ArrowRight', { altKey: true });
    expect(shapes()[0]!.frame!.rotation).toBe(15);
    me.key('d', { ctrlKey: true });
    expect([shapes().length, me.selected]).toEqual([3, '2']);
    me.press({ does: 'all' });
    me.key('g', { ctrlKey: true });
    expect([shapes().length, me.selected]).toEqual([1, '0']);
    me.key('G', { ctrlKey: true, shiftKey: true });
    me.press({ does: 'delete', back: false });
    expect(shapes()).toEqual([]);
    expect(me.press({ does: 'move', to: 'right', extend: false })).toBe(false);
  });

  test('in a group a click takes the group, and one on text goes into that', () => {
    const inner = [filled('2', 100, 100), box('3', 100, 300, 'text')], whole: Group = { type: 'group', id: 'g', frame: { x: 100, y: 100, width: 200, height: 250 }, inner: { x: 100, y: 100, width: 200, height: 250 }, children: inner };
    const me = at(on(whole));
    me.click([150, 150]);
    expect(me.selected).toBe('0');
    me.click([150, 150]);
    expect(me.selected).toBe('0.children.0');
    me.press({ does: 'escape' });
    expect(me.selected).toBe('0');
    me.click(letter(me, [0, 'children', 1], 2));
    expect(me.selected).toBe('0.children.1: 2');
  });

  test('a new text box is written in at once, and other things are drawn as they are', () => {
    const me = at(on());
    me.desk.pointer.drawings.draw({ make: (frame) => textBox(frame) });
    me.drag([[100, 100], [300, 140]]);
    expect(me.selected).toBe('0: 0');
    me.type('Hi');
    expect(me.text(0)).toBe('Hi');
    me.desk.pointer.drawings.draw({ make: (frame) => shape('ellipse', frame) });
    me.drag([[400, 100], [500, 150]]);
    expect(me.selected).toBe('1');
  });

  test('they snap to the middle of the slide unless the application says otherwise', () => {
    const me = at(on(filled('2', 100, 100)), { snap: undefined as never }), { width } = me.document;
    me.drag([[110, 110], [110 + width / 2 - 200 + 3, 110]]);
    expect(me.document.slides[0]!.shapes[0]!.frame!.x).toBeCloseTo(width / 2 - 100, 3);
  });

  test('a command for them is done to the shape one writes in as well', () => {
    const me = at(on(box('2', 100, 100, 'one'))), right = onDrawn((document, selection) => move(document, selection, [10, 0]));
    me.click(letter(me, [0], 1));
    me.done(right(me.document, me.selection));
    expect([me.selected, me.document.slides[0]!.shapes[0]!.frame!.x]).toEqual(['0: 1', 110]);
  });
});

describe('tables', () => {
  const cell = (row: number, column: number): Point => [150 + 100 * column, 120 + 40 * row];
  const said = (me: Person) => (me.document.slides[0]!.shapes[0] as TableFrame).table.rows.map(({ cells }, r) => cells.map((_, c) => me.text(0, 'table', 'rows', r, 'cells', c)).join('|'));

  test('one writes in the cells, goes on with Tab, and gets a new row at the end', () => {
    const me = at(on(grid(1, 2)));
    me.click(cell(0, 0));
    expect(me.selected).toBe('0[0,0]: 0');
    me.type('a');
    me.press({ does: 'tab', back: false });
    me.type('b');
    me.press({ does: 'tab', back: false });
    me.type('c');
    expect(said(me)).toEqual(['a|b', 'c|']);
    me.press({ does: 'tab', back: true });
    expect(me.selected).toBe('0[0,1]: 0-1');
    me.press({ does: 'move', to: 'down', extend: false });
    expect(me.selected).toBe('0[1,1]: 0');
    me.press({ does: 'move', to: 'left', extend: false });
    expect(me.selected).toBe('0[1,0]: 1');
  });

  test('its frame is as high as its rows are with their texts, and is sized from there', () => {
    const me = at(on(grid(2, 2))), rows = (): readonly number[] => (me.document.slides[0]!.shapes[0] as TableFrame).table.rows.map(({ height }) => height), frame = () => me.document.slides[0]!.shapes[0]!.frame!;
    me.click(cell(0, 0));
    me.type('one\ntwo\nthree');
    const { height } = frame(), first = height - 40;
    expect([rows(), first > 60]).toEqual([[40, 40], true]);
    me.drag([[250, 100 + first], [250, 110 + first]]);
    expect([rows()[0], frame().height]).toEqual([expect.closeTo(first + 10), expect.closeTo(height + 10)]);
    me.editor.undo();
    me.editor.selection = { drawings: [{ path: ['slides', 0, 'shapes', 0] }] };
    me.drag([[frame().x + frame().width / 2, 100 + height], [frame().x + frame().width / 2, 200 + height]]);
    expect(frame().height).toBeCloseTo(height + 100);
    expect(rows()[0]! + rows()[1]!).toBeCloseTo(height + 100);
    expect(rows()[0]! / rows()[1]!).toBeCloseTo(first / 40);
    me.editor.undo();
    me.click(cell(0, 0));
    me.press({ does: 'all' });
    me.input({ does: 'delete', unit: 'letter', direction: -1 });
    expect([rows(), frame().height]).toEqual([[40, 40], 80]);
  });

  test('dragging from cell to cell selects cells, which are emptied and formatted together', () => {
    const me = at(on(grid(2, 2)));
    me.click(cell(0, 0));
    for (const text of ['a', 'b', 'c', 'd']) { me.type(text); if (text !== 'd') me.press({ does: 'tab', back: false }); }
    me.drag([cell(0, 0), cell(1, 0)]);
    expect(me.selected).toBe('0[0,0]: 1 to 0[1,0]: 1');
    const view = me.desk.view(me.document)!;
    expect(isText(me.selection) && selectedRects(view, me.selection)).toEqual([{ rects: [{ x: 100, y: 100, width: 100, height: expect.any(Number) }], matrix: [1, 0, 0, 1, 0, 0] }]);
    me.press({ does: 'delete', back: false });
    expect(said(me)).toEqual(['|b', '|d']);
    me.type('x');
    expect([said(me), me.selected]).toEqual([['x|b', '|d'], '0[0,0]: 1']);
  });

  test('the line between two columns makes one wider, where there is one', () => {
    const me = at(on(grid(2, 2))), widths = (presentation = me.document) => (presentation.slides[0]!.shapes[0] as TableFrame).table.columns.map(({ width }) => width);
    expect(me.desk.pointer.cursor(me.document, me.selection, [200, 120])).toBe('col-resize');
    const release = me.hold([[200, 120], [220, 120], [230, 125]]);
    expect([widths(), widths(me.shown)]).toEqual([[100, 100], [130, 70]]);
    release();
    expect([widths(), me.selected]).toEqual([[130, 70], '']);
    const merged = at(on({ ...grid(1, 2), table: { ...grid(1, 2).table, rows: [{ ...grid(1, 2).table.rows[0]!, cells: [{ text: richText([paragraph()]), columnSpan: 2 }, { text: richText([paragraph()]), merged: 'across' }] }] } }));
    expect(merged.desk.pointer.cursor(merged.document, merged.selection, [200, 120])).toBe('text');
  });

  test('in a right-to-left table the first column is on the right for selection, arrows and resizing', () => {
    const table = grid(2, 3), columns = table.table.columns.map((column, i) => ({ ...column, width: [70, 130, 100][i]! }));
    const me = at(on({ ...table, table: { ...table.table, columns, rtl: true } }));
    me.click([365, 120]);
    expect(me.selected).toBe('0[0,0]: 0');
    me.press({ does: 'move', to: 'left', extend: false });
    expect(me.selected).toBe('0[0,1]: 0');
    me.press({ does: 'move', to: 'right', extend: false });
    expect(me.selected).toBe('0[0,0]: 0');
    me.press({ does: 'tab', back: false });
    expect(me.selected).toBe('0[0,1]: 0');
    me.drag([[365, 120], [365, 160]]);
    expect(isText(me.selection) && selectedRects(me.desk.view(me.document)!, me.selection)).toMatchObject([{ rects: [{ x: 330, width: 70 }] }]);
    expect(me.desk.pointer.cursor(me.document, me.selection, [330, 120])).toBe('col-resize');
    me.drag([[330, 120], [310, 120]]);
    expect((me.document.slides[0]!.shapes[0] as TableFrame).table.columns.map(({ width }) => width)).toEqual([90, 110, 100]);
  });

  test('it is taken by its edge, and a command for cells is done to all of it', () => {
    const me = at(on(grid(2, 2)));
    me.drag([[100, 105], [120, 105]]);
    expect([me.selected, me.document.slides[0]!.shapes[0]!.frame!.x]).toEqual(['0', 120]);
    me.done(onCells((document, cells) => insertRows(document, cells, 'below'))(me.document, me.selection));
    expect([said(me).length, me.selected]).toEqual([4, '0']);
    me.click([150, 120]);
    me.done(onCells((document, cells) => insertRows(document, cells, 'above'))(me.document, me.selection));
    expect([said(me).length, me.selected]).toEqual([5, '0[0,0]: 0']);
  });
});

test('one writes in a diagram as it is shown', async () => {
  const start = on(), content = pointsOfText(richText([paragraph([run('one')]), paragraph([run('two')])]));
  const document = after(start, insertDiagram(start, ['slides', 0, 'shapes'], { x: 100, y: 100, width: 500, height: 300 }, {}, content)), me = new Person(document, { ...environment, ...await loadPainters(document) });
  me.commands.field(me.document, me.selection);
  await me.desk.loadDiagrams();
  me.editor.selection = { drawings: [{ path: ['slides', 0, 'shapes', 0] }] };
  me.input({ does: 'enter' });
  expect(me.selected).toBe('0.content.points.0: 0-3');
  const view = me.desk.view(me.document)!, place = caretOf(view, caretAt(['slides', 0, 'shapes', 0, 'content', 'points', 1, 'text'], 1))!;
  me.click([place.from[0] + 0.5, (place.from[1] + place.to[1]) / 2]);
  expect(me.selected).toBe('0.content.points.1: 1');
  me.input({ does: 'enter' });
  expect(me.selected).toBe('0.content.points.2: 0');
  me.input({ does: 'delete', unit: 'letter', direction: -1 });
  expect(me.selected).toBe('0.content.points.1: 1');
  me.press({ does: 'move', to: 'up', extend: false });
  expect(me.selected).toMatch(/^0\.content\.points\.0: /);
  me.press({ does: 'move', to: 'end', extend: false });
  me.press({ does: 'move', to: 'right', extend: false });
  expect(me.selected).toBe('0.content.points.1: 0');
  me.press({ does: 'move', to: 'left', extend: false });
  expect(me.selected).toBe('0.content.points.0: 3');
  me.press({ does: 'move', to: 'down', extend: false });
  expect(me.selected).toMatch(/^0\.content\.points\.1: /);
  me.press({ does: 'escape' });
  expect(me.key('g', { ctrlKey: true, shiftKey: true })).toBe(true);
  const [made] = me.document.slides[0]!.shapes as readonly Group[];
  expect([made!.type, made!.children.map((child) => (child.type === 'shape' && child.text ? plainText(child.text).trim() : '')).filter(Boolean)]).toEqual(['group', ['one', 'two']]);
});

describe('in a chart', () => {
  const start = async (): Promise<Person> => {
    const frame = { x: 100, y: 100, width: 400, height: 300 }, me = at(on({ type: 'chart', id: 'c', frame, chart: newChart('column') }, box('2', 600, 100, 'one two')));
    me.click([300, 150]);
    me.commands.field(me.document, me.selection);
    await me.desk.pointer.charts.load();
    return me;
  };
  const chart = (me: Person): ChartSelection | undefined => me.desk.pointer.chart(me.document, me.selection);
  const legendOf = (me: Person): Point => {
    const { sheet } = me.desk.view(me.document)!, { x, y, width, height } = layoutChart((me.document.slides[0]!.shapes[0] as ChartFrame).chart, 400, 300, chartEnvironmentFor(sheet, environment)).legend!;
    return [100 + x + width / 2, 100 + y + height / 2];
  };

  test('its parts are clicked, changed by buttons, and taken away', async () => {
    const me = await start();
    expect(chart(me)).toEqual({ path: ['slides', 0, 'shapes', 0] });
    me.click(legendOf(me));
    expect([chart(me)!.element, me.selected]).toEqual([{ element: 'legend' }, '0']);
    me.done(me.desk.pointer.onChart(me.document, me.selection, (document, selection) => setLegend(document, selection, { position: 'top' })));
    expect([(me.document.slides[0]!.shapes[0] as ChartFrame).chart.legend!.position, chart(me)!.element]).toEqual(['top', { element: 'legend' }]);
    me.input({ does: 'delete', unit: 'letter', direction: 1 });
    expect([(me.document.slides[0]!.shapes[0] as ChartFrame).chart.legend, me.document.slides[0]!.shapes.length]).toEqual([undefined, 2]);
    me.input({ does: 'delete', unit: 'letter', direction: 1 });
    expect(me.document.slides[0]!.shapes.length).toBe(1);
  });

  test('Escape leads out of it, and beside it one goes on as ever', async () => {
    const me = await start(), at = legendOf(me);
    me.click(at);
    me.press({ does: 'escape' });
    expect([chart(me), me.selected]).toEqual([{ path: ['slides', 0, 'shapes', 0] }, '0']);
    me.press({ does: 'escape' });
    expect(me.selected).toBe('');
    me.click(at);
    expect(chart(me)).toEqual({ path: ['slides', 0, 'shapes', 0] });
    me.click(letter(me, [1], 3));
    expect([me.selected, chart(me)]).toEqual(['1: 3', undefined]);
    const release = (me.click(at), me.click(at), me.hold([at, [at[0], at[1] - 50]]));
    expect(me.shown).not.toBe(me.document);
    me.press({ does: 'escape' });
    release();
    expect([me.shown, chart(me)!.element]).toEqual([me.document, { element: 'legend' }]);
  });

  // A chart with a title of its own, an automatic one on its first axis, and a label on each point.
  const written = async (): Promise<Person> => {
    const at = { path: ['shapes', 0] }, blankChart = { shapes: [{ type: 'chart', id: 'c', frame: { x: 100, y: 100, width: 400, height: 300 }, chart: newChart('column') } as ChartFrame] };
    let page = after(blankChart, setTitle(blankChart, at, 'Sales in May'));
    const { id } = page.shapes[0]!.chart.axes[0]!;
    page = after(page, { ops: [{ path: ['shapes', 0, 'chart', 'axes', 0, 'title'], set: {} }] });
    page = after(page, setLabels(page, { ...at, element: { element: 'labels', series: 0 } }, { showValue: true }));
    const me = new Person(on(page.shapes[0]!), withCharts);
    expect(id).toBe(page.shapes[0]!.chart.axes[0]!.id);
    me.click([110, 110]);
    me.commands.field(me.document, me.selection);
    await me.desk.pointer.charts.load();
    return me;
  };
  const withCharts: SlideEnvironment = { ...environment, charts: paintChart, chartText };
  const shownIn = (me: Person): ChartFrame['chart'] => (me.document.slides[0]!.shapes[0] as ChartFrame).chart;
  const middleOf = (me: Person, element: ChartElement): Point => {
    const { sheet } = me.desk.view(me.document)!, { x, y, width, height } = boundsOfElement(layoutChart(shownIn(me), 400, 300, chartEnvironmentFor(sheet, withCharts)), element)!;
    return [100 + x + width / 2, 100 + y + height / 2];
  };

  test('a second click on its title goes into it', async () => {
    const me = await written(), at = middleOf(me, { element: 'title' });
    me.click(at);
    expect([chart(me)!.element, me.selected]).toEqual([{ element: 'title' }, '0']);
    me.click(at);
    expect(me.selected).toMatch(/^0\.chart\.title: [56789]$/);
    expect(chart(me)!.element).toEqual({ element: 'title' }); // whose box is still to be seen
    const caret = caretOf(me.desk.view(me.document)!, me.selection as TextSelection)!;
    expect([caret.from[1] < at[1], caret.to[1] > at[1], Math.abs(caret.from[0] - at[0]) < 10]).toEqual([true, true, true]);
    me.press({ does: 'move', to: 'home', extend: false });
    me.type('Our ');
    expect(plainText(shownIn(me).title!.text!)).toBe('Our Sales in May');
    me.click(middleOf(me, { element: 'title' }), { clicks: 2 });
    expect(me.selected).toMatch(/^0\.chart\.title: (4-10|10-13|13-16)$/); // a word
    me.press({ does: 'escape' });
    expect([me.selected, chart(me)!.element]).toEqual(['0', { element: 'title' }]);
    me.press({ does: 'escape' });
    expect([me.selected, chart(me)!.element]).toEqual(['0', undefined]);
  });

  test('typing with a part selected replaces its words, also those that it had by itself', async () => {
    const me = await written(), id = shownIn(me).axes[0]!.id, axisTitle = { element: 'axisTitle', axis: id } as const, label = { element: 'label', series: 0, point: 1 } as const;
    me.click(middleOf(me, axisTitle));
    expect(chart(me)!.element).toEqual(axisTitle);
    me.type('Weeks');
    expect([plainText(shownIn(me).axes[0]!.title!.text!), me.selected]).toEqual(['Weeks', '0.chart.axes.0.title: 5']);
    me.press({ does: 'escape' });
    me.click(middleOf(me, label)); // all labels of the series, and then this one
    me.click(middleOf(me, label));
    me.press({ does: 'edit' });
    expect(me.selected).toBe('0.chart.series.0.labels.points.1: 0-3');
    me.input({ does: 'toggle', what: 'bold' });
    expect(shownIn(me).series[0]!.labels!.points![1]!.text!.blocks[0]).toMatchObject({ content: [{ text: '2.5', props: { bold: true } }] });
    me.type('best');
    expect([plainText(shownIn(me).series[0]!.labels!.points![1]!.text!), shownIn(me).series[0]!.labels!.points![2]]).toEqual(['best', undefined]);
  });

  test('a title is dragged, not written in, and who empties it writes on in its place', async () => {
    const me = await written(), at = middleOf(me, { element: 'title' });
    me.click(at);
    me.drag([at, [at[0] - 50, at[1] + 20]]);
    expect([me.selected, shownIn(me).title!.layout]).toEqual(['0', expect.objectContaining({ x: expect.any(Number) })]);
    me.press({ does: 'edit' });
    expect(me.selected).toBe('0.chart.title: 0-12');
    me.input({ does: 'delete', unit: 'letter', direction: -1 });
    expect(caretOf(me.desk.view(me.document)!, me.selection as TextSelection)).toBeDefined();
    me.type('New');
    expect(plainText(shownIn(me).title!.text!)).toBe('New');
  });
});

test('a line goes from click to click until Enter', () => {
  const me = at(on(box('2', 100, 100, 'one')));
  me.press({ does: 'escape' });
  me.desk.pointer.drawings.draw(pointByPoint());
  for (const point of [[300, 300], [400, 300], [400, 400]] as const) me.click(point);
  expect([me.document.slides[0]!.shapes.length, me.shown.slides[0]!.shapes.length]).toEqual([1, 2]);
  me.input({ does: 'enter' });
  expect([me.selected, me.document.slides[0]!.shapes[1]!.frame]).toMatchObject(['1', { x: 300, y: 300, width: 100, height: 100 }]);
});

test('what a pen has written is in every file, and an eraser takes it from the slide', async () => {
  const me = at(on(box('2', 100, 100, 'one'))), { drawings } = me.desk.pointer, names = ({ slides: [slide] }: Presentation) => slide!.shapes.map(({ name }) => name);
  drawings.draw(pen({ color: { rgb: 'C00000' }, width: 3 }));
  me.drag([[300, 300], [320, 340], [340, 300]]);
  me.drag([[400, 300], [420, 340]]);
  me.click([500, 300]);
  expect([names(me.document), me.selected]).toEqual([['TextBox', 'Ink 1', 'Ink 2', 'Ink 3'], '']);
  for (const format of ['pptx', 'odp', 'ppt'] as const) {
    const { slides: [slide] } = await read(await write(me.document, format)), [, first, , dot] = slide!.shapes as Shape[];
    expect([slide!.shapes.map(isInk), first!.line?.width, first!.line?.cap, first!.fill?.type ?? 'none', dot!.frame?.width], format).toEqual([[false, true, true, true], expect.closeTo(3, 1), 'round', 'none', expect.closeTo(3, 1)]);
  }
  drawings.draw(eraser());
  me.drag([[420, 350], [420, 320]]);
  me.click([501, 300]);
  me.click([110, 110]);
  expect(names(me.document)).toEqual(['TextBox', 'Ink 1']);
});

describe('the clipboard', () => {
  test('text goes into text, or into a box of its own', async () => {
    const me = at(on(box('2', 100, 100, 'one two')));
    me.drag([letter(me, [0], 0), letter(me, [0], 3)]);
    const clipboard = (await me.copy())!;
    expect(clipboard['text/plain']).toBe('one');
    expect(clipboard['text/html']).toContain('one');
    me.click(letter(me, [0], 7));
    await me.paste(clipboard);
    expect([me.text(0), me.selected]).toEqual(['one two one', '0: 11']);
    me.press({ does: 'escape' });
    await me.paste(clipboard);
    expect([me.text(1), me.selected]).toEqual(['one', '1']);
    await me.paste({ 'text/plain': 'plain' });
    expect(me.text(2)).toBe('plain');
  });

  test('drawings come back as they were, cut or copied', async () => {
    const me = at(on(filled('2', 100, 100, 'x')));
    me.click([110, 110]);
    const clipboard = (await me.copy())!;
    me.input({ does: 'cut' });
    expect(me.document.slides[0]!.shapes).toEqual([]);
    await me.paste(clipboard);
    expect(me.document.slides[0]!.shapes).toMatchObject([{ type: 'shape', fill: red, frame: { width: 200 } }]);
    expect(me.selected).toBe('0');
    const { 'text/html': html = '' } = clipboard;
    await me.paste({ 'text/html': `<!--StartFragment-->${html}` }); // all that some browsers take along
    expect(me.document.slides[0]!.shapes[1]).toMatchObject({ type: 'shape', fill: red });
  });

  test('cells go into cells, from a spreadsheet too, and the table grows', async () => {
    const me = at(on(grid(2, 2))), says = (row: number, column: number) => me.text(0, 'table', 'rows', row, 'cells', column);
    me.click([150, 120]);
    me.type('a');
    me.drag([[150, 120], [250, 120]]);
    const clipboard = (await me.copy())!;
    expect(clipboard['text/plain']).toBe('a\t');
    me.click([250, 160]);
    await me.paste(clipboard);
    expect([says(1, 1), says(1, 2), says(0, 0)]).toEqual(['a', '', 'a']);
    me.click([110, 120]);
    await me.paste({ 'text/html': '<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>', 'text/plain': '1\t2\n3\t4' });
    expect([says(0, 0), says(0, 1), says(1, 0), says(1, 1)]).toEqual(['1', '2', '3', '4']);
  });

  test('a picture out of a browser is the picture, not the page about it', async () => {
    const me = at(on()), png = encodePng({ width: 4, height: 2, data: new Uint8Array(32).fill(200) });
    await me.paste({ 'text/html': '<meta charset="utf-8"><img src="https://example.com/x.png">' }, [new File([png], 'x.png', { type: 'image/png' })]);
    expect(me.document.slides[0]!.shapes).toMatchObject([{ type: 'picture' }]);
  });

  test('what is not ours is not believed to be', async () => {
    const me = at(on()), type = 'application/x-tenoffice-slides+json';
    for (const source of ['', '{', '{"tenoffice":1}', '{"tenoffice":1,"text":{"blocks":[7]}}', '{"tenoffice":1,"clip":{"kind":"drawings","content":{"slides":[]}}}', '{"tenoffice":1,"clip":{"kind":"drawings","content":{"slides":[{"id":"1"}]}}}']) {
      await me.paste({ [type]: source });
    }
    expect(me.document.slides[0]!.shapes).toEqual([]);
  });
});

test('nothing breaks when what somebody works in is taken away', () => {
  const me = at(on(box('2', 100, 100, 'one two'), filled('3', 400, 100)));
  const release = me.hold([[410, 110], [450, 150]]);
  me.other(() => ({ ops: [{ path: ['slides', 0, 'shapes'], at: 1, remove: 1, insert: [] }] }));
  expect(() => me.shown).not.toThrow();
  release();
  expect(me.document.slides[0]!.shapes).toHaveLength(1);
  const writing = me.hold([letter(me, [0], 1), letter(me, [0], 3)]);
  me.other(() => ({ ops: [{ path: ['slides', 0, 'shapes'], at: 0, remove: 1, insert: [] }] }));
  writing();
  expect(me.document.slides[0]!.shapes).toEqual([]);
});

test('drawings are copied for texts and sheets too, and come from there', async () => {
  const me = at(on(box('2', 100, 100, 'one')));
  me.click([102, 102]);
  me.press({ does: 'escape' });
  me.click([102, 102]);
  const { [DRAWINGS_TYPE]: shared = '' } = (await me.copy())!;
  await me.paste({ [DRAWINGS_TYPE]: shared });
  expect([me.selected, me.text(1), me.document.slides[0]!.shapes[1]!.frame!.x]).toEqual(['1', 'one', 480 - me.document.slides[0]!.shapes[1]!.frame!.width / 2]);
  await me.paste({ [DRAWINGS_TYPE]: shared.replace('"width"', '"wide"'), 'text/plain': 'two' }); // which is no drawing
  expect(me.text(2)).toBe('two');
});
