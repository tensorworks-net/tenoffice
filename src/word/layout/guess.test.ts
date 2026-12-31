import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { blockStarts, paragraph, richText, type Block } from '../../core/text/text.ts';
import type { Table, WordDocument } from '../model.ts';
import { layoutDocument } from './layout.ts';
import { caret } from './positions.ts';
import { allLines, linesTo, placeAfter } from './guess.ts';
import { bodiesOf, lay, wordDocument } from './testing.ts';

const book = (count: number): WordDocument =>
  wordDocument(Array.from({ length: count }, (_, i) => paragraph(`Paragraph ${i} with some words in it`, i % 7 ? {} : { spaceBefore: 5 })));
const replaced = (document: WordDocument, change: (blocks: Block[]) => void): WordDocument => {
  const blocks = [...document.body.blocks];
  change(blocks);
  return { ...document, body: richText(blocks) };
};
const typed = (index: number, text: string) => (blocks: Block[]) => { blocks[index] = paragraph(text); };
const table = (rows: readonly string[]): Table =>
  ({ type: 'table', block: true, props: {}, columns: [100], rows: rows.map((text) => ({ props: {}, cells: [{ props: {}, content: richText(text) }] })) });

test('how many pages there will be, and where each begins, is guessed from those there are', () => {
  const layout = layoutDocument(book(400), { fonts: fixedFonts() });
  layout.pageAt(9);
  const guess = [layout.count, layout.pageOf({ block: 300 }), layout.placeOf(layout.pageOf({ block: 300 })).block, layout.reaches({ block: 300 }), layout.pages.length];
  layout.finish();
  const real = [layout.count, layout.pageOf({ block: 300 })] as const;
  expect(guess.slice(3)).toEqual([false, 10]);
  for (const i of [0, 1] as const) expect(Math.abs((guess[i] as number) - real[i])).toBeLessThan(real[i] / 10);
  expect(Math.abs((guess[2] as number) - 300)).toBeLessThan(10);
  expect([layout.reaches({ block: 300 }), layout.count, layout.placeOf(real[1]).block]).toEqual([true, layout.pages.length, layout.pages[real[1]]!.start.at.block]);
  // After an edit the version before knows, if it came to the end, but for the page that the edit is on.
  const next = layout.update(replaced(layout.document, typed(0, 'other words')));
  expect([next.count, next.pageOf({ block: 300 }), next.pages.length]).toEqual([layout.count - 1, real[1] - 1, 0]);
  next.pageAt(0);
  expect([next.count, next.pageOf({ block: 300 }), next.pages.length]).toEqual([layout.count, real[1], 1]);
  const begun = layoutDocument(book(400), { fonts: fixedFonts() });
  begun.pageAt(9);
  const count = begun.update(replaced(begun.document, typed(50, 'other words'))).count;
  expect(Math.abs(count - real[0])).toBeLessThan(real[0] / 10);
});

test('a layout can begin far ahead, without the pages before that', () => {
  const whole = lay(book(400)), layout = layoutDocument(whole.document, { fonts: fixedFonts() });
  layout.pageAt(4);
  const { start } = whole.pages[80]!, far = layout.startingAt({ block: start.at.block });
  far.pageAt(1);
  expect([layout.pages.length, far.pages.length, Math.abs(far.before - 80) < 9]).toEqual([5, 2, true]);
  expect(bodiesOf(far).slice(0, 1)).toEqual(bodiesOf(whole).slice(80, 81));
  const offset = blockStarts(whole.document.body)[start.at.block]!, place = caret(far, { path: ['body'], offset });
  expect(place).toMatchObject({ page: 0, x: 10 });
  expect(caret(far, { path: ['body'], offset: 0 })).toBeUndefined();
  // Typing there, and in the text before.
  const at = start.at.block, there = far.update(replaced(far.document, typed(at + 1, 'other words')));
  expect(bodiesOf(there.finish())[0]).toContainEqual(expect.stringContaining('other words'));
  const moved = there.update(replaced(there.document, (blocks) => blocks.splice(3, 0, paragraph('new'))));
  expect(moved.pageAt(0)!.start.at.block).toBe(at + 1);
  expect(bodiesOf(moved.finish())).toEqual(bodiesOf(there));
});

test('a layout can begin at a row of a table', () => {
  const rows = Array.from({ length: 300 }, (_, i) => `row ${i}`), document = wordDocument([paragraph('above'), table(rows), paragraph('below')]);
  const layout = layoutDocument(document, { fonts: fixedFonts() });
  layout.pageAt(2);
  const place = layout.placeOf(20), far = layout.startingAt(place);
  expect(place).toMatchObject({ block: 1 });
  expect(Math.abs(place.row! - layout.pageAt(20)!.start.at.row!)).toBeLessThan(30);
  expect(bodiesOf(layoutDocument(document, { fonts: fixedFonts() }).startingAt({ block: 1, row: 200 }).finish())[0]![0]).toContain('row 200');
  expect(far.finish().pages.at(-1)!.next).toBeUndefined();
});

test('a row can be found by its line in a large uneven table and after replacing a row', () => {
  const rows = Array.from({ length: 2000 }, (_, i) => 'x'.repeat(80 * (i % 3) + 1));
  const first = table(rows), before = richText([paragraph('title'), first, paragraph('end')]);
  const other = { ...first, rows: first.rows.with(1, table(['short']).rows[0]!) }, after = richText([paragraph('title'), other, paragraph('end')]);
  expect(allLines(before) - allLines(after)).toBe(1);
  for (const row of [0, 1, 2, 1200, 1999]) {
    const at = { block: 1, ...(row && { row }) };
    for (const text of [before, after]) expect(placeAfter(text, linesTo(text, at))).toEqual(at);
  }
  expect(placeAfter(before, allLines(before) - 1)).toEqual({ block: 2 });
});

test('looking up pages across a partial relayout follows split paragraphs and the remaining old pages', () => {
  const doc = wordDocument(Array.from({ length: 120 }, (_, i) => paragraph('abc '.repeat(i % 5 === 0 ? 120 : 25))));
  const full = lay(doc), change = full.update(replaced(doc, typed(0, 'Much shorter')));
  for (const index of [0, 4, 15, 49, 90]) {
    change.pageAt(index);
    const pages = change.expected;
    for (let block = 0; block < doc.body.blocks.length; block += 7) {
      const after = pages.findIndex(({ start: { at } }) => at.block > block || (at.block === block && at.offset !== undefined));
      expect(change.pageOf({ block })).toBe(Math.max(0, (after < 0 ? pages.length : after) - 1));
    }
    for (let page = 0; page < pages.length; page += 9) expect(change.placeOf(page)).toEqual({ block: pages[page]!.start.at.block });
  }
  expect(bodiesOf(change.finish())).toEqual(bodiesOf(lay(change.document)));
});
