import { expect, test } from 'vitest';
import { get } from '../../core/document/op.ts';
import { resize, rotate, setLook } from '../../core/drawing/edit/index.ts';
import { embedded, paragraph, run } from '../../core/text/text.ts';
import type { Anchor, InlineDrawing, Note, WordDocument } from '../model.ts';
import { deleteDrawings, editDrawingList, inText, insertPicture, insertShape, insertTextBox, moveDrawing, reorder, selectedDrawing, setWrapping } from './drawings.ts';
import { at, document, done, shown, table } from './testing.ts';
import { applyAll } from '../../core/document/op.ts';

// A PNG's beginning, which says how large it is, in pixels.
function png(width: number, height: number): Uint8Array {
  const data = new Uint8Array(33);
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(data.buffer).setUint32(16, width);
  new DataView(data.buffer).setUint32(20, height);
  data.set([8, 6], 24);
  return data;
}
const float = (x: number, y: number, z = 1): Anchor => ({ x: { relativeTo: 'column', offset: x }, y: { relativeTo: 'paragraph', offset: y }, wrap: 'square', z });
const shape = (id: string, anchor?: Anchor) => embedded({ type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 50, height: 20 } }, ...(anchor && { anchor }) } as InlineDrawing);
const one = document([paragraph([run('ab'), shape('1', float(10, 20)), run('cd')]), paragraph('ef')]);
const selected = { drawings: [{ path: ['body', 2, 'drawing'] }] };
const embed = (value: WordDocument, path: readonly (string | number)[] = ['body', 2]) => get(value, path) as InlineDrawing;

test('a duplicate takes its own place beside the original and has its own id', () => {
  const change = editDrawingList(one, selected, 'duplicate'), after = applyAll(one, change.ops);
  expect(shown(after)).toBe('ab<drawing><drawing>cd\nef');
  expect(change.selection.drawings[0]!.path).toEqual(['body', 3, 'drawing']);
  const copy = embed(after, ['body', 3]);
  expect(copy.drawing.id).not.toBe(embed(one).drawing.id);
  expect(copy.drawing.frame).toEqual(embed(one).drawing.frame);
  expect(copy.anchor).toMatchObject({ x: { offset: 28 }, y: { offset: 38 } });
});

test('group and ungroup operate on the drawings, leaving the words between them alone', () => {
  const before = document([paragraph([run('ab'), shape('1', float(30, 10)), run('words'), shape('2', float(10, 20))])]);
  const group = editDrawingList(before, { drawings: [...selected.drawings, { path: ['body', 8, 'drawing'] }] }, 'group');
  const together = applyAll(before, group.ops);
  expect(shown(together)).toBe('ab<drawing>words');
  expect(embed(together).drawing).toMatchObject({ type: 'group', frame: { width: 70, height: 30 } });
  expect(embed(together).anchor).toMatchObject({ x: { offset: 10 }, y: { offset: 10 } });
  const split = editDrawingList(together, group.selection, 'ungroup');
  const after = applyAll(together, split.ops);
  expect(shown(after)).toBe('ab<drawing><drawing>words');
  expect(embed(after).anchor).toMatchObject({ x: { offset: 30 }, y: { offset: 10 } });
  expect(embed(after, ['body', 3]).anchor).toMatchObject({ x: { offset: 10 }, y: { offset: 20 } });
  expect(split.selection.drawings).toHaveLength(2);
});

test('a picture is as large as it says, or as there is room for', () => {
  const start = document('ab'), small = done(start, insertPicture(start, at(start, 'a|b'), { type: 'image/png', data: png(96, 48) })).document;
  expect(shown(small)).toBe('a<drawing>b');
  expect(embed(small, ['body', 1]).drawing.frame).toMatchObject({ width: 72, height: 36 });
  expect(Object.values(small.media)).toHaveLength(1);
  expect(embed(done(start, insertPicture(start, at(start, 'a|b'), { type: 'image/png', data: png(9600, 960) })).document, ['body', 1]).drawing.frame).toMatchObject({ width: 468, height: 46.8 });
});

test('the same picture twice is one file', () => {
  const start = document('ab'), media = { type: 'image/png', data: png(10, 10) }, once = done(start, insertPicture(start, at(start, 'a|b'), media));
  expect(Object.keys(done(once.document, insertPicture(once.document, once.selection, { ...media, data: png(10, 10) })).document.media)).toHaveLength(1);
});

test('a text box is not put into another one, nor into a note', () => {
  const size = { width: 30, height: 30 }, first = done(one, insertTextBox(one, at(one, '|ef'), size, 'x')), inside = { path: ['body', 6, 'drawing', 'text'], offset: 1 };
  const { document: both } = done(first.document, insertTextBox(first.document, { anchor: inside, focus: inside }, size, 'y'));
  expect([6, 7].map((i) => embed(both, ['body', i]).drawing)).toMatchObject([{ text: { blocks: [{ content: [{ text: 'x' }] }] } }, { text: { blocks: [{ content: [{ text: 'y' }] }] } }]);
  const noted = document([paragraph([run('ab'), embedded({ type: 'footnote', content: document('n').body } as Note), run('c')])]), there = { path: ['body', 2, 'content'], offset: 1 };
  expect(shown(done(noted, insertTextBox(noted, { anchor: there, focus: there }, size, 'y')).document)).toBe('ab<footnote><drawing>c');
});

test('shapes float, above those that are there', () => {
  const after = done(one, insertShape(one, at(one, '|ef'), 'ellipse', { width: 30, height: 30 })).document;
  expect(embed(after, ['body', 6])).toMatchObject({ anchor: { z: 2, wrap: 'none' }, drawing: { geometry: { preset: 'ellipse' }, frame: { width: 30 } } });
  expect(embed(done(one, insertTextBox(one, at(one, '|ef'), { width: 30, height: 30 }, 'x')).document, ['body', 6])).toMatchObject({ anchor: { wrap: 'square' }, margin: { left: 9 }, drawing: { textBox: true } });
});

test('into the line and out of it', () => {
  const inline = applyAll(one, setWrapping(one, selected, 'inline').ops);
  expect(embed(inline).anchor).toBeUndefined();
  expect(embed(applyAll(inline, setWrapping(inline, selected, 'tight', { x: 5, y: 6 }).ops))).toMatchObject({ anchor: { wrap: 'tight', x: { offset: 5 }, y: { offset: 6 } }, margin: { left: 9 } });
  expect(embed(applyAll(one, setWrapping(one, selected, 'behind').ops)).anchor).toMatchObject({ wrap: 'none', behind: true });
});

test('resized at its top left, it is the anchor that moves', () => {
  const after = applyAll(one, inText(one, selected, (document, selection) => resize(document, selection, 'nw', [-10, -5])).ops);
  expect([embed(after).drawing.frame, embed(after).anchor!.x.offset, embed(after).anchor!.y.offset]).toEqual([{ x: 0, y: 0, width: 60, height: 25 }, 0, 15]);
  expect(embed(applyAll(one, inText(one, selected, (document, selection) => rotate(document, selection, 90)).ops)).drawing.frame!.rotation).toBe(90);
});

test('dragged within its paragraph and to another', () => {
  const to = { x: { relativeTo: 'column', offset: 1 }, y: { relativeTo: 'paragraph', offset: 2 } } as const;
  const near = moveDrawing(one, selected, { path: ['body'], offset: 0 }, to);
  expect([shown(applyAll(one, near.ops)), embed(applyAll(one, near.ops)).anchor!.x.offset]).toEqual(['ab<drawing>cd\nef', 1]);
  const far = moveDrawing(one, selected, { path: ['body'], offset: 6 }, to);
  expect([shown(applyAll(one, far.ops)), far.selection]).toEqual(['abcd\n<drawing>ef', { drawings: [{ path: ['body', 5, 'drawing'] }] }]);
});

test('dragged into a cell that comes after it', () => {
  const start = document([paragraph([run('a'), shape('1', float(0, 0))]), table([['b']])]);
  const { ops, selection } = moveDrawing(start, { drawings: [{ path: ['body', 1, 'drawing'] }] }, { path: ['body', 3, 'rows', 0, 'cells', 0, 'content'], offset: 1 }, float(1, 2)), after = applyAll(start, ops);
  expect(shown(after)).toBe('a\n[b<drawing>]\n');
  expect(get(after, selection.drawings[0]!.path)).toMatchObject({ id: '1' });
});

test('the room in the line is that of its shadow, for as long as it has one', () => {
  const start = document([paragraph([run('ab'), shape('1'), run('cd')])]), shadow = { color: { rgb: '000000' }, blur: 6, distance: 0, direction: 0 };
  const lit = applyAll(start, inText(start, selected, (value, selection) => setLook(value, selection, { effects: { outerShadow: shadow } })).ops);
  expect(embed(lit).overhang).toMatchObject({ left: 6, top: 6 });
  const wider = applyAll(lit, inText(lit, selected, (value, selection) => resize(value, selection, 'e', [30, 0])).ops);
  expect(embed(wider).overhang).toEqual(embed(lit).overhang);
  expect(embed(applyAll(lit, inText(lit, selected, (value, selection) => setLook(value, selection, { effects: null })).ops)).overhang).toBeUndefined();
});

test('to the front and the back', () => {
  const start = document([paragraph([shape('1', float(0, 0, 1)), shape('2', float(0, 0, 2)), shape('3', float(0, 0, 3))])]);
  const order = (index: number, to: Parameters<typeof reorder>[2]): string => {
    const after = applyAll(start, reorder(start, { drawings: [{ path: ['body', index, 'drawing'] }] }, to).ops);
    return [0, 1, 2].map((i) => embed(after, ['body', i])).sort((a, b) => a.anchor!.z! - b.anchor!.z!).map(({ drawing }) => drawing.id).join('');
  };
  expect([order(0, 'front'), order(2, 'back'), order(0, 'forward'), order(2, 'backward'), order(2, 'front')]).toEqual(['231', '312', '213', '132', '123']);
});

test('the drawing that is selected, and deleting it', () => {
  expect(selectedDrawing(one, { anchor: { path: ['body'], offset: 2 }, focus: { path: ['body'], offset: 3 } })).toEqual(selected);
  expect(selectedDrawing(one, at(one, '[ef]'))).toBeUndefined();
  expect(shown(applyAll(one, deleteDrawings(one, selected)!.ops))).toBe('abcd\nef');
});
