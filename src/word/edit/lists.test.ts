import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { isParagraph, paragraph } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { labelsOf } from '../resolve/index.ts';
import { continueList, indentList, listIn, modifyListLevel, numberLevels, outlineLevels, restartList, setListLevel, toggleList } from './lists.ts';
import { at, document, done, table, tableIn } from './testing.ts';

// The paragraphs of the body with their numbers.
function numbered(value: WordDocument): string[] {
  const labels = labelsOf(value, value.body).paragraphs;
  return value.body.blocks.flatMap((block, i) => (isParagraph(block) ? [`${labels.get(i)?.text.replace('\uf0b7', '•') ?? ''} ${block.content.map(({ text }) => text).join('')}`.trim()] : []));
}
const props = (value: WordDocument, index = 0) => value.body.blocks[index]! as ReturnType<typeof paragraph>;

test('bullets on and off again', () => {
  const start = document('a\nb\nc'), on = done(start, toggleList(start, at(start, '[a\nb]'), 'bullet'));
  expect(numbered(on.document)).toEqual(['• a', '• b', 'c']);
  expect(props(on.document).props.style).toBe('ListParagraph');
  expect(done(on.document, toggleList(on.document, on.selection, 'bullet')).document.body).toEqual(start.body);
});

test('numbers go on with the list next to them', () => {
  const start = document('a\nb\nc'), one = done(start, toggleList(start, at(start, '|a'), 'number')).document;
  const two = done(one, toggleList(one, at(one, '[b\nc]'), 'number')).document;
  expect(numbered(two)).toEqual(['1. a', '2. b', '3. c']);
  expect(Object.keys(two.lists)).toHaveLength(1);
});

test('lists apart from each other count for themselves', () => {
  const start = document('a\nb\nc'), one = done(start, toggleList(start, at(start, '|a'), 'number')).document;
  expect(numbered(done(one, toggleList(one, at(one, '|c'), 'number')).document)).toEqual(['1. a', 'b', '1. c']);
});

test('empty lines between items are none, unless there is nothing else', () => {
  const start = document('a\n\nb'), after = done(start, toggleList(start, at(start, '[a\n\nb]'), 'number')).document;
  expect(numbered(after)).toEqual(['1. a', '', '2. b']);
  const empty = document('');
  expect(numbered(done(empty, toggleList(empty, { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } }, 'number')).document)).toEqual(['1.']);
});

test('bullets become numbers and keep their levels', () => {
  const start = document('a\nb'), bullets = done(start, toggleList(start, at(start, '[a\nb]'), 'bullet')).document;
  const deeper = done(bullets, indentList(bullets, at(bullets, '|b'), 1)).document;
  expect(numbered(done(deeper, toggleList(deeper, at(deeper, '[a\nb]'), 'number')).document)).toEqual(['1. a', 'a. b']);
});

test('levels: down, up, and no further', () => {
  const start = document('a\nb\nc'), list = done(start, toggleList(start, at(start, '[a\nb\nc]'), 'number', outlineLevels())).document;
  const down = done(list, indentList(list, at(list, '[b\nc]'), 1)).document;
  expect(numbered(down)).toEqual(['1. a', '1.1. b', '1.2. c']);
  expect(numbered(done(down, setListLevel(down, at(down, '|c'), 2)).document)).toEqual(['1. a', '1.1. b', '1.1.1. c']);
  expect(indentList(list, at(list, '|a'), -1).ops).toEqual([]);
});

test('a level that goes with a style changes the style', () => {
  const styles: WordDocument['styles'] = {
    H1: { type: 'paragraph', name: 'heading 1', paragraph: { list: { id: 'l', level: 0 } } }, H2: { type: 'paragraph', name: 'heading 2', paragraph: { list: { id: 'l', level: 1 } } },
  };
  const levels = outlineLevels().map((level, i) => (i < 2 ? { ...level, style: `H${i + 1}` } : level));
  const start = document([paragraph('a', { style: 'H1' }), paragraph('b', { style: 'H1' })], { styles, lists: { l: { definition: 'd' } }, listDefinitions: { d: { levels } } });
  const after = done(start, indentList(start, at(start, '|b'), 1)).document;
  expect(props(after, 1).props).toEqual({ style: 'H2' });
  expect(numbered(after)).toEqual(['1. a', '1.1. b']);
});

test('starting again, at a number, and going on after all', () => {
  const start = document('a\nb\nc\nd'), list = done(start, toggleList(start, at(start, '[a\nb\nc\nd]'), 'number')).document;
  const again = done(list, restartList(list, at(list, '|c'))).document;
  expect(numbered(again)).toEqual(['1. a', '2. b', '1. c', '2. d']);
  expect(numbered(done(list, restartList(list, at(list, '|b'), 7)).document)).toEqual(['1. a', '7. b', '8. c', '9. d']);
  expect(numbered(done(again, continueList(again, at(again, '|c'))).document)).toEqual(['1. a', '2. b', '3. c', '4. d']);
});

test('the format of a level, in all of the list', () => {
  const start = document('a\nb'), list = done(start, toggleList(start, at(start, '[a\nb]'), 'number', numberLevels(['upperRoman'], '(%)'))).document;
  expect(numbered(list)).toEqual(['(I) a', '(II) b']);
  const { ops } = modifyListLevel(list, at(list, '|a'), { format: 'upperLetter', text: '%1)' });
  expect(ops).toHaveLength(2);
  expect(numbered(applyAll(list, ops))).toEqual(['A) a', 'B) b']);
});

test('in the cells of a table', () => {
  const start = document([table([['a', 'b'], ['c', 'd']])]), after = done(start, toggleList(start, at(start, '[a', 'c]'), 'bullet')).document;
  expect(tableIn(after).rows.map(({ cells }) => cells.map(({ content }) => (content.blocks[0] as ReturnType<typeof paragraph>).props.list !== undefined))).toEqual([[true, false], [true, false]]);
  expect(listIn(after, at(after, '|a'))).toMatchObject({ kind: 'bullet', level: 0 });
  expect(listIn(after, at(after, '[a', 'b]'))).toBeUndefined();
});
