import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { setEquations } from '../../core/math/in-text.ts';
import { embedded, isParagraph, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { FieldStart, MathEmbed, WordDocument } from '../model.ts';
import type { WordLayout } from './layout.ts';
import { selectionRects } from './positions.ts';
import type { ParagraphFragment } from './types.ts';
import { bodiesOf, lay, linesOf, wordDocument, type Parts } from './testing.ts';

const field = (instruction: string, shown: string, locked = false) => {
  const start: FieldStart = { type: 'fieldStart', instruction, ...(locked && { locked }) };
  return [embedded(start), run(shown), embedded({ type: 'fieldEnd' })];
};
const book = (count: number, parts?: Parts): WordDocument =>
  wordDocument(Array.from({ length: count }, (_, i) => paragraph(`Paragraph ${i} with some words in it`, i % 7 ? {}
  : { spaceBefore: 5 })), parts);
const replaced = (document: WordDocument, change: (blocks: Block[]) => void): WordDocument => {
  const blocks = [...document.body.blocks];
  change(blocks);
  return { ...document, body: richText(blocks) };
};
const seen = (layout: WordLayout) =>
  layout.pages.map((page) => ({ index: page.index, start: page.start, next: page.next, reach: page.reach,
  lines: bodiesOf(layout)[page.index] }));
const typed = (index: number, text: string) => (blocks: Block[]) => {
  const block = blocks[index]!;
  if (isParagraph(block)) blocks[index] = { ...block, content: [run(text)] };
};

test('pages are made when they are asked for', () => {
  const layout = lay(book(1));
  expect(layout.complete).toBe(true);
  const fresh = lay(book(60)).withOptions({});
  expect(fresh.pageAt(1)!.index).toBe(1);
  expect(fresh.pages.length).toBe(2);
  expect(fresh.pageAt(1000)).toBeUndefined();
});

test.each<[string, (blocks: Block[]) => void]>([
  ['a word', typed(30, 'Something shorter')],
  ['a paragraph that grows by a line', typed(30, 'Paragraph 30 is now a good deal longer than it has been before this was typed')],
  ['the first paragraph', typed(0, 'x')],
  ['the last paragraph', typed(99, 'x')],
  ['a new paragraph', (blocks) => blocks.splice(40, 0, paragraph('new'))],
  ['many new paragraphs', (blocks) => blocks.splice(40, 0, ...Array.from({ length: 12 }, () => paragraph('new')))],
  ['paragraphs taken out', (blocks) => blocks.splice(20, 5)],
  ['the rest taken out', (blocks) => blocks.splice(20)],
])('an edit gives the same as laying out anew: %s', (_, change) => {
  const before = book(100), after = replaced(before, change);
  expect(seen(lay(before).update(after).finish())).toEqual(seen(lay(after)));
});

test('pages that an edit does not reach are the same objects', () => {
  const before = book(100), layout = lay(before),
    next = layout.update(replaced(before, typed(50, 'Paragraph 50 with other words in it'))).finish();
  const kept = next.pages.filter((page, i) => page === layout.pages[i]).length;
  expect(next.pages.length).toBe(layout.pages.length);
  expect(kept).toBeGreaterThanOrEqual(layout.pages.length - 2);
});

test('typing on while the rest is not laid out yet loses none of the pages there were', () => {
  const layout = lay(book(100)), first = layout.update(replaced(layout.document, typed(0, 'Paragraph 0 with other words in it')));
  expect(first.pageAt(0)!.index).toBe(0);
  const second = first.update(replaced(first.document, typed(1, 'Paragraph 1 with other words in it')));
  expect(second.pages.length).toBe(0);
  second.finish();
  expect(second.pages.filter((page, i) => page === layout.pages[i]).length).toBe(layout.pages.length - 1);
  expect(seen(second)).toEqual(seen(lay(second.document)));
});

test.each([[2, 60], [60, 2], [40, 41]])('edits at %i and %i without finishing between them', (one, other) => {
  const layout = lay(book(100)), first = layout.update(replaced(layout.document, (blocks) => blocks.splice(one, 0, paragraph('new'))));
  first.pageAt(1);
  const second = first.update(replaced(first.document, (blocks) => blocks.splice(other, 2)));
  second.finish();
  expect(seen(second)).toEqual(seen(lay(second.document)));
});

test('of several edits far apart in one version each makes only its own pages anew', () => { // many people write in one document
  const before = lay(book(200)), many = [3, 90, 190];
  const letters = replaced(before.document, (blocks) => { for (const at of many) typed(at, 'Something else in its place')(blocks); });
  const after = before.update(letters).finish(), kept = after.pages.filter((page) => before.pages.includes(page));
  expect(kept.length).toBeGreaterThan(before.pages.length - 8);
  expect(seen(after)).toEqual(seen(lay(letters)));
  // Paragraphs that are new, gone and moved: the pages between them are there again, further on.
  const lines = replaced(before.document, (blocks) => { blocks.splice(150, 1); blocks.splice(90, 0, ...blocks.splice(20, 2)); blocks.splice(4, 0, paragraph('new'), paragraph('new')); });
  const moved = before.update(lines).finish(), bands = new Set(before.pages.flatMap((page) => page.bands.flatMap(({ columns }) => columns.map(({ blocks }) => blocks))));
  expect(moved.pages.filter((page) => page.bands.every(({ columns }) => columns.every(({ blocks }) => bands.has(blocks)))).length).toBeGreaterThan(before.pages.length / 3);
  expect(seen(moved)).toEqual(seen(lay(lines)));
});

test('a layout goes on in pieces until nothing is left to do', () => {
  const footers = { f: richText([paragraph([...field(' PAGE ', '9'), run(' of '), ...field(' NUMPAGES ', '9')])]) };
  const document = book(40, { headers: footers, section: { footers: { default: 'f' } } }), whole = lay(document), layout = whole.withOptions({});
  let pieces = 1;
  while (layout.advance(0)) pieces++;
  expect(pieces).toBe(2 * whole.pages.length + 1); // each page, and each again when their number is known
  expect(linesOf(layout.pages[0]!.footer!.content)).toEqual(linesOf(whole.pages[0]!.footer!.content));
});

test('a number that changes far below an edit is seen', () => {
  const definition = { levels: [{ format: 'decimal', text: '%1.' }] }, item = (text: string) =>
    paragraph(text, { list: { id: '1', level: 0 } });
  const before = wordDocument([item('a'), ...book(40).body.blocks, item('z')],
    { lists: { 1: { definition: 'd' } }, listDefinitions: { d: definition } });
  const after = replaced(before, (blocks) => blocks.splice(1, 0, item('b')));
  const labels = (layout: WordLayout) => bodiesOf(layout).flat().filter((line) => /\d\./.test(line.replace(/^\S+/, '')));
  expect(labels(lay(before).update(after).finish())).toEqual(labels(lay(after)));
  expect(labels(lay(after)).length).toBe(3);
});

test('typing in a list item that nobody saw gives those after it other numbers', () => {
  const lists = { listDefinitions: { d: { type: 'single', levels: { 0: { format: 'decimal', text: '%1.' } } } }, lists: { l: { definition: 'd' } } } as unknown as Parts;
  const list = { list: { id: 'l', level: 0 } }, unseen = { ...paragraph('', list), mark: { hidden: true } }, blocks = [unseen, paragraph('', list), paragraph('b', list)];
  const layout = lay(wordDocument(blocks, lists)), typed = { ...unseen, content: [run('a')] };
  const after = layout.update({ ...layout.document, body: { blocks: [typed, ...blocks.slice(1)] } }).finish(), anew = lay(after.document);
  expect(bodiesOf(after)).toEqual(bodiesOf(anew));
  expect(after.context.source.labelOf(2)).not.toBe(layout.context.source.labelOf(2));
});

test('page numbers, and how many pages there are', () => {
  const headers = { h: richText([paragraph([...field(' PAGE ', '9'), run(' of '), ...field(' NUMPAGES ', '9')])]) };
  const layout = lay(book(30, { headers, section: { headers: { default: 'h' } } }));
  const count = layout.pages.length;
  expect(count).toBeGreaterThan(2);
  expect(layout.pages.map((page) => linesOf(page.header!.content)[0])).toEqual(layout.pages.map((_, i) => `10,0 ${i + 1} of ${count}`));
});

test('when printing, Word updates a filename in a header or footer, leaving one in the body as saved', () => {
  const name = paragraph(field('FILENAME \\* Upper', 'Old.txt'));
  const headers = { h: richText([name]), f: richText([paragraph(field('FILENAME \\p', 'Old.txt'))]) };
  const document = wordDocument([name], { headers, section: { headers: { default: 'h' }, footers: { default: 'f' } } });
  const layout = lay(document, { fileName: 'C:\\New.docx' }), page = layout.pages[0]!;
  expect(linesOf(page.header!.content)).toEqual(['10,0 NEW.DOCX']);
  expect(linesOf(page.footer!.content)).toEqual(['10,110 C:\\New.docx']);
  expect(bodiesOf(layout)).toEqual([['10,10 Old.txt']]);
  expect(linesOf(lay(document).pages[0]!.header!.content)).toEqual(['10,0 Old.txt']);
  expect(linesOf(layout.withOptions({ fileName: 'Book.docx' }).finish().pages[0]!.header!.content)).toEqual(['10,0 BOOK.DOCX']);
});

test('DATE and TIME show a given moment and otherwise keep the saved result', () => {
  const date = paragraph(field('DATE \\@ "yyyy-MM-dd"', 'old date')), time = paragraph(field('TIME \\@ "HH:mm"', 'old time'));
  const document = wordDocument([date, time]);
  expect(bodiesOf(lay(document))).toEqual([['10,10 old date', '10,20 old time']]);
  expect(bodiesOf(lay(document, { now: new Date(2026, 11, 6, 17, 8) }))).toEqual([['10,10 2026-12-06', '10,20 17:08']]);
});

test('locked fields keep their text except for PAGE and NUMPAGES in a header or footer', () => {
  const blocks = ['PAGE', 'NUMPAGES', 'SECTION', 'SECTIONPAGES', 'FILENAME', 'DATE'].map((code) => paragraph(field(code, 'old', true)));
  const document = wordDocument(blocks, { headers: { h: richText(blocks) }, section: { height: 180, headers: { default: 'h' } } });
  const layout = lay(document, { fileName: 'New.docx', now: new Date(2026, 11, 6) });
  expect(linesOf(layout.pages[0]!.header!.content).map((line) => line.split(' ')[1])).toEqual(['1', '1', 'old', 'old', 'old', 'old']);
  expect(bodiesOf(layout).flat().map((line) => line.split(' ')[1])).toEqual(blocks.map(() => 'old'));
});

test('the box of a form is as large as the letters, and makes the line no higher', () => { // LegacyForms.docx
  const box = { type: 'fieldStart', instruction: 'FORMCHECKBOX', form: { type: 'checkbox', checked: true } } as never;
  const layout = lay(wordDocument([paragraph([run('a'), embedded(box), run('old'), embedded({ type: 'fieldEnd' } as never), run('b')]), paragraph('c')]));
  expect(bodiesOf(layout)).toEqual([['10,10 a#b', '10,20 c']]);
  const { layout: { lines: [line] } } = layout.pages[0]!.bands[0]!.columns[0]!.blocks[0] as ParagraphFragment;
  expect(line!.fragments.map(({ x }) => x)).toEqual([0, 5, 15, 15, 15]);
});

test('a checkbox follows the font metrics at its own size, including the line gap', () => {
  // Arial at 12 points in Word 2021, for a form field in a run of 10 points.
  const fonts = fixedFonts(), metrics: Fonts['metrics'] = (font) => ({ ...fonts.metrics(font),
    ascent: 0.9053 * font.size, descent: 0.2119 * font.size, lineGap: 0.0327 * font.size });
  const field: FieldStart = { type: 'fieldStart', instruction: 'FORMCHECKBOX', form: { type: 'checkbox', size: 12 } };
  const layout = lay(wordDocument([paragraph([embedded(field), embedded({ type: 'fieldEnd' }), run('X')])]), { fonts: { ...fonts, metrics } });
  const { layout: { lines: [line] } } = layout.pages[0]!.bands[0]!.columns[0]!.blocks[0] as ParagraphFragment;
  expect(line!.fragments.at(-1)!.x).toBeCloseTo(13.8, 2);
  expect(line!.height).toBeCloseTo(13.8, 2);
  expect(line!.baseline).toBeCloseTo(11.26, 2);
});

test('a list of a form shows the entry that was chosen, or else the first one meant', () => {
  const list = (chosen: object) => embedded({ type: 'fieldStart', instruction: 'FORMDROPDOWN', form: { type: 'dropdown', default: 1, entries: ['a', 'b', 'c'], ...chosen } } as never), end = embedded({ type: 'fieldEnd' } as never);
  expect(bodiesOf(lay(wordDocument([paragraph([list({ selected: 2 }), end]), paragraph([list({}), end])])))).toEqual([['10,10 c', '10,20 b']]);
});

const bookmark = (name: string, text = 'target') => [embedded({ type: 'bookmarkStart', id: name, name } as never), run(text), embedded({ type: 'bookmarkEnd', id: name } as never)];

test('page references follow their target across edits even when the number of pages stays the same', () => {
  const references = paragraph([...field('PAGEREF mark \\p', '?'), run('/'), ...field('PAGEREF Mark \\# "00"', '99')]);
  const target = paragraph(bookmark('Mark')), second = paragraph('two', { pageBreakBefore: true }), third = paragraph('three', { pageBreakBefore: true });
  const document = wordDocument([references, second, target, third], { section: { pageNumbers: { start: 4, format: 'lowerRoman' } } });
  const layout = lay(document);
  expect(bodiesOf(layout)[0]).toEqual(['10,10 on page v/05']);
  const moved = replaced(document, (blocks) => { blocks[2] = third; blocks[3] = target; });
  const changed = layout.update(moved).finish();
  expect(bodiesOf(changed)[0]).toEqual(['10,10 on page vi/06']);
  expect(bodiesOf(changed)).toEqual(bodiesOf(lay(moved)));
  const missing = replaced(moved, (blocks) => { blocks.pop(); });
  expect(bodiesOf(changed.update(missing).finish())[0]).toEqual(['10,10 ?/99']);
});

test('a hidden bookmark is on the page of the following text', () => {
  const hidden = { hidden: true };
  const target = paragraph(bookmark('x').map((inline) => ({ ...inline, props: hidden })), {}, hidden);
  const first = paragraph(field('PAGEREF x', '?')), next = paragraph('next', { pageBreakBefore: true });
  expect(bodiesOf(lay(wordDocument([first, target, paragraph([run('more', hidden)], {}, hidden), next])))).toEqual([['10,10 2'], ['10,10 next']]);
});

test('relative page references respect document order, case and locks', () => {
  const near = paragraph([...field('PAGEREF x \\p', 'stored'), run('/'), ...bookmark('x', 'X'), run('/'), ...field('PAGEREF x \\p \\* Upper', 'stored')]);
  const other = paragraph([...field('PAGEREF x', 'stored', true), run('/'), ...field('PAGEREF unknown', 'missing')]);
  expect(bodiesOf(lay(wordDocument([near, other])))).toEqual([['10,10 below/X/ABOVE', '10,20 stored/missing']]);
});

test('named numeric formats and pictures apply once to the page number', () => {
  const fields = ['PAGEREF x \\* DollarText', 'PAGEREF x \\* Ordinal \\* FirstCap', 'PAGE \\# "000"', 'NUMPAGES \\# "00"', 'SECTIONPAGES \\* Ordinal'];
  const doc = wordDocument([paragraph(bookmark('x')), ...fields.map((code) => paragraph(field(code, '?')))], { section: { pageNumbers: { start: 5 } } });
  expect(bodiesOf(lay(doc))).toEqual([['10,10 target', '10,20 five and 00/100', '10,30 5th', '10,40 005', '10,50 01', '10,60 1st']]);
});

test('a page and its bookmark share the section counter while explicit switches use the number', () => {
  const fields = ['PAGE', 'PAGEREF x', 'PAGE \\* Arabic', 'PAGEREF x \\* Arabic'];
  const doc = wordDocument([paragraph(bookmark('x')), ...fields.map((code) => paragraph(field(code, '?')))],
    { section: { pageNumbers: { start: 101, format: 'taiwaneseCountingThousand' } } });
  expect(bodiesOf(lay(doc))).toEqual([['10,10 target', '10,20 一○一', '10,30 一○一', '10,40 101', '10,50 101']]);
});

test('a bookmark in a continued footnote takes the page of its reference mark', () => {
  const note = embedded({ type: 'footnote', content: richText([
    ...Array.from({ length: 12 }, () => paragraph('note')),
    paragraph([...bookmark('there'), run('/'), ...field('PAGE', '?'), run('/'), ...field('PAGEREF there \\p', '?')]),
  ]) } as never);
  const layout = lay(wordDocument([paragraph([run('page '), ...field('PAGEREF there', '?'), run(' ref'), note])]));
  expect(bodiesOf(layout)[0]).toEqual(['10,10 page 1 ref1']);
  expect(layout.pages.length).toBeGreaterThan(1);
  expect(linesOf(layout.pages.at(-1)!.notes.at(-1)!.content).at(-1)).toMatch(/ target\/1\/on page 1$/);
});

test('the number of pages in the text follows an edit', () => {
  const before = replaced(book(30), (blocks) => { blocks[0] = paragraph(field('NUMPAGES', '?')); });
  const layout = lay(before), after = replaced(before, (blocks) => blocks.push(...book(30).body.blocks));
  const next = layout.update(after).finish();
  expect(bodiesOf(next)[0]![0]).toBe(`10,10 ${next.pages.length}`);
  expect(next.pages.length).toBeGreaterThan(layout.pages.length);
});

test('the pages keep sharing one count across keystrokes that leave the lengths of sections alone', () => {
  const headers = { h: richText([paragraph(field('NUMPAGES', '?'))]) };
  let layout = lay(book(30, { headers, section: { headers: { default: 'h' } } }));
  const count = layout.pages[0]!.totals;
  expect(count).toMatchObject({ pages: layout.pages.length });
  for (const letter of ['A', 'B']) {
    layout = layout.update(replaced(layout.document, typed(0, `Paragraph ${letter} with some words in it`))).finish();
    expect(layout.pages.every((page) => page.totals === count)).toBe(true);
  }
});

test('a header repeats the heading of the page, or the one before, also after that has been edited', () => {
  const styles = { H: { type: 'paragraph', name: 'heading 1' } } as const, heading = (text: string) => paragraph(text, { style: 'H' });
  const headers = { h: richText([paragraph(field(' STYLEREF "heading 1" ', 'old'))]) },
    filler = Array.from({ length: 12 }, () => paragraph('text'));
  const document = wordDocument([heading('One'), ...filler, heading('Two'), ...filler, ...filler, heading('Three'),
    paragraph('')], { styles, headers, section: { headers: { default: 'h' } } });
  const quoted = (layout: WordLayout) => layout.pages.map((page) => linesOf(page.header!.content)[0]!.split(' ')[1]);
  const layout = lay(document);
  expect(quoted(layout)).toEqual(['One', 'Two', 'Two', 'Three']);
  expect(layout.pages.every(({ totals }) => totals === undefined)).toBe(true);
  const edited = replaced(document, (blocks) => { blocks[13] = heading('New'); });
  expect(quoted(layout.update(edited).finish())).toEqual(['One', 'New', 'New', 'Three']);
});

test('a header repeats the full, plain or single-level number of the first or last heading', () => {
  const heading = (text: string) => paragraph(text, { style: 'H', list: { id: 'a', level: 1 } });
  const codes = ['n', 'r', 'w', 's', 'w \\t', 'l \\w', 'l \\n', 'l \\w \\t'];
  const headers = { h: richText([paragraph(codes.flatMap((code) => [...field('STYLEREF 2 \\' + code, 'old'), run('|')]))]) };
  const document = wordDocument([paragraph('top', { list: { id: 'a', level: 0 } }), heading('first'), heading('last')], {
    headers, section: { width: 520, headers: { default: 'h' } }, styles: { H: { type: 'paragraph', name: 'heading 2' } },
    lists: { a: { definition: 'a' } }, listDefinitions: { a: { levels: [
      { start: 1, format: 'decimal', text: 'Chapter %1.' }, { start: 1, format: 'lowerLetter', text: '(%2)' },
    ] } },
  });
  const shown = (layout: WordLayout) => linesOf(layout.pages[0]!.header!.content)[0]!.split(' ').slice(1).join(' ');
  const layout = lay(document);
  // From Word 2021's PDF. Updating fields alone returns the first number even for \l.
  expect(shown(layout)).toBe('(a)|Chapter 1(a)|Chapter 1(a)|a|1(a)|Chapter 1(b)|(b)|1(b)|');
  expect(shown(layout.update(replaced(document, (blocks) => blocks.push(heading('later')))).finish()))
    .toBe('(a)|Chapter 1(a)|Chapter 1(a)|a|1(a)|Chapter 1(c)|(c)|1(c)|');
});

test('a chapter quoted in a header uses the current heading, keeping the cache for unsupported inner fields', () => {
  const heading = (text: string) => paragraph(text, { style: 'H', list: { id: 'a', level: 0 }, pageBreakBefore: true });
  const headers = { h: richText([paragraph([
    ...field('QUOTE "\x13 STYLEREF 1 \\n \x14\x15 \x13 STYLEREF 1 \x14\x15"', 'old'), run('|'),
    ...field('QUOTE "\x13 STYLEREF 1 \x14\x15 \x13 UNAVAILABLE \x14\x15"', 'cache'),
  ])]) };
  const document = wordDocument([heading('Alpha'), heading('Beta')], {
    headers, section: { headers: { default: 'h' } }, styles: { H: { type: 'paragraph', name: 'heading 1' } },
    lists: { a: { definition: 'a' } }, listDefinitions: { a: { levels: [{ start: 1, format: 'upperRoman', text: 'Part %1:' }] } },
  });
  expect(lay(document).pages.map((page) => linesOf(page.header!.content)[0]!.split(' ').slice(1).join(' ')))
    .toEqual(['Part I: Alpha|cache', 'Part II: Beta|cache']);
});

test('page numbers with the number of the chapter, also after chapters have moved', () => {
  const styles = { H: { type: 'paragraph', name: 'heading 1', paragraph: { list: { id: '1', level: 0 } } } } as const,
    listed = { style: 'H', pageBreakBefore: true };
  const lists = { lists: { 1: { definition: 'a' } },
    listDefinitions: { a: { levels: [{ start: 1, format: 'upperLetter', text: 'Part %1.' }] } } };
  const section = { pageNumbers: { chapterStyle: 1, chapterSeparator: 'colon' } }, chapter = (text: string) => paragraph(text, listed);
  const document = wordDocument([paragraph('before'), chapter('x'), chapter('y')], { styles, section, ...lists }),
    numbers = (layout: WordLayout) => layout.pages.map(({ number }) => number.text);
  const layout = lay(document);
  expect(numbers(layout)).toEqual(['1', 'A:2', 'B:3']);
  const edited = replaced(document, (blocks) => { blocks[1] = paragraph('x', { pageBreakBefore: true }); });
  expect(numbers(layout.update(edited).finish())).toEqual(['1', '2', 'A:3']);
});

test('the first chapter on a page is in its header but body fields and bookmarks look back from their position', () => {
  const styles = { H: { type: 'paragraph', name: 'heading 1', paragraph: { list: { id: '1', level: 0 } } } } as const;
  const document = wordDocument([
    paragraph('one', { style: 'H' }), paragraph([...bookmark('before'), run(' '), ...field('PAGE', '?')], { pageBreakBefore: true }),
    paragraph('two', { style: 'H' }), paragraph([...field('PAGE', '?'), run('/'), ...field('PAGEREF before', '?')]),
    paragraph('three', { style: 'H' }), paragraph(field('PAGE', '?')),
  ], {
    styles, headers: { h: richText([paragraph(field('PAGE', '?'))]) },
    section: { headers: { default: 'h' }, pageNumbers: { chapterStyle: 1 } },
    lists: { 1: { definition: 'd' } }, listDefinitions: { d: { levels: [{ start: 1, format: 'decimal', text: 'Ch %1.' }] } },
  });
  const layout = lay(document), page = layout.pages[1]!;
  expect(page.number.text).toBe('2-2');
  expect(linesOf(page.header!.content)[0]).toMatch(/ 2-2$/);
  expect(bodiesOf(layout)[1]!.map((line) => line.split(' ').slice(1).join(' ')))
    .toEqual(['target 1-2', expect.stringContaining('two'), '2-2/1-2', expect.stringContaining('three'), '3-2']);
  const edited = replaced(document, (blocks) => { blocks[2] = paragraph('two'); });
  const updated = layout.update(edited).finish();
  expect(bodiesOf(updated)).toEqual(bodiesOf(lay(edited)));
  expect(bodiesOf(updated)[1]![2]).toMatch(/ 1-2\/1-2$/);
});

test('only the heading style’s own counter starts a chapter, ignoring fixed text and paragraph overrides', () => {
  const one = { id: '1', level: 0 }, other = { id: '2', level: 0 };
  const blocks = [paragraph('one', { style: 'H' }), paragraph('skip', { style: 'H', list: null, pageBreakBefore: true }),
    paragraph('other', { style: 'H', list: other, pageBreakBefore: true })];
  const lists = { 1: { definition: 'd' }, 2: { definition: 'other' } }, section = { pageNumbers: { chapterStyle: 1 } };
  const numbers = (text: string, assigned = true) => lay(wordDocument(blocks, {
    lists, section, styles: { H: { type: 'paragraph', name: 'heading 1', ...(assigned && { paragraph: { list: one } }) } },
    listDefinitions: { d: { levels: [{ start: 1, format: 'decimal', text }] }, other: { levels: [{ start: 5, format: 'decimal', text: '%1)' }] } },
  })).pages.map((page) => page.number.text);
  expect(numbers('Chapter %1')).toEqual(['1-1', '1-2', '1-3']);
  expect(numbers('Appendix')).toEqual(['1', '2', '3']);
  expect(numbers('%1', false)).toEqual(['1', '2', '3']);
});

test('one paragraph used twice can be in two chapters, including a localized heading name', () => {
  const same = paragraph(field('PAGE', '?')), heading = paragraph('title', { style: 'Heading1' });
  const document = wordDocument([same, heading, same], {
    section: { pageNumbers: { chapterStyle: 1 } },
    styles: { Heading1: { type: 'paragraph', name: 'Überschrift 1', paragraph: { list: { id: '1', level: 0 } } } },
    lists: { 1: { definition: 'd' } }, listDefinitions: { d: { levels: [{ start: 2, format: 'decimal', text: '%1.' }] } },
  });
  const layout = lay(document);
  expect(bodiesOf(layout)[0]).toEqual(['10,10 1', expect.stringContaining('title'), '10,30 2-1']);
  expect(layout.pages[0]!.totals).toBeUndefined();
});

test('links in a table of contents do not look like links, also when the field begins elsewhere', () => {
  const styles = { L: { type: 'character', name: 'Hyperlink', character: { color: { rgb: '0000FF' } } } } as const;
  const link = (text: string) => run(text, { style: 'L', link: { anchor: 'x' } }), [start, , end] = field(' TOC \\h ', '');
  const document = wordDocument([paragraph([start!, link('a')]), paragraph([link('b'), end!]), paragraph([link('c')])], { styles });
  const blue = (layout: WordLayout) => layout.pages[0]!.bands[0]!.columns[0]!.blocks.map((block) => block.type === 'paragraph'
    && block.layout.lines[0]!.fragments.some(({ style }) => JSON.stringify(style.fill).includes('[0,0,255')));
  const layout = lay(document);
  expect(blue(layout)).toEqual([false, false, true]);
  const edited = replaced(document, (blocks) => { blocks[0] = paragraph([link('a')]); });
  expect(blue(layout.update(edited).finish())).toEqual([true, true, true]);
});

test('fields that number their paragraphs show it, though the document has no result for them', () => {
  const numbered = (text: string) => paragraph([...field(' AUTONUM ', ''), run(` ${text}`)]),
    document = wordDocument([numbered('a'), numbered('b')]), layout = lay(document);
  expect(bodiesOf(layout)[0]).toEqual(['10,10 1. a', '10,20 2. b']);
  expect(bodiesOf(layout.update(replaced(document, (blocks) =>
    blocks.unshift(numbered('new')))).finish())[0]).toEqual(['10,10 1. new', '10,20 2. a', '10,30 3. b']);
});

// ---- equations ----

const equation = (letters: string, display?: string, props = {}) => embedded({ type: 'math',
  omml: `<m:oMath><m:r><m:t>${letters}</m:t></m:r></m:oMath>`, ...(display && { display }) } as MathEmbed, props);
const first = (blocks: Block[], options = {}) => bodiesOf(lay(wordDocument(blocks), options))[0];

test('without what it takes to set equations there are their letters', () => {
  expect(first([paragraph([run('so '), equation('a+b')])])).toEqual(['10,10 so a+b']);
});
test('an equation in a line of its own ignores the indent of the first line, and is as wide as the column', () => {
  const layout = lay(wordDocument([paragraph([equation('a+b', 'center')], { indentFirst: 20 })]), { equations: setEquations });
  expect(bodiesOf(layout)[0]).toEqual(['10,10 #']);
});
test('a long one goes on in the next line, and on the next page', () => {
  const long = Array.from({ length: 40 }, () => 'aaaa').join('=');
  const layout = lay(wordDocument([paragraph([equation(long)], { widowControl: false })]), { equations: setEquations });
  expect(layout.pages.length).toBe(2);
  expect(bodiesOf(layout).flat().every((line) => line.startsWith('10,'))).toBe(true);
});
test('what was deleted from one is not there without the marks', () => {
  const omml = '<m:oMath><m:r><w:del w:author="A"><m:t>aaaa</m:t></w:del></m:r><m:r><m:t>b</m:t></m:r></m:oMath>',
    deleted = embedded({ type: 'math', omml } as MathEmbed);
  const width = (markup: 'all' | 'final') => {
    const layout = lay(wordDocument([paragraph([deleted, run('x')])]), { equations: setEquations, markup });
    return selectionRects(layout, ['body'], 0, 1)[0]!.rects[0]!.width;
  };
  expect([width('all'), width('final')].map(Math.round)).toEqual([25, 5]);
});

test('what is still to be made counts with the pages of the version before, and is made in pauses', async () => {
  const whole = lay(book(60)), next = whole.update(replaced(whole.document, (blocks) => { blocks[0] = paragraph('Paragraph 0 with other words in it'); })), count = whole.pages.length;
  expect([next.pages.length, next.expected.length]).toEqual([0, count - 1]);
  let told = 0;
  await new Promise<void>((resolve) => { next.finishLater(() => { told++; if (next.complete) resolve(); }, 0); });
  expect([next.pages.length, next.expected.length, told > 1]).toEqual([next.finish().pages.length, next.pages.length, true]);
  const anew = whole.withOptions({ fonts: fixedFonts() });
  expect([anew.pages.length, anew.expected.length, anew.pageAt(1)?.index, anew.expected.length]).toEqual([0, count, 1, count]);
});

test('spaces are balanced by the font for East Asian text that the document as a whole has', () => { // asked of Word 2021, in 10 documents of the modes 12 and 15
  const usual = fixedFonts(), fonts = { ...usual, width: (text, font, options) => usual.width(text, font, options) - 0.2 * font.size * (text.split(' ').length - 1), averageWidth: ({ size }) => size * 0.7 } as Fonts;
  const width = (eastAsian: string | undefined, settings = {}, own = {}): number => {
    const compatibility = { compatibilityMode: '15', balanceSingleByteDoubleByteWidth: true }, defaults = { character: { size: 10, font: { latin: 'Test', ...(eastAsian && { eastAsian }) } }, paragraph: {} };
    const { pages } = lay(wordDocument([paragraph([run('a  b', own)])], { defaults, settings: { compatibility, ...settings } } as Parts), { fonts });
    return (pages[0]!.bands[0]!.columns[0]!.blocks[0] as ParagraphFragment).layout.lines[0]!.width;
  };
  expect([width(undefined), width('Times New Roman'), width('Times New Roman', {}, { font: { eastAsian: 'MS Mincho' } }), width('MS Mincho', { compatibility: { compatibilityMode: '15' } })]).toEqual([16, 16, 16, 16]);
  expect([width('MS Mincho'), width('SimSun'), width(undefined, { averageBlanks: true })]).toEqual([20, 20, 24]);
});
