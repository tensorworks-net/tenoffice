import { expect, test } from 'vitest';
import { embedded, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import type { Note, RowProps, Table } from '../model.ts';
import { paintPage } from './paint.ts';
import { bodiesOf, lay, linesOf, SECTION, wordDocument, type Parts } from './testing.ts';

const note = (content: string, type: Note['type'] = 'footnote'): Note =>
  ({ type, content: richText([paragraph([embedded({ type: 'noteMark' } as never), run(` ${content}`)])]) }) as Note;
const withNote = (text: string, ...notes: Note[]): Block => paragraph([run(text), ...notes.map((one) => embedded(one))]);
const pages = (blocks: readonly Block[], parts?: Parts) => {
  const layout = lay(wordDocument(blocks, parts));
  return bodiesOf(layout).map((body, i) =>
    ({ body: body.map((line) => line.replace(/^\S+ /, '')), notes: layout.pages[i]!.notes.flatMap(({ content }) => linesOf(content)) }));
};
const lines = (count: number): string => Array.from({ length: count }, (_, i) => `l${i}`).join('\v');

test('a footnote is at the bottom of the page its reference is on, with its number', () => {
  const [page, ...rest] = pages([withNote('text', note('first')), paragraph('more')]);
  expect(rest).toEqual([]);
  expect(page!.body).toEqual(['text1', 'more']);
  expect(page!.notes).toEqual(['10,100 1 first']);
});

test('Word reserves space after the last footnote as well as between two', () => {
  const spaced = (spaceAfter = 6): Note => ({ type: 'footnote', content: richText([paragraph('n', { spaceAfter })]) }) as Note;
  for (const compatibilityMode of ['14', '15']) {
    const parts = { settings: { compatibility: { compatibilityMode } } };
    const result = (count: number) => pages([paragraph(lines(count)), withNote('ref', spaced(), spaced())], parts);
    expect(result(4).map(({ notes }) => notes)).toEqual([['10,78 n', '10,94 n']]);
    expect(result(5).map(({ notes }) => notes)).toEqual([[], ['10,78 n', '10,94 n']]);
  }
  const writer = (last: Note) => pages([paragraph(lines(5)), withNote('ref', spaced(), last)], { settings: { textRules: 'writer' } });
  expect(writer(spaced())).toEqual(writer(spaced(0)));
  expect(pages([withNote('first', spaced(200))])).toEqual([{ body: ['first1'], notes: ['10,30 n'] }]);
});

test('a line goes to the next page if there is no room for its note', () => {
  const result = pages([paragraph(lines(8), { widowControl: false }), withNote('ref', note('n'))]);
  expect(result.map(({ body, notes }) => [body.length, notes.length])).toEqual([[8, 0], [1, 1]]);
});

test.each([{ spaceAfter: 6 }, { lineSpacing: { multiple: 2 } }])('since Word 2013 a paragraph above footnotes must fit its spacing too (%o)', (props) => {
  const last = (mode: string, reference: 'here' | 'earlier' | 'none') => {
    const before = reference === 'earlier' ? withNote('first', note('n')) : paragraph('first');
    const content = reference === 'here' ? [run('last'), embedded(note('n'))] : [run('last')];
    const blocks = [before, paragraph(lines(reference === 'none' ? 8 : 6)), paragraph(content, props)];
    return pages(blocks, { settings: { compatibility: { compatibilityMode: mode } } }).map(({ body }) => body.at(-1));
  };
  expect(last('15', 'here')).toEqual(['l5', 'last1']);
  expect(last('15', 'earlier')).toEqual(['l5', 'last']);
  expect(last('15', 'none')).toEqual(['last']);
  expect(last('14', 'here')).toEqual(['last1']);
  expect(last('14', 'earlier')).toEqual(['last']);
});

test('moving a divided word off the last line takes the footnote on that line with it', () => {
  const settings = { hyphenation: { auto: true }, compatibility: { useWord2013TrackBottomHyphenation: '1' } };
  const text = paragraph([run('hello\vone two three'), embedded(note('n')), run(' abcdefgh ABCDEFGH rest of the text goes on below')], { widowControl: false });
  const layout = lay(wordDocument([paragraph(lines(6)), text], { settings }), { hyphenate: () => [4] });
  expect(bodiesOf(layout)[1]![0]).toBe('10,10 one two three1 abcd-');
  expect(layout.pages.map(({ notes }) => notes.flatMap(({ content }) => linesOf(content)))).toEqual([[], ['10,100 1 n']]);
});

test('a long footnote goes on on the next page', () => {
  const long = Array.from({ length: 12 }, (_, i) => `w${i}`).join('\v');
  const result = pages([withNote('ref', note(long)), paragraph('next')]);
  expect(result.length).toBe(2);
  expect(result.flatMap(({ notes }) => notes).length).toBe(12);
  expect(result[0]!.body[0]).toBe('ref1');
});

test('notes counted anew on every page', () => {
  const result = pages([withNote('a', note('x')), withNote('b', note('y')), paragraph('', { pageBreakBefore: true }),
    withNote('c', note('z'))], { section: { footnotes: { restart: 'page' } } });
  expect(result.map(({ body }) => body.filter(Boolean))).toEqual([['a1', 'b2'], ['c1']].map((page) => expect.arrayContaining(page)));
});

test('endnotes come after the text, in small Roman numbers', () => {
  const [page] = pages([withNote('a', note('x', 'endnote')), withNote('b', note('y', 'endnote'))]);
  expect(page!.body).toEqual(['ai', 'bii']);
  expect(page!.notes).toEqual(['10,40 i x', '10,50 ii y']);
});

test('more notes than pages can hold come to an end', () => {
  const many = Array.from({ length: 30 }, (_, i) => note(`n${i}`));
  const result = pages([withNote('all', ...many)]);
  expect(result.flatMap(({ notes }) => notes).length).toBe(30);
});

const tableWith = (...cells: Block[][]): Block =>
  ({ type: 'table', block: true, columns: [50, 50], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } },
  rows: [{ props: {}, cells: cells.map((blocks) => ({ props: {}, content: richText(blocks) })) }] }) as unknown as Block;

test('a footnote in a table, where a path leads to it', () => {
  const layout = lay(wordDocument([paragraph('a'), tableWith([paragraph('b')], [paragraph('c'), withNote('d', note('n'))]),
    paragraph('')])), [placed] = layout.pages[0]!.notes;
  expect(linesOf(placed!.content)).toEqual(['10,100 1 n']);
  expect(placed!.place).toEqual({ block: 1, path: [0, 'rows', 0, 'cells', 1, 'content', 3] });
});

// A page has ten lines. One above the table, one for the separator and four for the first
// footnote leave four for the row, unless the reference itself or a minimum height needs more.
function inRow(first: number, props: RowProps = {}, second = -1, bottom = 0) {
  const footnote = (text: string): Note => ({ type: 'footnote',
    content: richText([paragraph([embedded({ type: 'noteMark' } as never), run(` ${text}`)], { widowControl: false })]) });
  const rows = Array.from({ length: 8 }, (_, i) => i === first ? withNote(`r${i}`, footnote('a\vb\vc\vd'))
    : i === second ? withNote(`r${i}`, footnote('e\vf')) : paragraph(`r${i}`));
  const table: Table = { type: 'table', block: true, columns: [100], props: { layout: 'fixed', cellMargins: { start: 0, end: 0, bottom } },
    rows: [{ props, cells: [{ props: {}, content: richText(rows) }] }] };
  return pages([paragraph('start'), table, paragraph('end')]).map(({ body, notes }) =>
    [body.join(' '), notes.map((text) => text.replace(/^\S+ /, '')).join(' ')]);
}

test('a breakable row leaves room for the whole note before placing later lines of the cell', () => { // 0957-doc.doc
  expect(inRow(0)).toEqual([['start r01 r1 r2 r3', '1 a b c d'], ['r4 r5 r6 r7 end', '']]);
  expect(inRow(5)).toEqual([['start r0 r1 r2 r3 r4 r51', '1 a b'], ['r6 r7 end', 'c d']]);
  expect(inRow(5, {}, -1, 3)).toEqual([['start r0 r1 r2 r3 r4 r51', '1 a'], ['r6 r7 end', 'b c d']]);
  expect(inRow(7)).toEqual([['start r0 r1 r2 r3 r4 r5 r6', ''], ['r71 end', '1 a b c d']]);
});

test('a second reference moves with its line, even before the minimum height of the row', () => {
  expect(inRow(0, {}, 3)).toEqual([['start r01 r1 r2', '1 a b c d'], ['r32 r4 r5 r6 r7 end', '2 e f']]);
  expect(inRow(0, { height: { rule: 'atLeast', points: 60 } }, 2)).toEqual([
    ['start r01 r1', '1 a b'], ['r22 r3 r4 r5 r6 r7', 'c d 2 e'], ['end', 'f'],
  ]);
  expect(inRow(0, { cantSplit: true })).toEqual([['start', ''], ['r01 r1 r2 r3 r4 r5 r6 r7', '1 a'], ['end', 'b c d']]);
});

const COLUMNS = { columns: { count: 2, gap: 20 } };
const words = (count: number, name = 'w'): string => Array.from({ length: count }, (_, i) => `${name}${i}`).join('\v');
const placed = (blocks: readonly Block[], parts?: Parts) => lay(wordDocument(blocks, parts)).pages.map(({ bands, notes }) => ({
  text: bands.flatMap(({ columns }) => columns.map((column) => linesOf(column).map((line) => line.replace(/^\S+ ?/, '')))),
  notes: notes.flatMap(({ content }) => linesOf(content)),
}));

test('footnotes stand in the columns too, as evenly as they can', () => {
  const [page] = placed([withNote('a', note('one')), withNote('b', note('two')), withNote('c', note('3'))], { section: COLUMNS });
  expect(page!.notes).toEqual(['10,90 1 one', '10,100 2 two', '70,90 3 3']);
});

test('through Word 2010 each column has the notes referred to in it', () => { // forcepoint-3.rtf
  const at = (mode: string, split = false) => placed([withNote('a', note('one')), ...(split ? [paragraph('\x0e')] : []),
    withNote('b', note('two\vmore'))], { section: COLUMNS, settings: { compatibility: { compatibilityMode: mode } } })[0]!.notes;
  expect(at('11')).toEqual(['10,80 1 one', '10,90 2 two', '10,100 more']);
  expect(at('14', true)).toEqual(['10,100 1 one', '70,90 2 two', '70,100 more']);
  expect(at('15')).toEqual(at('15', true));
});

test('every column ends above the notes, whichever refers to them', () => {
  const [page] = placed([paragraph(lines(10), { widowControl: false }), withNote('ref', note(words(4)))], { section: COLUMNS });
  expect(page).toEqual({ text: [['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6'], ['l7', 'l8', 'l9', 'ref1']],
    notes: ['10,90 1 w0', '10,100 w1', '70,90 w2', '70,100 w3'] });
});

test('in columns a line goes to the next page with all of its note', () => {
  const result = placed([paragraph(lines(15), { widowControl: false }), withNote('ref', note(words(6)))], { section: COLUMNS });
  expect(result.map(({ text, notes }) => [text.map(({ length }) => length), notes.length])).toEqual([[[10, 5], 0], [[1], 6]]);
});

test('a note too long for that begins as far up as its line allows', () => {
  const result = placed([paragraph(lines(2)), withNote('ref', note(words(40))), paragraph('next')], { section: COLUMNS });
  expect(result.map(({ text, notes }) => [text.flat().length, notes.length])).toEqual([[4, 14], [0, 18], [0, 8]]);
});

test('a note too tall to keep together waits for a page of its own in columns', () => { // word-notes-across-pages.docx NP2
  const kept = { type: 'footnote', content: richText([paragraph(words(12), { keepLines: true })]) } as Note;
  const result = placed([paragraph(lines(10)), withNote('ref', kept), paragraph('after')], { section: COLUMNS });
  expect(result.map(({ text, notes }) => [text.flat().length, notes.length])).toEqual([[10, 0], [2, 0], [0, 9], [0, 3]]);
  expect(result[1]!.text.flat()).toEqual(['ref1', 'after']);
  expect(result[2]!.notes.at(-1)).toBe('10,100 w8');
  expect(result[3]!.notes.at(-1)).toBe('10,100 w11');
});

test('footnotes may have columns of their own', () => {
  const [page] = placed([withNote('a', note('one')), withNote('b', note('two'))], { section: { noteColumns: 2, columns: { count: 1, gap: 20 } } });
  expect(page!.notes).toEqual(['10,100 1 one', '70,100 2 two']);
});

test('the rest of a note goes on on pages of its own when its section ends', () => {
  const result = placed([withNote('a', note(words(12))), paragraph('', { section: SECTION }), paragraph('next')], { section: { start: 'continuous' } });
  expect(result.map(({ text, notes }) => [text.flat().filter(Boolean), notes.length])).toEqual([[['a1'], 8], [[], 4], [['next'], 0]]);
});

test('continued footnotes after a section keep their layout on the following paper', () => {
  const first = { ...SECTION, headers: { default: 'a' } };
  const second = (width: number) => paragraph('', { section: { ...SECTION, width, height: 170, marginLeft: 22, headers: { default: 'b' } } });
  const blocks = [withNote('ref', note(words(21))), paragraph('', { section: first }), paragraph('next'), second(160), paragraph('last')];
  const doc = wordDocument(blocks, { headers: { a: richText('a'), b: richText('b') } }), layout = lay(doc);
  expect(layout.pages.map(({ width, height }) => [width, height])).toEqual([[120, 120], [160, 170], [160, 170], [160, 170], [120, 120]]);
  for (const page of layout.pages.slice(1, 3)) {
    expect(page.header?.id).toBe('a');
    expect(page.notes[0]!.content).toMatchObject({ x: 10, width: 100 });
  }
  const edited = layout.update({ ...doc, body: richText(blocks.with(3, second(190))) }).finish();
  expect(edited.pages.map(({ width }) => width)).toEqual([120, 190, 190, 190, 120]);
});

test('text goes on beside a note that is too high for the page, and the notes after it wait', () => {
  const kept = { type: 'footnote', content: richText([paragraph(words(10, 'k'), { keepLines: true })]) } as Note;
  const result = placed([withNote('a', kept), paragraph('b'), withNote('c', note('late'))]);
  expect(result[0]).toEqual({ text: [['a1', 'b', 'c2']], notes: [] });
  expect(result.at(-1)!.notes.at(-1)).toBe('10,100 2 late');
});

test('the note of a line gives way to the text that line has to stay with', () => {
  const heading = paragraph([run('head'), embedded(note(words(6)))], { keepWithNext: true });
  const result = placed([paragraph(lines(4)), heading, paragraph(lines(4))]);
  expect(result.map(({ text, notes }) => [text.flat().length, notes.length])).toEqual([[7, 2], [2, 4]]);
});

test('a split note leaves room for another line kept with the reference by widow control', () => { // word-probes.docx U2j
  const together = (props: ParagraphProps) => pages([paragraph(lines(4)),
    paragraph([run('first'), embedded(note(lines(8))), run('\vsecond\vthird\vfourth')], props)]);
  const kept = together({});
  expect(kept.map(({ body, notes }) => [body.length, notes.length])).toEqual([[6, 3], [2, 5]]);
  expect(kept[0]!.body.slice(-2)).toEqual(['first1', 'second']);
  expect(kept[1]!.notes[0]).toBe('10,60 l3');
  expect(together({ widowControl: false }).map(({ body, notes }) => [body.length, notes.length])).toEqual([[5, 4], [3, 4]]);
  expect(together({ keepLines: true })[0]!.notes).toEqual([]);
});

test('endnotes after each section, numbered anew', () => {
  const section = { ...SECTION, endnotes: { restart: 'section' } } as const,
    own = { endnotes: { position: 'sectionEnd', format: 'decimal' } } as const;
  const layout = lay(wordDocument([withNote('a', note('x', 'endnote')), paragraph('', { section }),
    withNote('b', note('y', 'endnote'))], { settings: own, section: { endnotes: { restart: 'section' } } }));
  expect(layout.pages.map(({ notes }) =>
    notes.flatMap(({ content }) => linesOf(content).map((line) => line.replace(/^\S+ /, ''))))).toEqual([['1 x'], ['1 y']]);
});

test('a document may have text of its own between text and notes', () => {
  const layout = lay(wordDocument([withNote('a', note('x'))],
    { noteSeparators: { footnote: { first: richText([paragraph('Notes'), paragraph('below')]) } } }));
  expect(layout.pages[0]!.separators.flatMap((story) => linesOf(story))).toEqual(['10,80 Notes', '10,90 below']);
});

test('a mark of its own, which is not counted', () => {
  const [page] = pages([withNote('a', { ...note('x'), mark: '*' } as Note), withNote('b', note('y'))]);
  expect(page).toMatchObject({ body: ['a*', 'b1'], notes: ['10,90 * x', '10,100 1 y'] });
});

test('a note of two lines is not parted: it goes to the next page whole, with its reference', () => {
  const result = pages([paragraph(lines(7), { widowControl: false }), withNote('ref', note('one\vtwo')), paragraph('next')]);
  expect(result).toMatchObject([{ body: Array(7).fill(expect.anything()), notes: [] },
    { body: ['ref1', 'next'], notes: ['10,90 1 one', '10,100 two'] }]);
});

test('below notes that go on there may be a notice', () => {
  const long = Array.from({ length: 12 }, (_, i) => `w${i}`).join('\v');
  const layout = lay(wordDocument([withNote('ref', note(long))], { noteSeparators: { footnote: { notice: richText('turn over') } } }));
  const [first, second] = layout.pages.map(({ separators, notes }) =>
    ({ above: separators.flatMap((story) => linesOf(story)), notes: notes.flatMap(({ content }) => linesOf(content)) }));
  expect(first!.above.at(-1)).toBe('10,100 turn over');
  expect(first!.notes.at(-1)).toMatch(/^10,90 /);
  expect(second!.above.join()).not.toContain('turn over');
  expect(first!.notes.length + second!.notes.length).toBe(12);
});

test('and below endnotes', () => {
  const long = Array.from({ length: 12 }, (_, i) => `w${i}`).join('\v'), notice = { endnote: { notice: richText('turn over') } };
  const pagesOf = (content: string) =>
    lay(wordDocument([withNote('ref', note(content, 'endnote'))], { noteSeparators: notice })).pages.map(({ separators }) =>
    separators.flatMap((story) => linesOf(story)).at(-1));
  expect(pagesOf(long)).toEqual(['10,100 turn over', expect.not.stringContaining('turn')]);
  expect(pagesOf('short')).toEqual([expect.not.stringContaining('turn')]);
});

test('when a note goes, those after it get other numbers, in tables too', () => {
  const cell = { props: {}, content: { blocks: [withNote('cell', note('third'))] } };
  const table = { type: 'table', block: true, columns: [60], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } }, rows: [{ props: {}, cells: [cell] }] };
  const blocks = [withNote('a', note('first')), withNote('b', note('second')), table as unknown as Block, paragraph('')];
  const layout = lay(wordDocument(blocks)), after = layout.update({ ...layout.document, body: { blocks: blocks.slice(1) } }).finish();
  const texts = ({ pages: [page] }: typeof layout) => [...page!.bands[0]!.columns.flatMap((column) => linesOf(column)),
    ...page!.notes.flatMap(({ content }) => linesOf(content))].map((line) => line.replace(/^\S+ ?/, ''));
  expect(texts(layout)).toEqual(['a1', 'b2', 'cell3', '', '1 first', '2 second', '3 third']);
  expect(texts(after)).toEqual(['b1', 'cell2', '', '1 second', '2 third']);
});

test('and it is gone from the notes at the end, also when those have a stretch of their own', () => {
  const blocks = Array.from({ length: 102 }, (_, i) => withNote(`p${i}`, note(`n${i}`, 'endnote')));
  const layout = lay(wordDocument(blocks), { pageless: { width: 100 } }), after = layout.update({ ...layout.document, body: { blocks: blocks.slice(1) } }).finish();
  const first = ({ pages }: typeof layout) => pages.map(({ notes: [own] }) => (own ? linesOf(own.content)[0]!.replace(/^\S+ /, '') : ''));
  expect([first(layout), first(after)].map((stretches) => stretches.slice(0, 2))).toEqual([['', 'i n0'], ['', 'i n1']]);
});

test('the space below the text stays above endnotes, and what the paragraph of the line there has too, above it until Word 2010 only', () => { // asked Word with 50 documents
  const at = (mode: string, spaceAfter: number, props: ParagraphProps = {}) => {
    const first = richText([paragraph([embedded({ type: 'separator' } as never)], { spaceBefore: 0, spaceAfter: 0, ...props })]);
    const blocks = [paragraph([run('a'), embedded(note('x', 'endnote'))], { spaceAfter, section: SECTION }), paragraph('b', { spaceBefore: 6 })];
    const layout = lay(wordDocument(blocks, { noteSeparators: { endnote: { first } }, section: { start: 'continuous' }, settings: { endnotes: { position: 'sectionEnd' }, compatibility: { compatibilityMode: mode } } }));
    return [...layout.pages[0]!.notes.flatMap(({ content }) => linesOf(content)), bodiesOf(layout)[0]!.at(-1)];
  };
  expect(at('15', 0)).toEqual(['10,30 i x', '10,46 b']);
  expect(at('15', 9)).toEqual(['10,39 i x', '10,49 b']); // the larger of both, less what is above the notes
  expect([at('12', 0, { spaceBefore: 5 })[0], at('15', 0, { spaceBefore: 5 })[0]]).toEqual(['10,35 i x', '10,30 i x']);
  expect(at('15', 0, { spaceAfter: 5, lineSpacing: { multiple: 2 } })[0]).toEqual('10,45 i x');
});

test('the first and continued separator at the end of the document each take a single line', () => {
  const rule = (lineSpacing: ParagraphProps['lineSpacing']) =>
    richText([paragraph([embedded({ type: 'separator' } as never)], { spaceBefore: 6, spaceAfter: 0, ...(lineSpacing && { lineSpacing }) })]);
  const first = rule({ exactly: 55 }), continued = rule({ multiple: 2 });
  const result = (mode: string, position: 'sectionEnd' | 'documentEnd') => {
    const parts = { noteSeparators: { endnote: { first, continued } }, settings: { compatibility: { compatibilityMode: mode }, endnotes: { position } } };
    return lay(wordDocument([withNote('ref', note(lines(15), 'endnote'))], parts)).pages.map(({ separators }) => separators[0]?.height);
  };
  expect(result('15', 'documentEnd')).toEqual([10, 10]);
  expect(result('15', 'sectionEnd').slice(0, 2)).toEqual([55, 20]);
  expect(result('12', 'sectionEnd')[0]).toBe(61);
  expect(result('15', 'documentEnd')).toEqual([10, 10]);
});

test('the paragraph tags of endnote rules are stable across edits and a fresh layout', () => {
  const line = richText([paragraph([embedded({ type: 'separator' } as never)])]);
  const original = wordDocument([withNote('ref', note(lines(15), 'endnote'))], { noteSeparators: { endnote: { first: line, continued: line } } });
  const changed = { ...original, body: richText([paragraph('added'), ...original.body.blocks]) };
  const updated = lay(original).update(changed).finish(), fresh = lay(changed);
  expect(updated.pages).toHaveLength(2);
  expect(updated.pages.map((page) => paintPage(updated.context, page))).toEqual(fresh.pages.map((page) => paintPage(fresh.context, page)));
});
