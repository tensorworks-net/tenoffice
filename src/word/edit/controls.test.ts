import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { embedded, paragraph, run, type Paragraph } from '../../core/text/text.ts';
import type { ControlStart, FieldStart, WordDocument } from '../model.ts';
import { get } from '../../core/document/op.ts';
import { chooseItem, controlsAt, insertControl, removeControl, setControlDate, setFormField, toggleCheckbox } from './controls.ts';
import { at, document, done, shown } from './testing.ts';
import { backspace, deleteForward, deleteSelection, enter, typeText } from './text.ts';
import { toggleText } from './format.ts';
import { paste } from './clipboard/paste.ts';
import { tracked } from './track.ts';

const controlled = (control: Partial<ControlStart> & Pick<ControlStart, 'kind'>, text = 'x') =>
  document([paragraph([run('a'), embedded({ type: 'controlStart', ...control } as ControlStart), run(text, { bold: true }), embedded({ type: 'controlEnd' }), run('b')])]);
const path = ['body', 1], here = at(document(''), '|'), startOf = (value: WordDocument) => get(value, path) as ControlStart;

test('a new one has a prompt, which goes when something is typed', () => {
  const start = document('ab'), made = done(start, insertControl(start, at(start, 'a|b'), { kind: 'text' }));
  expect(made.text).toBe('a<controlStart>Click or tap here to enter text.<controlEnd>b');
  expect(startOf(made.document)).toMatchObject({ placeholder: true, kind: 'text' });
  const typed = done(made.document, typeText(made.document, made.selection, 'x')).document;
  expect(shown(typed)).toBe('a<controlStart>x<controlEnd>b');
  expect([startOf(typed).placeholder, (typed.body.blocks[0] as Paragraph).content[2]!.props]).toEqual([undefined, {}]);
});

test('around text and around paragraphs', () => {
  const start = document('ab\ncd\nef');
  expect(done(start, insertControl(start, at(start, 'a[b]'), { kind: 'richText' })).text).toBe('a<controlStart>b<controlEnd>\ncd\nef');
  expect(done(start, insertControl(start, at(start, 'a[b\nc]d'), { kind: 'richText' })).text).toBe('<controlStart>\nab\ncd\n<controlEnd>\nef');
});

test('ticking a box', () => {
  const start = document('ab'), box = done(start, insertControl(start, at(start, 'a|b'), { kind: 'checkbox' })).document;
  expect(shown(box)).toBe('a<controlStart>\u2610<controlEnd>b');
  const ticked = applyAll(box, toggleCheckbox(box, here, path).ops);
  expect([shown(ticked), startOf(ticked).checked]).toEqual(['a<controlStart>\u2612<controlEnd>b', true]);
  expect(shown(applyAll(ticked, toggleCheckbox(ticked, here, path).ops))).toBe(shown(box));
});

test('choosing an item and a date', () => {
  const list = controlled({ kind: 'dropdown', items: [{ text: 'One', value: '1' }], placeholder: true });
  const chosen = applyAll(list, chooseItem(list, here, path, '1').ops);
  expect([shown(chosen), startOf(chosen).placeholder]).toEqual(['a<controlStart>One<controlEnd>b', undefined]);
  expect(() => chooseItem(list, here, path, '2')).toThrow("There is no item '2' in the list");
  expect(() => toggleCheckbox(list, here, path)).toThrow('There is no checkbox at body/1');
  const date = controlled({ kind: 'date', date: { format: 'd.M.yyyy' } }), set = applyAll(date, setControlDate(date, here, path, '2024-05-06', '6.5.2024').ops);
  expect([shown(set), startOf(set).date]).toEqual(['a<controlStart>6.5.2024<controlEnd>b', { format: 'd.M.yyyy', value: '2024-05-06' }]);
  expect((set.body.blocks[0] as Paragraph).content[2]!.props).toEqual({ bold: true });
});

test('taken away, with what is in it or without', () => {
  const start = controlled({ kind: 'text' });
  expect(controlsAt(start, at(start, 'x|')).map(({ path }) => path)).toEqual([path]);
  expect(shown(applyAll(start, removeControl(start, here, path).ops))).toBe('axb');
  expect(shown(applyAll(start, removeControl(start, here, path, true).ops))).toBe('ab');
});

test('the fields of old forms', () => {
  const field = (form: FieldStart['form']) => document([paragraph([run('a'), embedded({ type: 'fieldStart', instruction: 'FORM', form } as FieldStart), run('x', { bold: true }), embedded({ type: 'fieldEnd' })])]);
  const box = field({ type: 'checkbox' }), text = field({ type: 'text', maxLength: 3 });
  expect(get(applyAll(box, setFormField(box, here, path, true).ops), path)).toMatchObject({ form: { checked: true } });
  expect(shown(applyAll(text, setFormField(text, here, path, 'abcd').ops))).toBe('a<fieldStart>abc<fieldEnd>');
});

test('no control is half in another', () => {
  const start = document('one\ntwo\nthree'), { document: inner } = done(start, insertControl(start, at(start, 'o[ne\nt]wo'), { kind: 'text' }));
  expect(insertControl(inner, at(inner, 'w[o', 't]hree'), { kind: 'richText' }).ops).toEqual([]);
  expect(insertControl(inner, at(inner, 'n[e', 'w]o'), { kind: 'text' }).ops).toEqual([]);
});

test('one that is emptied shows its prompt again, which a first key selects and a second one deletes', () => {
  const start = controlled({ kind: 'text', id: '1' }), empty = done(start, backspace(start, at(start, 'x|')));
  expect([empty.text, startOf(empty.document).placeholder]).toEqual(['a<controlStart>Click or tap here to enter text.<controlEnd>b', true]);
  expect(done(empty.document, typeText(empty.document, empty.selection, 'y')).text).toBe('a<controlStart>y<controlEnd>b');
  const { ops, selection } = deleteForward(empty.document, empty.selection);
  expect(ops).toEqual([]);
  expect(done(empty.document, backspace(empty.document, selection)).text).toBe('ab');
});

test('while the deletion is only recorded, there is no prompt', () => {
  const start = controlled({ kind: 'text' }), here = at(start, 'x|'), { document: after, text } = done(start, tracked(start, here, backspace(start, here), { author: 'Ann' }));
  expect([text, startOf(after).placeholder]).toEqual(['a<controlStart>x<controlEnd>b', undefined]);
});

test('plain text has one look and one line, or several where it says so', () => {
  const one = controlled({ kind: 'text' }, 'xy'), more = controlled({ kind: 'text', multiline: true }, 'xy');
  expect(enter(one, at(one, 'x|y')).ops).toEqual([]);
  expect(done(more, enter(more, at(more, 'x|y'))).text).toBe('a<controlStart>x\vy<controlEnd>b');
  expect(done(one, paste(one, at(one, 'x|y'), document([paragraph([run('1', { italic: true })]), paragraph('2')]))).text).toBe('a<controlStart>x1 2y<controlEnd>b');
  expect((done(one, toggleText(one, at(one, '[x]y'), 'italic')).document.body.blocks[0] as Paragraph).content[2]).toMatchObject({ text: 'xy', props: { italic: true } });
});

test('what is for choosing cannot be typed into, and the space bar ticks a box', () => {
  const list = controlled({ kind: 'dropdown', items: [] }), box = controlled({ kind: 'checkbox', checked: false });
  expect(typeText(list, at(list, 'x|'), 'y').ops).toEqual([]);
  expect(startOf(done(box, typeText(box, at(box, 'x|'), ' ')).document).checked).toBe(true);
});

test('a selection that begins or ends in a prompt means all of the control', () => {
  const start = controlled({ kind: 'text', placeholder: true }, 'choose');
  expect(done(start, typeText(start, at(start, '[a', 'cho]ose'), 'x')).text).toBe('xb');
  expect(done(start, deleteSelection(start, at(start, 'choo[se', 'b]'))).text).toBe('a');
  const plain = controlled({ kind: 'text' }, 'chosen');
  expect(done(plain, typeText(plain, at(plain, '[a', 'cho]sen'), 'x')).text).toBe('x<controlStart>sen<controlEnd>b');
});
