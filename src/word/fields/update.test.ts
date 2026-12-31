import { expect, test } from 'vitest';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { blockStarts, embedded, isParagraph, paragraph, plainText, run, type Block, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { apply } from '../../core/document/op.ts';
import { createDocument, LETTER } from '../create.ts';
import { sectionOf, type FieldStart, type Table, type WordDocument } from '../model.ts';
import type { Pagination } from './context.ts';
import { updateFields, type UpdateOptions } from './update.ts';

const field = (instruction: string, result = '', props: CharacterProps = {}, more: Partial<FieldStart> = {}): Inline[] =>
  [embedded({ type: 'fieldStart', instruction, ...more } as FieldStart), ...(result ? [run(result, props)] : []), embedded({ type: 'fieldEnd' })];
const marked = (name: string, ...content: Inline[]): Inline[] => [embedded({ type: 'bookmarkStart', id: name, name } as never), ...content, embedded({ type: 'bookmarkEnd', id: name } as never)];
const p = (...content: (string | Inline | Inline[])[]): Block => paragraph(content.flatMap((part) => (typeof part === 'string' ? [run(part)] : part)));
const styled = (style: string, text: string, more: ParagraphProps = {}): Block => paragraph(text, { style, ...more });
const documentOf = (blocks: Block[], more: Partial<WordDocument> = {}): WordDocument => createDocument({ blocks }, more);

// Five paragraphs to a page.
const paginate = (document: WordDocument): Pagination => {
  const pageOf: Pagination['pageOf'] = ([, block], offset) => {
    const starts = blockStarts(document.body), at = typeof block === 'number' ? block : offset, index = Math.floor((starts.findLastIndex((start) => start <= at)) / 5);
    return { index, value: index + 1, text: String(index + 1), section: 1, sectionPages: 9 };
  };
  return { pages: 9, pageOf };
};
const said = (blocks: Block[], options: UpdateOptions = {}, more: Partial<WordDocument> = {}): string => plainText(updateFields(documentOf(blocks, more), options).document.body);
const one = (instruction: string, options: UpdateOptions = {}, more: Partial<WordDocument> = {}): string => said([p(field(instruction, 'old'))], options, more);

test('results take the place of old ones and look like them', () => {
  const bold = { bold: true }, document = documentOf([p('a ', field('AUTHOR', 'old', bold), ' b')], { properties: { author: 'Me' } }), { document: after, ops } = updateFields(document);
  expect((after.body.blocks[0] as Paragraph).content.map(({ text, props }) => (text ? [text, props] : '|'))).toEqual([['a ', {}], '|', ['Me', bold], '|', [' b', {}]]);
  expect(ops).toHaveLength(1);
  expect(updateFields(after).ops).toEqual([]);
});

test('what went wrong is said in bold, until it goes well', () => {
  const look = (instruction: string, old: string, props: CharacterProps, more: Partial<WordDocument> = {}): CharacterProps | undefined =>
    (updateFields(documentOf([p(field(instruction, old, props))], more)).document.body.blocks[0] as Paragraph).content[1]?.props;
  expect(look('REF gone', 'old', { italic: true })).toEqual({ italic: true, bold: true, boldComplex: true });
  expect(look('=1/0', 'old', {})).toEqual({ bold: true });
  expect(look('AUTHOR', 'Error! Of some kind.', { bold: true, boldComplex: true }, { properties: { author: 'Me' } })).toEqual({});
});

test('fields that nothing is known about, or that are locked, stay as they are', () => {
  const document = documentOf([p(field('PAGE', '4'), field('INCLUDEPICTURE "x"', 'pic'), field('DATE', 'then'), field('AUTHOR', 'old', {}, { locked: true }))], { properties: { author: 'Me' } });
  expect(updateFields(document).ops).toEqual([]);
});

test('the document, dates and the user', () => {
  const more = { properties: { title: 'T', created: '2026-01-09T15:04:00Z', custom: { Client: 'ACME', Paid: true } }, settings: { ...createDocument().settings, variables: { v: '1' } } };
  expect([one('TITLE \\* Upper', {}, more), one('DOCPROPERTY Client', {}, more), one('DOCPROPERTY paid', {}, more), one('DOCPROPERTY x', {}, more), one('DOCVARIABLE v', {}, more), one('CREATEDATE \\@ yyyy', {}, more)])
    .toEqual(['T', 'ACME', 'Y', 'Error! Unknown document property name.', '1', '2026']);
  expect(one('DATE', { now: new Date(2026, 11, 25) })).toBe('12/25/2026');
  expect(one('USERNAME \\* Caps', { user: { name: 'mary smith' } })).toBe('Mary Smith');
  expect(one('FILENAME \\p', { file: { name: 'a.docx', path: 'C:\\a.docx' } })).toBe('C:\\a.docx');
});

test('sequences count on, repeat, hide and start again', () => {
  expect(said([p(field('SEQ Figure')), p(field('SEQ figure \\* ROMAN')), p(field('SEQ Table')), p(field('SEQ Figure \\c')), p(field('SEQ Figure \\h', 'x')), p(field('SEQ Figure')), p(field('SEQ Figure \\r 10')), p(field('SEQ Figure'))]))
    .toBe('1\nII\n1\n2\n\n4\n10\n11');
  expect(said([styled('Heading1', 'A'), p(field('SEQ F \\s 1')), p(field('SEQ F \\s 1')), styled('Heading1', 'B'), p(field('SEQ F \\s 1'))])).toBe('A\n1\n2\nB\n1');
});

test('references repeat what a bookmark holds now', () => {
  const caption = p(marked('Fig', run('Figure '), ...field('SEQ Figure', '7')), ': a tree');
  expect(said([p('See ', field('REF Fig \\h', 'Figure 9'), ' ', field('Fig \\* Upper'), ' ', field('REF Fig \\p')), p(field('SEQ Figure')), caption])).toBe('See Figure 2 FIGURE 2 below\n1\nFigure 2: a tree');
  expect([one('REF gone'), one('PAGEREF gone')]).toEqual(['Error! Reference source not found.', 'Error! Bookmark not defined.']);
});

test('references to numbered paragraphs', () => {
  const level = (text: string, format = 'decimal') => ({ format, text, start: 1 });
  const lists = { listDefinitions: { d: { levels: [level('Article %1.'), level('%1.%2'), level('(%3)', 'lowerLetter')] } }, lists: { a: { definition: 'd' } } };
  const item = (depth: number, content: (string | Inline[])[]): Block => ({ ...p(...content), props: { list: { id: 'a', level: depth } } }) as Block;
  const body = [item(0, ['x']), item(1, ['x']), item(1, ['x']), item(2, ['x']), item(2, [marked('B', run('here'))]), item(2, [field('REF B \\n'), ' ', field('REF B \\r'), ' ', field('REF B \\w')]), p(field('REF B \\r')), item(1, [field('REF B \\r')])];
  expect(said(body, {}, lists).split('\n').slice(5)).toEqual(['(b) (b) 1.2(b)', '(b)', '1.2(b)']); // as from the last item of the list; 1.2 is never cut
  expect(said([item(0, [marked('B', run('x'))]), p(field('REF B \\r \\t'))], {}, lists)).toBe('x\n1');
});

test('Word reference switches preserve list punctuation and distinguish bullet levels from bullet targets', () => {
  const level = (text: string, format = 'decimal') => ({ format, text, start: 1 });
  const item = (depth: number, content: (string | Inline[])[]): Block => ({ ...p(...content), props: { list: { id: 'a', level: depth } } }) as Block;
  const references = (levels: ReturnType<typeof level>[]): string => {
    const list = { listDefinitions: { d: { levels } }, lists: { a: { definition: 'd' } } };
    const refs = ['n', 'r', 'w', 'w \\t', 'w \\d -', 'w \\d ""'].flatMap((code) => [field('REF B \\' + code), '|']);
    return said([item(0, ['top']), item(1, ['middle']), item(2, [marked('B', run('here'))]), item(2, refs)], {}, list).split('\n').at(-1)!;
  };
  // Word 2021, after Fields.Update in a three-level list.
  expect(references([level('%1.', 'upperLetter'), level('○', 'bullet'), level('%3.')])).toBe('1|1|A.○1|A.1|A.-○-1|A. ○ 1|');
  expect(references([level('%1.'), level('%2.'), level('(%3)')])).toBe('(1)|(1)|1.1(1)|1.1(1)|1.-1.-(1)|1. 1. (1)|');
  expect(references([level('%1.'), level('Article %2.'), level('§%3..')])).toBe('§1.|§1.|1.Article 1.§1.|1.1.1.|1.-Article 1.-§1.|1. Article 1. §1.|');
  expect(references([level('%1.'), level('%2.', 'lowerLetter'), level('*', 'bullet')])).toBe('*|0. .*|0. .*|0. |0.- .-*|0.  . *|');
});

test('conditions', () => {
  const merge = { rows: [{ Name: 'Smith', Sum: '1,200' }] };
  const cases = ['IF 2 > 10 yes no', 'IF 2 = 2.0 yes no', 'IF "10" > "9" yes no', 'IF 5=5 yes no', 'IF abc = "a*" yes no', 'IF abc = "a?" yes no', 'IF \x13 MERGEFIELD Name \x14\x15 <> "" "Dear \x13 MERGEFIELD Name \x14\x15" "Hello"', 'IF \x13 MERGEFIELD Sum \x14\x15 >= 1000 big small', 'IF 1 = 2 yes'];
  expect(cases.map((text) => one(text, { merge }))).toEqual(['no', 'yes', 'no', 'Error! Unknown op code for conditional.', 'yes', 'no', 'Dear Smith', 'big', '']);
  expect(one('MERGEFIELD Name \\b "Mr. " \\f ","', { merge })).toBe('Mr. Smith,');
  expect(one('COMPARE a = a')).toBe('1');
});

test('formulas use bookmarks and the results before them', () => {
  const cell = (...content: (string | Inline[])[]) => ({ props: {}, content: { blocks: [p(...content)] } });
  const table = { type: 'table', block: true, props: {}, columns: [50, 50], rows: [['3', field('=A1*2', '0')], ['4', field('=A2*2', '0')], ['', field('=SUM(ABOVE) \\# "0.0"', '0')]].map((cells) => ({ props: {}, cells: cells.map((each) => cell(each)) })) } as unknown as Table;
  const { document } = updateFields(documentOf([table, p(marked('X', run('5'))), p(field('=X^2+1'), ' ', field('=1/0'))]));
  expect([said([p(field('=2^0.5'), ' ', field('=2/3'), ' ', field('=1,000+1'))])]).toEqual(['1.4 0.67 1,001']);
  expect(plainText(((document.body.blocks[0] as Table).rows[2]!.cells[1] as { content: RichText }).content)).toBe('14.0');
  expect(plainText({ blocks: document.body.blocks.slice(1) })).toBe('5\n26 !Zero Divide');
});

test('answers and names given in the text', () => {
  let asked = 0;
  const ask = (prompt: string): string => `${prompt}${++asked}`;
  expect(said([p(field('SET a 5'), field('REF a')), p(field('SET a 6'), field('=a+1')), p(field('ASK b "Who?"'), field('b'), field('FILLIN "Who?"'))], { ask })).toBe('5\n7\nWho?1Who?1');
});

test('the text in a style, before the field or after it', () => {
  expect(said([p(field('STYLEREF "heading 1"')), styled('Heading1', 'One'), styled('Heading1', 'Two'), p(field('STYLEREF 1')), styled('Heading1', 'Three')])).toBe('One\nOne\nTwo\nTwo\nThree');
  expect(one('STYLEREF Nothing')).toBe('Error! No text of specified style in document.');
});

test('STYLEREF \\s removes the prefix and suffix around the numbers', () => {
  const list = { id: 'a', level: 1 };
  const parts = { listDefinitions: { a: { levels: [
    { start: 1, format: 'decimal', text: '%1.' }, { start: 1, format: 'decimal', text: 'Part %1 (Sec. %2).' },
  ] } }, lists: { a: { definition: 'a' } } };
  const body = [styled('Heading1', 'top', { list: { ...list, level: 0 } }), styled('Heading2', 'sub', { list }),
    p(field('STYLEREF 2 \\s'), '|', field('STYLEREF 2 \\n'), '|', field('STYLEREF 2 \\s \\t'))];
  expect(said(body, {}, parts).split('\n').at(-1)).toBe('1 (Sec. 1|Part 1 (Sec. 1)|1(.1');
});

test('a header keeps the result of a chapter reference until the page is laid out', () => {
  const h = { blocks: [p(field('QUOTE "\x13 STYLEREF 1 \\n \x14\x15 \x13 STYLEREF 1 \x14\x15"', 'Chapter 1 Intro'))] };
  const doc = documentOf([styled('Heading1', 'New title')], { headers: { h }, section: { ...LETTER, headers: { default: 'h' } } });
  expect(plainText(updateFields(doc).document.headers['h']!)).toBe('Chapter 1 Intro');
});

test('pages', () => {
  const far = [p(field('PAGEREF Far')), p(field('PAGEREF Far \\p')), p(field('PAGEREF Near \\p')), p(marked('Near', run('x'))), p(field('PAGE \\* roman'), ' of ', field('NUMPAGES')), p(marked('Far', run('x')))];
  expect(said(far, { paginate })).toBe('2\non page 2\nbelow\nx\ni of 9\nx');
  const formats = [p(marked('Mark', run('here'))), p(field('PAGEREF mark \\* DollarText')), p(field('PAGE \\* DollarText'))];
  expect(said(formats, { paginate })).toBe('here\none and 00/100\none and 00/100');
});

test('notes', () => {
  const note = (): Inline => embedded({ type: 'footnote', content: { blocks: [p('n')] } } as never);
  expect(said([p('a', note()), p('b', marked('N', note())), p(field('NOTEREF N'))])).toBe('a\nb\n2');
});

// ---- contents ----

const contents = (instruction: string, more: Block[], options: UpdateOptions = { paginate }) => {
  const { document } = updateFields(documentOf([p(field(instruction, 'old')), ...more]), options), end = document.body.blocks.findIndex((block) => isParagraph(block) && block.content[0]?.embed?.type === 'fieldEnd');
  const show = ({ type, ...rest }: { type: string }): string => (type === 'fieldStart' && (rest as FieldStart).instruction.startsWith('PAGEREF') ? '#' : '');
  return { document, lines: plainText({ blocks: document.body.blocks.slice(0, end) }, show as never).split('\n'), blocks: document.body.blocks.slice(0, end) as Paragraph[] };
};

test('contents from headings, with pages and links', () => {
  const { document, lines, blocks } = contents('TOC \\o "1-2" \\h', [styled('Heading1', 'One'), p('x'), styled('Heading2', 'Two\tb'), p('x'), styled('Heading3', 'Three'), styled('Heading1', ''), styled('Heading1', 'Four')]);
  expect(lines).toEqual(['One\t#1', 'Two b\t#2', 'Four\t#3']); // the contents themselves have moved what is below them
  expect(blocks.map(({ props }) => props.style)).toEqual(['TOC1', 'TOC2', 'TOC1']);
  expect(blocks[0]!.props.tabs).toEqual([{ at: 468, align: 'end', leader: 'dot' }]);
  expect(document.styles['TOC1']).toBeDefined();
  const { anchor } = blocks[1]!.content[0]!.props.link!, heading = document.body.blocks.find((block) => isParagraph(block) && block.props.style === 'Heading2') as Paragraph;
  expect(heading.content[0]!.embed).toMatchObject({ type: 'bookmarkStart', name: anchor });
  expect(updateFields(document, { paginate }).ops).toEqual([]);
});

test('contents from styles, outline levels and entries in the text', () => {
  const body = [styled('Quote', 'Q'), paragraph('Direct', { outlineLevel: 1 }), styled('Heading1', 'H'), p('text', field('TC "Entry" \\l 2')), p(field('TC "Other" \\f x'))];
  expect(contents('TOC \\n \\t "Quote,3" \\u \\f', body).lines).toEqual(['Q', 'Direct', 'H', 'Entry']);
  expect(contents('TOC \\n \\t "Quote,3"', body).blocks[0]!.props.style).toBe('TOC3');
  expect(contents('TOC \\f x \\p "."', body).lines).toEqual(['Other.#2']);
});

test('figures, and nothing to list', () => {
  const caption = (text: string): Block => p('Figure ', field('SEQ Figure', '1'), text);
  expect(contents('TOC \\c "Figure"', [caption(': Tree'), caption(': House')]).lines).toEqual(['Figure 1: Tree\t#1', 'Figure 2: House\t#1']);
  expect(contents('TOC \\a "Figure" \\n', [caption(': Tree')]).lines).toEqual(['Tree']);
  expect(said([p(field('TOC \\c Table', 'x'))], { paginate })).toBe('No table of figures entries found.');
});

test('an index', () => {
  const entry = (text: string): Block => p('x', field(`XE ${text}`));
  const { lines, blocks } = contents('INDEX \\h A', [entry('zebra'), entry('"ant:queen" \\b'), entry('ant'), entry('"ant"'), entry('Älg \\t "See elk"'), entry('"item\\:one"'), entry('ant')]);
  expect(lines).toEqual(['A', 'Älg. See elk', 'ant, 3, 4', 'queen, 3', 'I', 'item:one, 3', 'Z', 'zebra, 2']); // which are behind the index
  expect(blocks.map(({ props }) => props.style).slice(0, 4)).toEqual(['IndexHeading', 'Index1', 'Index1', 'Index2']);
  const more = [entry('b'), entry('b:x'), entry('b:y'), entry('c:z'), entry('b \\t "See c"'), entry('"10 a"'), entry('"9 a"')];
  expect(contents('INDEX \\r', more).lines).toEqual(['10 a, 3', '9 a, 3', 'b, 2, See c; x, 2; y, 2', 'c: z, 2']);
});

test('the section after an index in columns goes on where that ends, as an operation on the text', () => {
  const section = { ...LETTER, pageNumbers: { start: 5 } }, document = documentOf([p(field('INDEX \\c 2', 'old')), p('x', field('XE a')), paragraph('last', { section }), p('')]), { ops, document: after } = updateFields(document, { paginate });
  expect(ops.filter(({ path }) => path.includes('blocks'))).toEqual([]);
  expect((after.body.blocks.at(-2) as Paragraph).props.section).toEqual({ ...section, pageNumbers: {}, start: 'continuous' });
});

test('an index in columns stands in a section of its own', () => {
  const entry = p('x', field('XE a')), section = { ...LETTER, headers: { default: 'h' }, pageNumbers: { start: 5, format: 'lowerRoman' } };
  const document = documentOf([p('before'), p(field('INDEX \\c 2 \\e "\t"', 'old')), entry], { section }), after = updateFields(document, { paginate }).document;
  const paragraphs = (made: WordDocument) => made.body.blocks as readonly Paragraph[], { start, ...numbers } = section.pageNumbers, sections = paragraphs(after).map(({ props }) => props.section);
  expect(plainText(after.body)).toBe('before\n\na\t2\n\n\nx');
  const { headers: _, ...own } = section;
  expect(sections).toEqual([undefined, section, undefined, { ...own, pageNumbers: numbers, start: 'continuous', columns: { count: 2, gap: 36 } }, undefined, undefined]);
  expect(after.section).toEqual({ ...section, pageNumbers: numbers, start: 'continuous' });
  expect(paragraphs(after)[2]!.props.tabs).toEqual([{ at: 216, align: 'end', leader: 'dot' }]);
  // From then on they stay, with what has been changed about them.
  expect(updateFields(after, { paginate }).ops).toEqual([]);
  const wider = apply(after, { path: ['body', 'blocks', 3, 'props', 'section', 'columns', 'gap'], set: 50 }), more = apply(wider, { path: ['body', 'blocks'], at: 5, remove: 0, insert: [p(field('XE b'))] });
  expect(paragraphs(updateFields(more, { paginate }).document).flatMap(({ props }) => sectionOf(props)?.columns?.gap ?? [])).toEqual([36, 50]);
});

test('a table of authorities', () => {
  const cite = (text: string): Block => p('x', field(`TA ${text}`));
  const body = [cite('\\l "Hotels v. Leisure Time" \\c 2'), cite('\\l "Baldwin v. Alberti, 58 Wn. 2d 243 (1961)" \\s "Baldwin" \\c 1 \\b'), ...Array.from({ length: 5 }, () => p('y')), cite('\\s "Baldwin"'), cite('\\s "nowhere"'), cite('\\l "Able v. Baker" \\c 1')];
  const { lines, blocks } = contents('TOA \\h \\c 1', body);
  expect(lines).toEqual(['Cases', 'Able v. Baker\t3', 'Baldwin v. Alberti, 58 Wn. 2d 243 (1961)\t2, 3']);
  expect(blocks.map(({ props }) => props.style)).toEqual(['TOAHeading', 'TableofAuthorities', 'TableofAuthorities']);
  expect(contents('TOA \\c 2 \\e ": "', body).lines).toEqual(['Hotels v. Leisure Time: 1']);
  expect(contents('TOA \\c 1 \\p', [cite('\\l A \\c 1'), ...Array.from({ length: 25 }, () => cite('\\s A'))]).lines).toEqual(['A\tpassim']);
  expect(said([p(field('TOA \\c 3', 'x'))], { paginate })).toBe('No table of authorities entries found.');
});
