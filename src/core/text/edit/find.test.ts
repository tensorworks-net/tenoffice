import { describe, expect, test } from 'vitest';
import { parse, show } from '../../../../test/notation.ts';
import { applyAll } from '../../document/op.ts';
import { Editor } from '../../edit/editor.ts';
import { paragraph, plainText, richText, run } from '../text.ts';
import { changeCase, type LetterCase } from './case.ts';
import { PLAIN } from './context.ts';
import { find, findNext, replace, type Query, type Replacement } from './find.ts';
import { caret, isCaret, select } from './selection.ts';

const found = (notation: string, query: Query): [number, number][] => find(parse(notation).text, query, PLAIN).map(({ from, to }) => [from, to]);

describe('finding', () => {
  test('letters, whatever their case, unless asked to match it', () => {
    expect(found('Ab ab\nAB\n', { text: 'ab' })).toEqual([[0, 2], [3, 5], [6, 8]]);
    expect(found('Ab ab\nAB\n', { text: 'ab', matchCase: true })).toEqual([[3, 5]]);
  });
  test('across runs and markers', () => expect(found('a*b*{c}d\n', { text: 'bcd' })).toEqual([[1, 6]]));
  test('whole words', () => expect(found('an ant, an\n', { text: 'an', wholeWords: true })).toEqual([[0, 2], [8, 10]]));
  test('no word goes on beyond a control between paragraphs, also where the mark before it is gone', () => {
    const blocks = [{ ...paragraph('before'), open: true as const }, { type: 'controlStart', block: true as const, id: '1' }, paragraph('in')];
    expect(find({ blocks }, { text: 'in', wholeWords: true }, PLAIN).map(({ from, to }) => [from, to])).toEqual([[7, 9]]);
    expect(find({ blocks }, { text: 'ei' }, PLAIN)).toEqual([]);
  });
  test('any of some words, as they begin, with accents or without', () => {
    expect(found('Café, a cafeteria and the decaf\n', { text: 'cafe', anyWord: true })).toEqual([[0, 4], [8, 17]]);
    expect(found('Alarm for fire\n', { text: '"FIRE" álarms fi', anyWord: true })).toEqual([[10, 14]]);
    expect(found('Alarm for fire\n', { text: 'fire, alarm', anyWord: true })).toEqual([[0, 5], [10, 14]]);
    expect(found('a an A\n', { text: 'a', anyWord: true })).toEqual([[0, 1], [5, 6]]); // one letter is only itself
    expect(found('Αθήνα και Ёлка\n', { text: 'αθηνα елка', anyWord: true })).toEqual([[0, 5], [10, 14]]);
    expect(found('(a)\n', { text: '()', anyWord: true })).toEqual([]);
  });
  test('signs that mean something in regular expressions', () => expect(found('a.b a+b\n', { text: 'a+b' })).toEqual([[4, 7]]));
  test('straight quotes find curly ones', () => expect(found('don’t\n', { text: "n't" })).toEqual([[2, 5]]));
  test('regular expressions, by paragraph', () => {
    expect(found('ab\ncb\n', { text: '^.b$', regex: true })).toEqual([[0, 2], [3, 5]]);
    expect(found('ab\ncb\n', { text: 'b\\nc', regex: true })).toEqual([[1, 4]]);
    expect(found('ab\n', { text: 'x*', regex: true })).toEqual([]);
    expect(() => found('ab\n', { text: '(', regex: true })).toThrow(SyntaxError);
  });
  test('not in what is only shown instead of an object', () => {
    const shape = (text: string) => ({ type: 'shape', text: richText(text) });
    expect(find({ shapes: [{ type: 'object', instead: shape('ab') }, shape('ab')] }, { text: 'ab' }, PLAIN).map(({ path }) => path)).toEqual([['shapes', 1, 'text']]);
  });
  test('formatting, with text or without', () => {
    expect(found('ab*ab*\n*c*d\n', { text: 'ab', character: { bold: true } })).toEqual([[2, 4]]);
    expect(found('ab*ab*\n*c*d\n', { character: { bold: true } })).toEqual([[2, 4], [5, 6]]);
  });
  test('in all texts of a document, or in one', () => {
    const cell = { type: 'table', block: true, cells: [{ content: richText('xa') }] };
    const document = { body: richText([paragraph('a'), cell as never, paragraph('a')]), headers: { h: richText('a') } };
    expect(find(document, { text: 'a' }, PLAIN).map(({ path, from }) => [path.join('/'), from])).toEqual([['body', 0], ['body', 3], ['body/2/cells/0/content', 1], ['headers/h', 0]]);
    expect(find(document, { text: 'a' }, PLAIN, ['headers', 'h'])).toHaveLength(1);
  });
  test('the next one, going round', () => {
    const { text } = parse('a a a\n');
    const next = findNext(text, caret([], 1), { text: 'a' }, PLAIN)!;
    expect(next.anchor.offset).toBe(2);
    expect(findNext(text, caret([], 5), { text: 'a' }, PLAIN)!.anchor.offset).toBe(0);
    expect(findNext(text, next, { text: 'a' }, PLAIN, -1)!.anchor.offset).toBe(0);
    expect(findNext(text, caret([], 0), { text: 'b' }, PLAIN)).toBeUndefined();
  });
});

describe('replacing', () => {
  const replaced = (notation: string, query: Query, replacement: Replacement): string => {
    const { text, selection } = parse(notation);
    const edit = replace(text, selection, find(text, query, PLAIN), query, replacement);
    return show(applyAll(text, edit.ops), edit.selection);
  };
  test.each<[string, Query, Replacement, string]>([
    ['|one two one\n', { text: 'one' }, { text: '1' }, '|1 two 1\n'],
    ['|a*b*c\n', { text: 'bc' }, { text: 'x' }, '|a*x*\n'],
    ['|John Smith\n', { text: '(\\w+) (\\w+)', regex: true }, { text: '$2, $1' }, '|Smith, John\n'],
    ['|a\nb\nc\n', { text: '\\n', regex: true }, { text: ' ' }, '|a b c\n'],
    ['|a;b\n', { text: ';', regex: true }, { text: '\\n' }, '|a\nb\n'],
    ['|a<b>c\n', { text: 'abc' }, { text: 'x' }, '|x\n'],
    ['|ab\n', { text: 'b' }, { character: { bold: true } }, '|a*b*\n'],
    ['|ab\n', { text: 'b' }, { text: 'x', character: { bold: true } }, '|a*x*\n'],
    ['|a$1\n', { text: 'a' }, { text: '$1' }, '|$1$1\n'],
  ])('%j', (before, query, replacement, after) => expect(replaced(before, query, replacement)).toBe(after));

  test('writes only what differs', () => {
    const { text, selection } = parse('|my colour\n');
    expect(replace(text, selection, find(text, { text: 'colour' }, PLAIN), { text: 'colour' }, { text: 'color' }).ops).toEqual([{ path: [], delta: [{ retain: 7 }, { delete: 1 }] }]);
  });
  test('joins a great many paragraphs in few steps', () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `${i % 7 ? i : ''}`), text = richText(lines.join('\n'));
    const { ops } = replace(text, caret([], 0), find(text, { text: '\\n', regex: true }, PLAIN), { text: '\\n', regex: true }, { text: '; ' });
    expect(ops.length).toBeLessThan(12);
    expect(plainText(applyAll(text, ops))).toBe(lines.join('; '));
  });
  test('texts within each other', () => {
    const cell = { type: 'table', block: true, cells: [{ content: richText('ab') }] };
    const document = { body: richText([paragraph('ab'), cell as never, paragraph('ab')]) };
    const { ops } = replace(document, caret(['body'], 0), find(document, { text: 'b' }, PLAIN), { text: 'b' }, { text: 'xyz' });
    expect(applyAll(document, ops)).toEqual({ body: richText([paragraph([run('axyz')]), { ...cell, cells: [{ content: richText('axyz') }] } as never, paragraph([run('axyz')])]) });
  });
});

test.each<[string, LetterCase, string]>([
  ['a[bc *de*]f\n', 'upper', 'a[BC *DE*]f\n'],
  ['[STRASSE]\n', 'lower', '[strasse]\n'],
  ['[straße]\n', 'upper', '[STRASSE]\n'],
  ['[the end. it’s OVER]\n', 'title', '[The End. It’s Over]\n'],
  ['[the end. it IS over.]\n', 'sentence', '[The end. It is over.]\n'],
  ['[aB]\n', 'toggle', '[Ab]\n'],
  ['one t|wo\n', 'upper', 'one T|WO\n'],
])('%j to %s case', (before, to, after) => {
  const { text, selection } = parse(before);
  const edit = changeCase(text, selection, PLAIN, to);
  const result = show(applyAll(text, edit.ops), isCaret(selection) ? selection : edit.selection);
  expect(result).toBe(after);
});

test('large case changes keep unchanged ends, run languages and letters that expand', () => {
  const before = ' - '.repeat(16700), middle = 'i  ... i', after = ' ... 123', turkish = { language: 'tr-TR' };
  const text = richText([paragraph([run(before + middle + after, turkish), run('straße', { bold: true })])]);
  const all = select([], 0, before.length + middle.length + after.length + 6), edit = changeCase(text, all, PLAIN, 'upper');
  expect(edit.ops[0]).toMatchObject({ delta: [
    { retain: before.length }, { delete: middle.length }, { insert: 'İ  ... İ', props: turkish }, { retain: after.length }, { delete: 6 }, { insert: 'STRASSE' },
  ] });
  const upper = applyAll(text, edit.ops);
  expect(plainText(upper)).toBe(before + 'İ  ... İ' + after + 'STRASSE');
  expect(plainText(applyAll(upper, changeCase(upper, edit.selection, PLAIN, 'lower').ops))).toBe(before + middle + after + 'strasse');
  const capital = richText([paragraph([run(before + 'I', turkish)])]);
  expect(plainText(applyAll(capital, changeCase(capital, select([], 0, before.length + 1), PLAIN, 'lower').ops))).toBe(before + 'ı');
});

test('replacing everywhere is one step to undo', () => {
  const { text, selection } = parse('|a a a\n'), editor = new Editor<typeof text, unknown>(text);
  const edit = replace(text, selection, find(text, { text: 'a' }, PLAIN), { text: 'a' }, { text: 'b' });
  editor.apply(edit.ops);
  editor.undo();
  expect(editor.document).toEqual(text);
});

test('what is marked as deleted is not replaced', () => {
  const text = richText([paragraph([run('one '), run('one', { deleted: { author: 'Ann' } })])]);
  expect(plainText(applyAll(text, replace(text, caret([], 0), find(text, { text: 'one' }, PLAIN), { text: 'one' }, { text: 'two' }).ops))).toBe('two one');
});
