import { expect, test } from 'vitest';
import { applyAll } from '../../../document/op.ts';
import { embedded, paragraph, plainText, run, type Paragraph, type RichText } from '../../text.ts';
import { caret, select, type TextSelection } from '../selection.ts';
import { inputOf, isTyping } from './kinds.ts';
import { fieldOf, isNothing, typeOver, typingOf, walk, type Field } from './typing.ts';

// A keyboard: puts a text in place of a part of the field, by what stands there, and leaves the caret where the | is.
type Key = readonly [old: string, text: string];
function keyed(text: RichText, selection: TextSelection, ...keys: readonly Key[]): { readonly text: RichText; readonly selection: TextSelection; readonly said: string } {
  let field = fieldOf(text, selection);
  for (const [old, by] of keys) {
    const at = old ? field.text.lastIndexOf(old, field.to) : field.from, place = by.indexOf('|'), put = by.replace('|', ''), whole = old ? old.length : field.to - field.from;
    const next = field.text.slice(0, at) + put + field.text.slice(at + whole), caret = place < 0 ? field.from + next.length - field.text.length : at + place, after: Field = { text: next, from: caret, to: caret };
    const edit = typeOver(text, selection, typingOf(field, after));
    [text, selection, field] = [applyAll(text, edit.ops) as RichText, edit.selection, after];
    expect(fieldOf(text, selection)).toEqual(after); // what the keyboard thinks is what there is
  }
  const { offset } = selection.focus, all = plainText(text, () => '\ufffc');
  return { text, selection, said: `${all.slice(0, offset)}|${all.slice(offset)}` };
}
const looks = ({ blocks }: RichText): unknown => (blocks[0] as Paragraph).content.map(({ text, props }) => [text, props.bold ?? false]);

const words: RichText = { blocks: [paragraph([run('one '), run('helo', { bold: true })]), paragraph('two')] };

test('letters, in place of what is selected as well', () => {
  expect(keyed(words, caret([], 3), ['', 'x|'], ['', 'y|']).said).toBe('onexy| helo\ntwo');
  expect(keyed(words, select([], 1, 11), ['', 'x|']).said).toBe('ox|o');
});

test('a word that was selected with the space behind it leaves that', () => {
  const text = { blocks: [paragraph('one two three')] };
  expect(keyed(text, select([], 4, 8), ['', 'x|'], ['', 'y|']).said).toBe('one xy| three');
  expect(keyed(text, select([], 5, 8), ['', 'x|']).said).toBe('one tx|three');
  expect(keyed(text, select([], 7, 8), ['', 'x|']).said).toBe('one twox|three');
});

test('a whole paragraph that was selected with its end leaves that', () => {
  const text = { blocks: ['one', 'two', '', 'three'].map((said) => paragraph(said)) };
  expect(keyed(text, select([], 4, 8), ['', 'x|']).said).toBe('one\nx|\n\nthree');
  expect(keyed(text, select([], 0, 8), ['', 'x|']).said).toBe('x|\n\nthree');
  expect(keyed(text, select([], 5, 8), ['', 'x|']).said).toBe('one\ntx|\nthree');
});

test('an accent and the letter it is for', () => {
  expect(keyed(words, caret([], 12), ['', '\u00b4|'], ['\u00b4', '\u00e9|']).said).toBe('one helo\ntwo\u00e9|');
});

test('Japanese: letters become syllables, those another sign, which is confirmed', () => {
  expect(keyed(words, caret([], 9), ['', 'k|'], ['k', '\u304b|'], ['\u304b', '\u304bn|'], ['\u304bn', '\u304b\u3093|'], ['\u304b\u3093', '\u611f|'], ['\u611f', '|\u6f22']).said).toBe('one helo\n|\u6f22two');
});

test('Android puts the word in anew with each letter: only what differs is touched', () => {
  const { text, said } = keyed(words, caret([], 8), ['helo', 'hello|'], ['hello', 'hello |']);
  expect(said).toBe('one hello |\ntwo');
  expect(looks(text)).toEqual([['one ', false], ['hello ', true]]);
});

test('a word further back is corrected, and the caret stays', () => {
  const { text, said } = keyed({ blocks: [paragraph([run('teh ', { bold: true }), run('cat')])] }, caret([], 7), ['teh', 'the']);
  expect(said).toBe('the cat|');
  expect(looks(text)).toEqual([['the ', true], ['cat', false]]);
});

test('letters are taken away, up to the paragraph before', () => {
  expect(keyed(words, caret([], 11), ['tw', '|'], ['\n', '|']).said).toBe('one helo|o');
});

test('one of several like letters is the one at the caret', () => {
  expect(typingOf({ text: 'aaa', from: 1, to: 1 }, { text: 'aaaa', from: 2, to: 2 })).toEqual({ from: 0, to: 0, text: 'a', select: [0, 0] });
  expect(typingOf({ text: 'aaa', from: 2, to: 2 }, { text: 'aa', from: 1, to: 1 })).toEqual({ from: -1, to: 0, text: '', select: [0, 0] });
});

test('a sign of two halves is replaced as one', () => {
  expect(typingOf({ text: '\u{1f600}', from: 2, to: 2 }, { text: '\u{1f601}', from: 2, to: 2 })).toMatchObject({ from: -2, text: '\u{1f601}' });
});

test('markers are not seen, objects are one sign, and what is selected far and wide is one too', () => {
  const text: RichText = { blocks: [paragraph([run('a'), embedded({ type: 'bookmarkStart' }), run('b'), embedded({ type: 'picture' }), embedded({ type: 'bookmarkEnd' })]), { type: 'table', block: true }, paragraph('x'.repeat(300))] };
  expect(fieldOf(text, caret([], 3))).toEqual({ text: `ab\ufffc\n\ufffc${'x'.repeat(300)}\n`, from: 2, to: 2 });
  expect(fieldOf(text, select([], 0, 250))).toMatchObject({ from: 0, to: 1 });
  expect([walk(text, 0, 2), walk(text, 5, -3), walk(text, 3, 1000), walk(text, 3, -1000)]).toEqual([3, 0, 308, 0]);
});

test('the field goes on to the edges of its paragraphs, if these are not far', () => {
  const text: RichText = { blocks: ['a', 'b', 'c'].map((letter) => paragraph(letter.repeat(20))) }, seen = (reach: number) => fieldOf(text, caret([], 31), reach).text;
  const all = `${'a'.repeat(20)}\n${'b'.repeat(20)}\n${'c'.repeat(20)}\n`;
  expect([seen(8), seen(12), seen(20)]).toEqual([all.slice(21, 42), all.slice(19, 43), all]);
});

test('where lines end on the page, in letters of the field, but not where a sign ends them', () => {
  const text: RichText = { blocks: [paragraph([run('one'), embedded({ type: 'bookmarkStart' }), run(' two')]), paragraph('three four')] }, given = [0, 5, 9, 15];
  const lines = (selection: TextSelection) => fieldOf(text, selection, 500, (_, from, to) => given.filter((offset) => offset >= from && offset < to)).lines;
  expect(lines(caret([], 1))).toEqual([4, 14]);
  const long: RichText = { blocks: [paragraph('x'.repeat(400))] };
  expect(fieldOf(long, select([], 10, 300), 500, () => [5, 200, 350]).lines).toEqual([5, 61]);
});

test('a keyboard that moves the caret', () => {
  const moved = typingOf({ text: 'abc', from: 3, to: 3 }, { text: 'abc', from: 1, to: 1 });
  expect(typeOver(words, caret([], 5), moved)).toEqual({ ops: [], selection: caret([], 3) });
  expect(isNothing(typingOf({ text: 'abc', from: 3, to: 3 }, { text: 'abc', from: 3, to: 3 }))).toBe(true);
});

test('what is meant by an event', () => {
  expect(inputOf({ inputType: 'deleteWordBackward', data: null })).toEqual({ does: 'delete', unit: 'word', direction: -1 });
  expect(inputOf({ inputType: 'formatFontName', data: 'Arial' })).toEqual({ does: 'font', value: 'Arial' });
  expect([inputOf({ inputType: 'insertText', data: 'a' }), inputOf({ inputType: 'constructor', data: null })]).toEqual([undefined, undefined]);
  expect(['insertText', 'insertCompositionText', 'insertParagraph', 'deleteContentBackward'].map(isTyping)).toEqual([true, true, false, false]);
});
