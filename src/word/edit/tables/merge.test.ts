import { expect, test } from 'vitest';
import { gridCells } from '../../layout/grid.ts';
import type { WordDocument } from '../../model.ts';
import { validate } from '../check.ts';
import { at, document, done, shown, table, tableIn, type Done } from '../testing.ts';
import type { TextEdit, TextSelection } from '../../../core/text/edit/index.ts';
import { embedded, paragraph, run, type Embed, type Inline } from '../../../core/text/text.ts';
import { mergeCells, splitCell, unmergeCells } from './merge.ts';

const on = <A extends unknown[]>(rows: Parameters<typeof table>[0], place: string | readonly [string, string], command: (document: WordDocument, selection: TextSelection, ...options: A) => TextEdit, ...options: A): Done => {
  const start = document([table(rows)]);
  return done(start, command(start, typeof place === 'string' ? at(start, place) : at(start, ...place), ...options));
};
const start = (text = '') => ({ text, props: { merge: 'start' } as const }), goesOn = { props: { merge: 'continue' } as const };

test('cells side by side, one above the other, and both', () => {
  expect(on([['a', 'b', 'c']], ['[a', 'b]'], mergeCells).text).toBe('[a¶b~2|c]\n');
  expect(on([['a', 'b'], ['c', 'd']], ['[a', 'c]'], mergeCells).text).toBe('[a¶c|b / ^|d]\n');
  const both = on([['a', 'b', 'c'], ['', 'd', 'e']], ['[a', 'd]'], mergeCells);
  expect(both.text).toBe('[a¶b¶d~2|c / ^~2|e]\n');
  expect(gridCells(tableIn(both.document))).toEqual([[{ column: 0, span: 2, rows: 2 }, { column: 2, span: 1, rows: 1 }], [{ column: 0, span: 2, rows: 0 }, { column: 2, span: 1, rows: 1 }]]);
});

test('an empty cell adds nothing', () => {
  expect(on([['', 'x'], ['', 'b']], ['[x', 'b]'], mergeCells).text).toBe('[|x¶b / |^]\n');
  const first = document([table([['', 'x']])]);
  expect(done(first, mergeCells(first, { anchor: { path: ['body', 0, 'rows', 0, 'cells', 0, 'content'], offset: 0 }, focus: at(first, 'x|').focus })).text).toBe('[x~2]\n');
});

test('merging takes in all of a merged cell that is touched', () => {
  expect(on([['a', start('m')], ['b', goesOn]], ['[a', 'm]'], mergeCells).text).toBe('[a¶m¶b~2 / ^~2]\n');
});

test('nothing to merge in one cell', () => {
  expect(on([['ab', 'c']], '[ab]', mergeCells).text).toBe('[ab|c]\n');
});

test('splitting into columns makes the others span more', () => {
  const after = on([['a', 'b'], ['c', 'd']], '|a', splitCell, 1, 2);
  expect(after.text).toBe('[a||b / c~2|d]\n');
  expect(tableIn(after.document).columns).toEqual([50, 50, 100]);
});

test('an edge that is there already is used', () => {
  const after = on([[{ text: 'a', props: { span: 2 } }, 'b'], ['c', 'd', 'e']], '|a', splitCell, 1, 2);
  expect(after.text).toBe('[a||b / c|d|e]\n');
  expect(tableIn(after.document).columns).toEqual([100, 100, 100]);
  expect(on([[{ text: 'a', props: { span: 2 } }], ['c', 'd']], '|a', splitCell, 1, 3).text).toBe('[a|~2| / c~2|d~2]\n');
});

test('splitting into rows makes the others go through', () => {
  expect(on([['a', 'b'], ['c', 'd']], '|a', splitCell, 2, 1).text).toBe('[a|b / |^ / c|d]\n');
  expect(on([['a', 'b'], ['c', 'd']], '|a', splitCell, 2, 2).text).toBe('[a||b / ||^ / c~2|d]\n');
});

test('splitting a merged cell takes the rows it has', () => {
  expect(on([[start('m'), 'a'], [goesOn, 'b']], '|m', splitCell, 2, 1).text).toBe('[m|a / |b]\n');
  expect(on([[start('m'), 'a'], [goesOn, 'b'], [goesOn, 'c'], [goesOn, 'd']], '|m', splitCell, 2, 1).text).toBe('[m|a / ^|b / |c / ^|d]\n');
  expect(on([[start('m'), 'a'], [goesOn, 'b']], '|m', splitCell, 1, 2).text).toBe('[m||a / ^|^|b]\n');
});

test('merged and taken apart again', () => {
  const merged = on([['a', 'b', 'c'], ['d', 'e', 'f']], ['[a', 'e]'], mergeCells);
  expect(done(merged.document, unmergeCells(merged.document, merged.selection)).text).toBe('[a¶b¶d¶e||c / ||f]\n');
});

test('what is hidden under a merged cell takes its half of a bookmark along', () => {
  const mark = (type: string): Inline => embedded({ type, id: '1', ...(type === 'bookmarkStart' && { name: 'x' }) } as Embed);
  const start = document([table([
    [{ text: 'a', props: { merge: 'start' } }, 'b'], [{ blocks: [paragraph([mark('bookmarkStart')])], props: { merge: 'continue' } }, 'c'],
  ]), paragraph([mark('bookmarkEnd'), run('d')])]);
  expect(validate(start)).toEqual([]);
  const after = done(start, mergeCells(start, at(start, '[a', 'c]')));
  expect([shown(after.document), validate(after.document)]).toEqual(['[a¶b¶c~2 / ^~2]\nd', []]);
});
