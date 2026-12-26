import { expect, test } from 'vitest';
import { get } from '../../core/document/op.ts';
import type { Shape } from '../../core/drawing/model.ts';
import { rangeOf } from '../../core/text/edit/index.ts';
import { paragraph, plainText, richText, run, type RichText } from '../../core/text/text.ts';
import { insertDrawings } from '../edit/drawings.ts';
import { environment } from '../layout/testing.ts';
import type { SheetDrawing } from '../model.ts';
import { isText } from './index.ts';
import { sit } from './testing.ts';

// 200 to 300 across and 50 to 90 down in the window, with room for 5 points around the text.
const frame = { x: 200, y: 50, width: 100, height: 40 }, WORDS = richText([paragraph('some words'), paragraph('more')]);
const shape = (more: Partial<Shape>, at = frame): SheetDrawing => ({ anchor: at, drawing: { type: 'shape', id: '9', frame: at, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FFFFFF' } }, ...more } }) as SheetDrawing;
async function begin(...drawings: SheetDrawing[]) {
  const desk = sit({ cells: { A1: 1 }, drawings }, 'A1'), { editor, input } = desk, { window } = desk.view(), { x, y } = window.cells;
  await input.drawings();
  return {
    ...desk,
    at: (left: number, top: number): readonly [number, number] => [x + left, y + top], // on the sheet
    drawing: (index = 0) => editor.document.sheets[0]!.drawings![index]!,
    // What stands in the shape, with the caret or what is selected.
    written() {
      const { selection, document } = editor;
      if (!isText(selection!)) return undefined;
      const { path, from, to } = rangeOf(document, selection), text = plainText(get(document, path) as RichText);
      return `${text.slice(0, from)}${from === to ? '|' : `[${text.slice(from, to)}]`}${text.slice(to)}`;
    },
  };
}

test('a click on the letters of a text box puts the caret there, a second one selects the word, and dragging selects', async () => {
  const desk = await begin(shape({ textBox: true, text: WORDS })), { at } = desk;
  desk.drag([at(203, 55)]);
  expect(desk.written()).toMatch(/^\|?s?\|?ome words\nmore/);
  desk.drag([at(212, 58)], { clicks: 2 });
  expect(desk.written()).toMatch(/^\[some ?\] ?words/);
  desk.drag([at(204, 57), at(299, 88)]);
  expect(desk.written()).toBe('[some words\nmore]');
  expect(desk.input.cursor({ clientX: at(212, 58)[0], clientY: at(212, 58)[1] } as MouseEvent)).toBe('text');
  desk.drag(['A3']);
  expect(desk.selected()).toBe('A3 A3');
});

test('an empty text box that nothing is seen of is written in where one clicks in it', async () => {
  const { textBox } = await import('../../core/drawing/edit/insert.ts'), desk = await begin(), { editor, at } = desk;
  editor.apply(insertDrawings(editor.document, 0, [textBox(frame)], environment.fonts).ops);
  desk.drag([at(250, 70)]);
  expect(desk.written()).toBe('|');
});

test('what is being written in a cell goes in before somebody writes in a shape, or stays if it cannot', async () => {
  const desk = await begin(shape({ textBox: true, text: richText('') })), { at } = desk;
  desk.type('12');
  desk.drag([at(210, 60)]);
  expect([desk.value('A1'), desk.written(), desk.writing.editing]).toEqual([12, '|', undefined]);
  desk.drag(['A2']);
  desk.type('=1+)');
  desk.drag([at(210, 60)]);
  expect([desk.written(), desk.text(), desk.selected()]).toEqual([undefined, '=1+)|', 'A2 A2']);
  desk.press({ does: 'drawings' });
  expect(desk.selected()).toBe('A2 A2');
});

test('another shape is selected first, and the next click goes into its text', async () => {
  const desk = await begin(shape({ text: WORDS })), { at, editor } = desk;
  desk.drag([at(212, 58)]);
  expect(editor.selection).toEqual({ drawings: [{ path: ['sheets', 0, 'drawings', 0, 'drawing'] }] });
  desk.drag([at(212, 58), at(222, 68)]); // moved, not written in
  expect(desk.drawing().anchor).toMatchObject({ x: 210, y: 60 });
  desk.drag([at(222, 68)]);
  expect(desk.written()).toContain('|');
});

test('typing, Enter and Escape in a selected shape', async () => {
  const desk = await begin(shape({ text: WORDS }), shape({}, { ...frame, y: 120 })), { at, editor } = desk;
  desk.drag([at(212, 58)]);
  desk.type('!');
  expect(desk.written()).toBe('some words\nmore!|');
  desk.enter();
  desk.type('x\ny');
  desk.press({ does: 'tab', back: false });
  expect(desk.written()).toBe('some words\nmore!\nx\ny\t|');
  desk.press({ does: 'escape' });
  expect(editor.selection).toMatchObject({ drawings: [{ path: ['sheets', 0, 'drawings', 0, 'drawing'] }] });
  desk.press({ does: 'escape' });
  expect(desk.selected()).toBe('A1 A1');
  desk.drag([at(250, 140)]); // without any text yet
  desk.press({ does: 'edit' });
  desk.type('new');
  expect(desk.written()).toBe('new|');
  desk.does({ does: 'delete', unit: 'letter', direction: -1 });
  expect(desk.written()).toBe('ne|');
  while (editor.canUndo) editor.undo();
  expect(desk.drawing(1).drawing).not.toHaveProperty('text');
});

test('arrows go by the lines as they are laid out', async () => {
  const desk = await begin(shape({ textBox: true, text: richText([paragraph('one two three four five six')]), body: { insetLeft: 0 } }, { ...frame, width: 60 })), { at } = desk;
  desk.drag([at(201, 56)]);
  desk.press({ does: 'move', to: 'home', extend: false });
  expect(desk.written()).toMatch(/^\|one/);
  desk.move('down');
  const second = desk.written()!.indexOf('|');
  expect(second).toBeGreaterThan(4);
  desk.move('end', true);
  expect(desk.written()!.indexOf('[')).toBe(second);
  desk.move('up');
  desk.press({ does: 'move', to: 'end', reach: 'far', extend: false });
  expect(desk.written()).toBe('one two three four five six|');
  desk.press({ does: 'move', to: 'left', reach: 'far', extend: true });
  expect(desk.written()).toBe('one two three four five [six]');
});

test('what is formatted: the letters that are selected, or all in the shapes that are', async () => {
  const desk = await begin(shape({ text: richText([paragraph([run('a', { bold: true }), run('b')])]) })), { at } = desk, content = () => (desk.drawing().drawing as Shape).text!.blocks;
  desk.drag([at(212, 58)]);
  desk.does({ does: 'toggle', what: 'bold' });
  desk.does({ does: 'align', to: 'center' });
  expect(content()).toMatchObject([{ props: { align: 'center' }, content: [{ text: 'ab', props: { bold: true } }] }]);
  desk.press({ does: 'edit' });
  desk.press({ does: 'move', to: 'left', extend: true });
  desk.does({ does: 'toggle', what: 'bold' });
  expect(content()).toMatchObject([{ content: [{ text: 'a', props: { bold: true } }, { text: 'b' }] }]);
});

test('a shape that fits its text grows with it, on its cells', async () => {
  const desk = await begin(shape({ textBox: true, text: richText('a'), body: { fit: { type: 'shape' } } })), { at } = desk, height = () => (desk.drawing().anchor as { readonly height: number }).height;
  desk.drag([at(203, 57)]);
  desk.press({ does: 'move', to: 'end', extend: false });
  desk.type('b');
  const one = height();
  for (let i = 0; i < 4; i++) desk.enter();
  expect(height()).toBeGreaterThan(one + 40);
  expect(desk.drawing().anchor).toMatchObject({ x: 200, y: 50 });
});

test('a new text box is written in at once', async () => {
  const desk = await begin(), { at, input } = desk, { textBox } = await import('../../core/drawing/edit/insert.ts');
  (await input.drawings()).draw({ make: (frame) => textBox(frame) });
  desk.drag([at(100, 100), at(180, 130)]);
  expect(desk.written()).toBe('|');
  desk.type('here');
  expect(plainText((desk.drawing().drawing as Shape).text!)).toBe('here');
});

test('letters go from shape to shape as they look, and to cells as text', async () => {
  const desk = await begin(shape({ textBox: true, text: richText([paragraph([run('red', { color: { rgb: 'FF0000' } })])]) }), shape({ textBox: true, text: richText('b') }, { ...frame, y: 120 })), { at } = desk;
  desk.drag([at(205, 58)], { clicks: 2 });
  const clipboard = desk.copy();
  expect(clipboard).toMatchObject({ 'text/plain': 'red', 'text/html': expect.stringMatching(/color:\s*#?(ff0000|rgb\(255)/i) });
  desk.drag([at(203, 128)]);
  desk.press({ does: 'move', to: 'end', extend: false });
  await desk.paste(clipboard);
  expect((desk.drawing(1).drawing as Shape).text!.blocks).toMatchObject([{ content: [{ text: 'b' }, { text: 'red', props: { color: { rgb: 'FF0000' } } }] }]);
  desk.drag(['A3']);
  await desk.paste(clipboard);
  expect(desk.value('A3')).toBe('red');
});

test('nobody writes where a cell is shown, or in a shape whose text is locked', async () => {
  const desk = await begin(shape({ textBox: true, text: richText('a'), formula: 'A1' }), shape({ textBox: true, text: richText('b'), locks: ['text'] }, { ...frame, y: 120 })), { at } = desk;
  for (const y of [58, 128]) {
    desk.drag([at(203, y)], { clicks: 2 });
    desk.press({ does: 'edit' });
    expect(desk.written()).toBeUndefined();
  }
});

test('the caret is told in the window, and what somebody else writes leaves it at its letter', async () => {
  const desk = await begin(shape({ textBox: true, text: richText('ab') })), { at, input, editor } = desk;
  desk.drag([at(203, 58)]);
  desk.press({ does: 'move', to: 'end', extend: false });
  const { from, to } = input.caret!, [left, top] = at(200, 50);
  expect(from[0]).toBeGreaterThan(left);
  expect(from[1]).toBeGreaterThanOrEqual(top);
  expect(to[1]).toBeGreaterThan(from[1] + 8);
  desk.change((document) => ({ ops: [{ path: ['sheets', 0, 'drawings', 0, 'drawing', 'text'], delta: [{ insert: 'xy' }] }], selection: { path: ['sheets', 0, 'grid'], ranges: 'A1', active: 'A1' } as never }));
  expect(desk.written()).toBe('xyab|');
  editor.undo();
  expect(plainText((desk.drawing().drawing as Shape).text!)).toBe('xyab');
});
