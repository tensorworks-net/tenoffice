import { expect, test } from 'vitest';
import { embedded, paragraph, run } from '../../core/text/text.ts';
import { NO_LIST } from '../../core/text/properties.ts';
import type { ControlStart, ListDefinition, Table, WordDocument } from '../model.ts';
import { move } from './move.ts';
import { at, caretIn, document, done, shown, table, tableIn } from './testing.ts';
import { backspace, canEdit, deleteForward, deleteSelection, enter, overtype, typeText } from './text.ts';

const levels: ListDefinition['levels'] = [0, 1].map((level) => ({ format: 'decimal', text: `%${level + 1}.`, paragraph: { indentStart: 36 * (level + 1), indentFirst: -18 } }));
const lists: Partial<WordDocument> = { listDefinitions: { d: { levels } }, lists: { l: { definition: 'd' } } };
const item = (text: string, level = 0) => paragraph(text, { list: { id: 'l', level } });
const firstProps = (value: WordDocument, index: number) => (value.body.blocks[index] as ReturnType<typeof paragraph>).props;

test('Enter in an empty list item goes up a level, then out of the list', () => {
  const start = document([item('a'), item('', 1), paragraph('b')], lists);
  const caret = { anchor: { path: ['body'], offset: 2 }, focus: { path: ['body'], offset: 2 } };
  const once = done(start, enter(start, caret));
  expect(firstProps(once.document, 1)).toEqual({ list: { id: 'l', level: 0 } });
  const twice = done(once.document, enter(once.document, once.selection));
  expect(firstProps(twice.document, 1)).toEqual({});
  expect(twice.text).toBe('a\n\nb');
});

test('Enter at the end of a heading begins ordinary text, within it another heading', () => {
  const start = document([paragraph('title', { style: 'Heading1' })]);
  expect(firstProps(done(start, enter(start, at(start, 'title|'))).document, 1)).toEqual({});
  expect(firstProps(done(start, enter(start, at(start, 'ti|tle'))).document, 1)).toEqual({ style: 'Heading1' });
});

test('Enter at the start of a table that begins the document makes room before it', () => {
  const start = document([table([['a', 'b']])]);
  expect(done(start, enter(start, at(start, '|a'))).text).toBe('\n[a|b]\n');
});

test('Backspace takes the number, then the indent, then joins', () => {
  let { document: now, selection } = { document: document([paragraph('x'), item('a')], lists), selection: undefined as never as ReturnType<typeof at> };
  selection = at(now, '|a');
  const steps = [0, 1, 2].map(() => {
    const step = done(now, backspace(now, selection));
    ({ document: now, selection } = step);
    return [step.text, now.body.blocks.length > 1 ? firstProps(now, 1) : undefined];
  });
  expect(steps).toEqual([['x\na', { indentStart: 36 }], ['x\na', {}], ['xa', undefined]]);
});

test('a list that comes from the style is switched off', () => {
  const start = document([paragraph('a', { style: 'L' })], { ...lists, styles: { L: { type: 'paragraph', name: 'L', paragraph: { list: { id: 'l', level: 0 } } } } });
  expect(firstProps(done(start, backspace(start, at(start, '|a'))).document, 0)).toEqual({ style: 'L', list: NO_LIST, indentStart: 36 });
});

test('a page number is deleted as one, a link letter by letter', () => {
  const field = (instruction: string) => document([paragraph([run('a'), embedded({ type: 'fieldStart', instruction } as never), run('12'), embedded({ type: 'fieldEnd' }), run('b')])]);
  const page = field('PAGE'), link = field('HYPERLINK "x"');
  expect(done(page, backspace(page, at(page, '12\ufffc|b'))).text).toBe('ab');
  expect(done(page, deleteForward(page, at(page, 'a|\ufffc'))).text).toBe('ab');
  expect(done(link, backspace(link, at(link, '12\ufffc|b'))).text).toBe('a<fieldStart>1<fieldEnd>b');
});

test('typing takes the place of a placeholder', () => {
  const control: ControlStart = { type: 'controlStart', kind: 'text', placeholder: true, character: { bold: true } };
  const start = document([paragraph([run('a'), embedded(control), run('Click here', { style: 'PlaceholderText' }), embedded({ type: 'controlEnd' })])]);
  const after = done(start, typeText(start, at(start, 'Cl|ick'), 'x'));
  expect(after.text).toBe('a<controlStart>x<controlEnd>');
  expect(after.document.body.blocks[0]).toEqual(paragraph([run('a'), embedded({ type: 'controlStart', kind: 'text', character: { bold: true } } as never), run('x', { bold: true }), embedded({ type: 'controlEnd' })]));
});

test('typing over several cells writes in the first, deleting empties all', () => {
  const start = document([table([['ab', 'cd'], ['ef', 'gh']])]);
  const across = at(start, 'a[b', 'c]d');
  expect(done(start, typeText(start, across, 'x')).text).toBe('[x|cd / ef|gh]\n');
  expect(done(start, deleteSelection(start, across)).text).toBe('[| / ef|gh]\n');
  expect(done(start, backspace(start, at(start, 'e[f', 'c]d'))).text).toBe('[| / |]\n');
  expect(enter(start, across).ops).toEqual([]);
});

test('text from before a table into it takes the table as a whole', () => {
  const start = document([paragraph('one'), table([['a']]), paragraph('two')]);
  expect(done(start, deleteSelection(start, at(start, 'o[ne', 'a]'))).text).toBe('otwo');
});

test('Backspace after a table goes into it', () => {
  const start = document([table([['a', 'b']]), paragraph('c')]);
  const { ops, selection } = backspace(start, at(start, '|c'));
  expect(ops).toEqual([]);
  expect(caretIn(start, selection)).toBe('b|');
});

test('overtyping stops at the end of the paragraph', () => {
  const start = document('abc\nd');
  expect(done(start, overtype(start, at(start, 'ab|c'), 'xyz')).text).toBe('abxyz\nd');
  expect(done(start, overtype(start, at(start, '|abc'), 'xy')).text).toBe('xyc\nd');
});

test('the caret goes through cells and nested tables and out again', () => {
  const start = document([paragraph('x'), table([['a', { blocks: [paragraph('b'), table([['c']]), paragraph('')] }]]), paragraph('y')]);
  const seen: string[] = [];
  let selection = at(start, '|x');
  for (let i = 0; i < 12; i++) seen.push(caretIn(start, selection = move(start, selection, 'letter', 1)));
  expect(seen).toEqual(['x|', '|a', 'a|', '|b', 'b|', '|c', 'c|', '|', '|y', 'y|', 'y|', 'y|']);
  const back: string[] = [];
  for (let i = 0; i < 10; i++) back.push(caretIn(start, selection = move(start, selection, 'letter', -1)));
  expect(back).toEqual(['|y', '|', 'c|', '|c', 'b|', '|b', 'a|', '|a', 'x|', '|x']);
});

test('what is locked or protected cannot be edited', () => {
  const locked: ControlStart = { type: 'controlStart', kind: 'text', lock: 'content' };
  const start = document([paragraph([run('ab'), embedded(locked), run('cd'), embedded({ type: 'controlEnd' }), run('ef')])]);
  expect(['a|b', 'c|d', 'e|f'].map((place) => canEdit(start, at(start, place)))).toEqual([true, false, true]);
  const open = document([paragraph([run('ab'), embedded({ type: 'permissionStart', id: '1' } as never), run('cd'), embedded({ type: 'permissionEnd', id: '1' } as never), run('ef')])]);
  const protectedOne = { ...open, settings: { ...open.settings, protection: { type: 'readOnly', enforced: true } } } as WordDocument;
  expect(['a|b', 'c|d', 'e|f'].map((place) => canEdit(protectedOne, at(protectedOne, place)))).toEqual([false, true, false]);
});

test('tables are shown as they are', () => {
  const merged = document([table([[{ text: 'a', props: { span: 2 } }], [{ text: 'b', props: { merge: 'start' } }, 'c'], [{ props: { merge: 'continue' } }, 'd\ne']])]);
  expect(shown(merged)).toBe('[a~2 / b|c / ^|d¶e]\n');
  expect((tableIn(merged) as Table).columns).toEqual([100, 100]);
});
