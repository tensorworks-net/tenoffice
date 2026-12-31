import { expect, test } from 'vitest';
import { isParagraph, plainText, type Embed, type Paragraph, type RichText } from '../../core/text/text.ts';
import { frameOf } from '../model.ts';
import type { FieldStart, InlineDrawing, MathEmbed, Note, Ruby, SectionProps, Table, WordDocument } from '../model.ts';
import { labelsOf, resolveParagraph, resolveRun, resolveTable } from '../resolve/index.ts';
import { read as readFile, readFragment } from './read.ts';
import { write } from './write.ts';

const FONTS = '{\\fonttbl{\\f0\\fswiss Arial;}{\\f1\\froman\\fcharset204 Times{\\*\\falt Tinos};}{\\f2\\fnil\\fcharset128 MS Mincho;}{\\f3\\ftech\\fcharset2 Symbol;}{\\f4\\fcharset177 David;}}';
const bytes = (source: string): Uint8Array => Uint8Array.from(source, (letter) => letter.charCodeAt(0));
const read = (body: string, header = ''): WordDocument => readFile(bytes(`{\\rtf1\\ansi\\ansicpg1252\\deff0${FONTS}{\\colortbl;\\red255\\green0\\blue0;\\red0\\green0\\blue255;}${header}${body}}`));

const paragraphs = ({ blocks }: RichText): Paragraph[] => blocks.filter(isParagraph);
const textOf = ({ content }: Paragraph): string => content.map(({ text, embed }) => text ?? `<${embed!.type}>`).join('');
const texts = (text: RichText): string[] => paragraphs(text).map(textOf);
const first = (body: string, header?: string): Paragraph => paragraphs(read(body, header).body)[0]!;
const props = (body: string): unknown => first(`\\pard\\plain ${body}`).content[0]!.props;
const sectionsOf = ({ body, section }: WordDocument): SectionProps[] => [...paragraphs(body).flatMap(({ props }) => (props.section ? [props.section as SectionProps] : [])), section];
const embedIn = <T extends Embed>(body: string, type: string): T => first(body).content.find(({ embed }) => embed?.type === type)!.embed as T;

// ---- characters ----

test('text that says its own character set, until the font changes', () => {
  expect(texts(read("\\cchs204 \\'e1\\f0 \\'e1{\\cchs186 \\'e1}\\'e1").body)).toEqual(['бáįá']);
});

test('a document from right to left, or from top to bottom', () => {
  expect(read(' a', '\\rtldoc').section.rtl).toBe(true);
  expect(read('\\sectd a', '\\vertdoc').section.direction).toBe('down');
  const { rtl, direction } = read('\\sectd\\ltrsect\\horzsect a', '\\rtldoc\\vertdoc').section;
  expect([rtl, direction]).toEqual([false, undefined]);
});

test('names in a document of two-byte characters, which are not in the code page of a font', () => {
  const level = "{\\listlevel\\levelnfc0{\\leveltext\\'03\\'ab\\'65\\'00\\'a1B;}{\\levelnumbers\\'02;}}", header = "{\\fonttbl{\\f0\\froman\\fcharset0 @\\'b7s\\'b2\\'d3\\'a9\\'fa\\'c5\\'e9 Western;}}{\\stylesheet{\\s1\\f0 \\'ad\\'b6\\'ad\\'ba;}}{\\info{\\author \\'a4\\'fd}}";
  const document = readFile(bytes(`{\\rtf1\\ansi\\ansicpg950\\deff0${header}{\\*\\listtable{\\list${level}\\listid5}}{\\*\\listoverridetable{\\listoverride\\listid5\\listoverridecount0\\ls1}}\\pard\\f0\\ls1 a\\par}`));
  expect([Object.keys(document.fonts ?? {})[0], Object.values(document.styles).some(({ name }) => name === '頁首'), document.properties.author, labels(document)[0]]).toEqual(['@新細明體', true, '王', '前1、']);
});

test('document variables accept punctuation written as control words', () => {
  expect(read('{\\*\\docvar{Note}{\\ldblquote one\\emdash two\\rdblquote}}').settings.variables).toEqual({ Note: '“one—two”' });
});

test('text in the code pages of its fonts', () => {
  expect(first("caf\\'e9 {\\f1\\'cf\\'f0}{\\f2\\'82\\'a0\\'83\\\\}{\\f4\\'f9}").content.map(({ text }) => text).join('')).toBe('café Прあソש');
});

test('Unicode with what stands in for it', () => {
  expect(texts(read("\\u1055?\\u8364\\'80{\\uc0\\u65 b}{\\uc2\\u-10179 xx\\u-8704 xxc}\\uc1{\\upr{no}{\\*\\ud{yes}}}").body)).toEqual(['П€Ab😀cyes']);
  // A half without the other, and one whose other half is in a group of its own.
  expect(texts(read('\\uc1\\u-10187 ?a {\\u-10179 ?}{\\u-8704 ?}').body)).toEqual(['\ufffda 😀']);
});

test('signs and breaks', () => {
  expect(texts(read("a\\tab b\\line c\\~d\\_e\\-f\\emdash\\ldblquote\\page\\column\\{\\}\\\\").body)).toEqual(['a\tb\vc\u00a0d\u2011e\u00adf—“\f\x0e{}\\']);
});

test('stray control bytes in text, quoted line ends and literal tabs', () => { // Word 2021, forcepoint-105.rtf
  expect(texts(read("a\x1cb\\'1cc\\'00d\tE\\'09F\\'0aG\\'0dH").body)).toEqual(['a_b_c_d\tE_F', 'G', 'H']);
  expect(texts(read("\\u65\\'1c\\u66\\'0a\\u67\\'09X").body)).toEqual(['ABCX']);
});

test('the script of the next font, and that of the text', () => {
  const fonts = '{\\fonttbl{\\f0\\fcharset0 A;}{\\f1\\fcharset128 B;}{\\f2\\fcharset0 C;}{\\f3\\fcharset2 Symbol;}}', runs = (body: string): unknown => first(body, fonts).content.map(({ text, props }) => [text, props.font]);
  // Only \\f says that the text is of it, \\af goes before all text.
  expect(runs("{\\loch\\af2\\hich\\af2\\dbch\\af1 a\\'92}")).toEqual([['a\u2019', { latin: 'C', other: 'C', eastAsian: 'B' }]]);
  expect(runs("{\\loch\\af2\\hich\\af2\\dbch\\f1 \\'82\\'a0}")).toEqual([['\u3042', { latin: 'C', other: 'C', eastAsian: 'B' }]]);
  expect(runs("{\\dbch\\af1 {a}{\\f3\\'b7}{\\f2 b}}")).toEqual([['a', { eastAsian: 'B' }], ['\uf0b7', { eastAsian: 'B', symbol: 'Symbol' }], ['b', { latin: 'C', other: 'C', eastAsian: 'B' }]]);
});

test('symbols are in the private place of their font', () => {
  expect(first("{\\f3\\'b7}").content[0]).toMatchObject({ text: '\uf0b7', props: { font: { symbol: 'Symbol' } } });
});

test('formatting ends with its group', () => {
  expect(first('a{\\b b{\\i c}\\b0 d}e').content.map(({ text, props: { bold, italic } }) => [text, bold, italic])).toEqual([['a', undefined, undefined], ['b', true, undefined], ['c', true, true], ['de', undefined, undefined]]);
});

test('sizes, colors, lines and places', () => {
  expect(props('\\fs30\\cf1\\ulwave\\ulc2\\expndtw20\\super\\charscalex150\\kerning20\\strikel\\scaps a')).toMatchObject({ size: 15, color: { rgb: 'FF0000' }, underline: 'wave', underlineColor: { rgb: '0000FF' }, spacing: 1, script: 'super', scale: 1.5, caps: 'small' });
  expect(props('\\highlight1\\up6\\lang1031 a')).toMatchObject({ highlight: { rgb: 'FF0000' }, raise: 3, language: 'de-DE' });
});

test('the color of a theme that the file does not have is the one that stands beside it', () => {
  const { content } = readFile(bytes(`{\\rtf1${FONTS}{\\colortbl;\\caccentone\\ctint255\\cshade191\\red47\\green84\\blue150;}\\cf1 a}`)).body.blocks[0] as Paragraph;
  expect(content[0]!.props.color).toEqual({ rgb: '2F5496' });
});

test('tracked changes have their authors', () => {
  const { content } = first('{\\revised\\revauth1\\revdttm-1540159386 a}{\\deleted\\revauthdel1 b}', '{\\*\\revtbl{Unknown;}{Ann;}}');
  expect(content[0]!.props.inserted).toMatchObject({ author: 'Ann' });
  expect(content[1]!.props.deleted).toMatchObject({ author: 'Ann' });
});

// ---- styles and paragraphs ----

test('empty aliases and out-of-range outline levels leave the valid style and its outline level alone', () => {
  const doc = read('\\pard\\s1\\outlinelevel-2 text', '{\\stylesheet{\\s0 Normal;}{\\s1\\sbasedon0\\outlinelevel2 Base,First,,Second,;}}');
  expect(doc.styles['Base']?.aliases).toBe('First,Second');
  expect(resolveParagraph(doc, paragraphs(doc.body)[0]!.props).props.outlineLevel).toBe(2);
});
test('what a style says is not said again', () => {
  const document = read('\\pard\\plain\\s1\\sb240\\b\\fs32 a\\par\\pard\\plain\\s1\\sb120\\b0\\fs32 b\\par', '{\\stylesheet{\\snext0 Normal;}{\\s1\\sbasedon0\\snext0\\sb240\\b\\fs32 heading 1;}{\\*\\cs2\\additive\\i Emphasis;}}'), [one, two] = paragraphs(document.body);
  expect(document.styles).toMatchObject({ Normal: { name: 'Normal' }, Heading1: { name: 'heading 1', basedOn: 'Normal', next: 'Normal', paragraph: { spaceBefore: 12 }, character: { bold: true, size: 16 } } });
  expect([one!.props, one!.content[0]!.props]).toEqual([{ style: 'Heading1' }, {}]);
  expect([two!.props, two!.content[0]!.props]).toEqual([{ style: 'Heading1', spaceBefore: 6 }, { bold: false, boldComplex: false }]);
});

test('paragraphs: indents, spacing, tabs, borders', () => {
  expect(first('\\pard\\li720\\fi-360\\ri100\\sa120\\sl360\\slmult1\\qj\\keepn\\tqr\\tldot\\tx1440\\brdrb\\brdrdb\\brdrw15\\brsp20\\brdrcf1\\cbpat2 a').props).toMatchObject({
    indentStart: 36, indentFirst: -18, indentEnd: 5, spaceAfter: 6, lineSpacing: { multiple: 1.5 }, align: 'justify', keepWithNext: true, tabs: [{ at: 72, align: 'end', leader: 'dot' }],
    borderBottom: { style: 'double', width: 0.75, space: 1, color: { rgb: 'FF0000' } }, shading: { fill: { rgb: '0000FF' } },
  });
  expect(first('\\pard\\sl-240 a').props.lineSpacing).toEqual({ exactly: 12 });
});

test('\\pard and \\plain go back to what is usual', () => {
  const [one, two] = paragraphs(read('\\qc\\b a\\par\\pard\\plain b\\par').body);
  expect(one!.props.align).toBe('center');
  expect([two!.props, two!.content[0]!.props.bold]).toEqual([{}, undefined]);
});

// ---- lists ----

const LISTS = "{\\*\\listtable{\\list\\listtemplateid1{\\listlevel\\levelnfc0\\levelstartat1{\\leveltext\\'02\\'00.;}{\\levelnumbers\\'01;}\\fi-360\\li720}{\\listlevel\\levelnfc4\\levelstartat1{\\leveltext\\'04\\'00.\\'01);}{\\levelnumbers\\'01\\'03;}\\fi-360\\li1440}\\listid7}}{\\*\\listoverridetable{\\listoverride\\listid7\\listoverridecount0\\ls1}{\\listoverride\\listid7\\listoverridecount1{\\lfolevel\\listoverridestartat\\levelstartat5}\\ls2}}";
const labels = (document: WordDocument): (string | undefined)[] => document.body.blocks.map((_, i) => labelsOf(document, document.body).paragraphs.get(i)?.text);

test('lists with levels, and one that starts elsewhere', () => {
  const document = read('{\\pard\\ls1{\\listtext 1.\\tab}a\\par}{\\pard\\ls1\\ilvl1\\li1440\\fi-360{\\listtext x}b\\par}{\\pard\\ls1 c\\par}{\\pard\\ls2 d\\par}', LISTS);
  expect(texts(document.body)).toEqual(['a', 'b', 'c', 'd']);
  expect(labels(document)).toEqual(['1.', '1.a)', '2.', '5.']);
  // What the list says already is not said again, and what a paragraph does not say is zero.
  expect(paragraphs(document.body).map(({ props }) => props)).toEqual([{ list: { id: '1', level: 0 }, indentStart: 0, indentFirst: 0 }, { list: { id: '1', level: 1 } }, { list: { id: '1', level: 0 }, indentStart: 0, indentFirst: 0 }, { list: { id: '2', level: 0 }, indentStart: 0, indentFirst: 0 }]);
});

test('lists as Word 6 had them', () => {
  const pn = "{\\*\\pn\\pnlvlbody\\pndec\\pnstart3\\pnindent360{\\pntxta )}}", document = read(`{\\pard${pn}\\li360\\fi-360{\\pntext 3)\\tab}a\\par}{\\pard${pn}\\li360\\fi-360{\\pntext 4)\\tab}b\\par}{\\pard{\\*\\pn\\pnlvlblt\\pnf3\\pnindent360{\\pntxtb\\'b7}}{\\pntext x}c\\par}`);
  expect(labels(document)).toEqual(['3)', '4)', '\uf0b7']);
});

test('a paragraph without a number between those of an old list, whose place is not text', () => {
  const pn = '{\\*\\pn\\pnlvlbody\\pndec\\pnstart1{\\pntxta .}}', document = read(`{\\pntext 1.\\tab}\\pard${pn}a\\par{\\pntext\\tab}\\pard{\\*\\pn\\pnlvlcont\\pndec}b\\par{\\pntext\\tab}c\\par{\\pntext 2.\\tab}\\pard${pn}d\\par`);
  expect(texts(document.body)).toEqual(['a', 'b', 'c', 'd']);
  expect(labels(document)).toEqual(['1.', undefined, undefined, '2.']);
});

test('old numbers count as the file shows them', () => {
  const pn = (level: string, words: string): string => `{\\*\\pn\\pnlvl${level}${words}}`;
  const of = (...pairs: readonly (readonly [number: string, saved: string])[]): unknown => labels(read(pairs.map(([number, saved]) => `${saved && `{\\pntext ${saved}\\tab}`}\\pard${number}x\\par`).join('')));
  const [A, one, point] = [pn('1', '\\pnucltr\\pnstart1{\\pntxta .}'), pn('2', '\\pndec\\pnstart2{\\pntxta )}'), pn('2', '\\pndec\\pnstart1{\\pntxtb .}')];
  expect(of([A, 'A.'], [one, '2)'], [one, '3)'], [A, 'B.'], [one, '1)'], [one, '2)'], [A, 'A.'])).toEqual(['A.', '2)', '3)', 'B.', '1)', '2)', 'A.']);
  // Whether the number above is shown as well.
  const [plain, under] = [pn('1', '\\pndec\\pnstart1'), pn('2', '\\pnprev1\\pnucltr\\pnstart1{\\pntxta .}')];
  expect(of([plain, '1'], [point, '1.1'], [point, '1.2'], [plain, '2'], [under, 'A.'], [under, 'B.'])).toEqual(['1', '1.1', '1.2', '2', 'A.', 'B.']);
  // As the words have it, where the file shows nothing: another start is another list, and so is another look.
  const from = (start: number): string => pn('1', `\\pndec\\pnstart${start}{\\pntxta .}`);
  expect(of([from(6), ''], [from(6), ''], [from(10), ''], [A, ''], [one, ''], [under, ''], [A, ''])).toEqual(['6.', '7.', '10.', 'A.', '2)', 'A.A.', 'B.']);
  expect(of([pn('10', '\\pndec\\pnstart1{\\pntxta .}'), ''], [pn('11', "{\\pntxtb \\'95}"), ''])).toEqual(['1.', '•']);
});

test('a paragraph in a list that is not there has its old number, or the one that was saved', () => {
  const document = read('{\\pntext 1.\\tab}\\pard{\\*\\pn\\pnlvlbody\\pndec\\pnstart1{\\pntxta .}}\\ls3 a\\par{\\listtext 7.\\tab}\\pard\\ls4 b\\par', '{\\*\\listoverridetable{\\listoverride\\listid9\\ls4}}');
  expect([labels(document), texts(document.body)]).toEqual([['1.', undefined], ['a', '7.\tb']]);
});

test('an old list that does not say what kind of number it has', () => {
  expect(labels(read("\\pard{\\*\\pn\\pnlvl1\\pnstart1{\\pntxta \\'95}}a\\par"))).toEqual(['•']);
  expect(labels(read('\\pard{\\*\\pn\\pnlvl1\\pnstart2\\pnuldash{\\pntxta .}}a\\par'))).toEqual(['2.']);
});

// ---- tables ----

const tableIn = (body: string): Table => read(body).body.blocks.find(({ type }) => type === 'table') as unknown as Table;
const cellsOf = (table: Table): string[][] => table.rows.map(({ cells }) => cells.map(({ content }) => texts(content).join('/')));

test('a table: columns, borders, joined cells', () => {
  const table = tableIn('\\trowd\\trgaph100\\trleft0\\trhdr\\clvmgf\\clbrdrt\\brdrs\\brdrw10\\cellx1000\\clcbpat1\\clvertalc\\cellx3000\\pard\\intbl a\\cell b\\par c\\cell\\row\\trowd\\trgaph100\\trleft0\\clvmrg\\cellx1000\\cellx2000\\cellx3000\\pard\\intbl\\cell d\\cell e\\cell\\row\\pard x');
  expect(cellsOf(table)).toEqual([['a', 'b/c'], ['', 'd', 'e']]);
  expect(table.columns).toEqual([50, 50, 50]);
  expect(table.rows[0]!.props.header).toBe(true);
  expect(table.rows[0]!.cells.map(({ props }) => props)).toMatchObject([{ merge: 'start', borders: { top: { style: 'single', width: 0.5 } } }, { span: 2, shading: { fill: { rgb: 'FF0000' } }, verticalAlign: 'center' }]);
  expect(table.rows[1]!.cells[0]!.props.merge).toBe('continue');
});

test('a missing border width means six eighths and a given width is truncated in eighths', () => { // fdo68779.rtf, tdf117403.rtf
  const top = (words: string) => tableIn('\\trowd\\clbrdrt' + words + '\\cellx1800\\pard\\intbl a\\cell\\row\\pard')
    .rows[0]!.cells[0]!.props.borders!.top!;
  expect(top('\\brdrdb')).toMatchObject({ style: 'double', width: 0.75 });
  expect([-1, 0, 1, 7, 8, 12, 13, 19, 240, 300, 31681, 31682].map((n) => top('\\brdrs\\brdrw' + n).width))
    .toEqual([0.25, 0.25, 0.25, 0.25, 0.375, 0.5, 0.625, 0.875, 12, 12, 12, 0.25]);
  expect(first('\\pard\\brdrt\\brdrs\\brdrnil a').props.borderTop).toBeUndefined();
  expect(top('\\brdrhair\\brdrw15').width).toBe(0.75);
  expect(top('\\brdrw15\\brdrhair').width).toBe(0.25);
  expect(top('\\brdrth\\brdrw10')).toMatchObject({ style: 'single', width: 0.5 });
  expect(top('\\brdrw10\\brdrth').width).toBe(1);
  expect(top('\\brdrw240\\brdrth\\brdrth').width).toBe(16);
  expect(first('\\pard\\brdrt\\brdrw240\\brdrth\\brdrth a').props.borderTop?.width).toBe(12);
});

test('a horizontal merge takes just its final side from the last cell', () => { // 847096.rtf
  const joined = (end: string) => tableIn('\\trowd\\clmgf\\clbrdrl\\brdrs\\brdrw15\\clbrdrb\\brdrs\\brdrw15\\cellx1800'
    + '\\clmrg\\clbrdrr\\brdrs\\brdrw30\\cellx3600\\clmrg\\clbrdrt\\brdrs\\brdrw40' + end
    + '\\cellx5400\\pard\\intbl test\\cell\\cell\\cell\\row\\pard').rows[0]!.cells[0]!.props.borders;
  const edges = joined('\\clbrdrr\\brdrs\\brdrw10');
  expect(edges).toMatchObject({ start: { width: 0.75 }, bottom: { width: 0.75 }, end: { width: 0.5 } });
  expect(edges?.top).toBeUndefined();
  expect(joined('')?.end).toBeUndefined();
});

test('a table in a cell', () => {
  const table = tableIn('\\pard\\intbl a\\par\\pard\\intbl\\itap2 b\\nestcell c\\nestcell{\\*\\nesttableprops\\trowd\\cellx500\\cellx1000\\nestrow}{\\nonesttables\\par}\\pard\\intbl d\\cell\\trowd\\cellx3000\\row'), inner = table.rows[0]!.cells[0]!.content.blocks;
  expect(inner.map(({ type }) => type)).toEqual(['paragraph', 'table', 'paragraph']);
  expect(cellsOf(inner[1] as unknown as Table)).toEqual([['b', 'c']]);
});

test('a table whose last row is not ended', () => {
  expect(cellsOf(tableIn('\\trowd\\cellx1000\\cellx2000\\intbl a\\cell b\\cell'))).toEqual([['a', 'b']]);
});

test('extra cells in a damaged row become paragraphs of the last declared cell', () => {
  const row = '\\trowd\\cellx1000\\cellx3000\\pard\\intbl ';
  const table = tableIn(row + 'a\\cell b\\cell c\\cell d\\cell\\row ' + row + 'e\\cell f\\cell\\row\\pard x');
  expect(cellsOf(table)).toEqual([['a', 'b/c/d'], ['e', 'f']]);
  expect(table.columns).toEqual([50, 100]);
});

test('rows with their height, place, margins and widths, and who changed them', () => {
  const table = tableIn('\\trowd\\trgaph100\\trleft400\\trrh-300\\trqc\\trkeep\\trpaddl60\\trpaddfl3\\trspdl20\\trspdfl3\\trspdr20\\trspdfr3\\trspdt20\\trspdft3\\trspdb20\\trspdfb3\\trftsWidth2\\trwWidth2500\\clpadt80\\clpadft3\\clftsWidth3\\clwWidth1000\\cltxbtlr\\cellx1400\\pard\\intbl a\\cell\\row'), [row] = table.rows;
  expect(table.props).toMatchObject({ width: { percent: 0.5 }, align: 'center', cellMargins: { start: 3 } });
  expect(row!.props).toMatchObject({ height: { points: 15, rule: 'exactly' }, cantSplit: true });
  expect(row!.cells[0]!.props).toMatchObject({ direction: 'up', width: 50 });
});

test('a table that text goes around', () => {
  expect(tableIn('\\trowd\\tphpg\\tpvpara\\tposx1000\\tposyc\\tdfrmtxtLeft180\\tdfrmtxtRight200\\tabsnoovrlp1\\cellx1000\\pard\\intbl a\\cell\\row').props.floating).toMatchObject({ x: { relativeTo: 'page', offset: 50 }, y: { relativeTo: 'paragraph', align: 'center' }, margin: { start: 9, end: 10 }, overlap: false });
});

test('cells that were inserted or deleted, with their authors', () => {
  const table = tableIn('{\\*\\revtbl{Unknown;}{Ann;}}\\trowd\\clins\\clinsauth1\\clinsdttm-1541273133\\cellx1000\\cldel\\cldelauth1\\cldeldttm-1541273133\\cellx2000\\pard\\intbl a\\cell b\\cell\\row');
  expect(table.rows[0]!.cells.map(({ props }) => props)).toMatchObject([{ inserted: { author: 'Ann' } }, { deleted: { author: 'Ann' } }]);
});

// ---- sections ----

test('lines around the page, numbers of lines and pages, and notes of a section', () => {
  const { section } = read('\\sectd\\pgbrdrt\\brdrs\\brdrw20\\brsp480\\pgbrdropt33\\linemod5\\linex360\\linecont\\pgnlcrm\\pgnstarts3\\pgnrestart\\sftnnalc\\sftnrestart\\vertalc\\colno1 a');
  expect(section).toMatchObject({
    borders: { top: { style: 'single', width: 1, space: 24 }, display: 'first', offsetFrom: 'page' }, lineNumbers: { every: 5, distance: 18, restart: 'continuous' },
    pageNumbers: { format: 'lowerRoman', start: 3 }, footnotes: { format: 'lowerLetter', restart: 'section' }, verticalAlign: 'center',
  });
});

test('a picture on the page uses the count of eighths as whole points', () => {
  const doc = read('\\sectd\\pgbrdrt\\brdrart1\\brdrw12\\pgbrdrb\\brdrart1 a');
  for (const { section } of [doc, readFile(write(doc))]) {
    expect(section.borders).toMatchObject({ top: { style: 'apples', width: 4 }, bottom: { style: 'apples', width: 0 } });
  }
});

test('sections with their pages, columns and headers', () => {
  const document = read('\\paperw12240\\margl1440\\sectd\\sbknone\\cols2\\colsx400{\\header top\\par}{\\footerf last\\par}a\\sect\\sectd\\lndscpsxn\\pgwsxn15840\\pghsxn12240 b'), [one, two] = paragraphs(document.body), section = one!.props.section as SectionProps;
  expect(section).toMatchObject({ width: 612, columns: { count: 2, gap: 20 } });
  expect(texts(document.headers[section.headers!.default!]!)).toEqual(['top']);
  expect(texts(document.headers[section.footers!.first!]!)).toEqual(['last']);
  // Word says a header again before the section ends. Nobody would see the first.
  const headersOf = (words: string): unknown => { const { headers, body } = read(`\\facingp\\sectd${words}a\\sect\\sectd b`), { default: right = '', even = '' } = (paragraphs(body)[0]!.props.section as SectionProps).headers!; return [Object.keys(headers).length, texts(headers[right]!), texts(headers[even]!)]; };
  expect(headersOf('{\\headerl left\\par}{\\headerr old\\par}a\\sectd{\\headerr new\\par}')).toEqual([2, ['new'], ['left']]);
  expect(headersOf('{\\header old\\par}{\\header new\\par}')).toEqual([1, ['new'], ['new']]);
  expect(headersOf('{\\header old\\par}{\\headerl left\\par}{\\headerr right\\par}')).toEqual([2, ['right'], ['left']]);
  expect(document.section).toMatchObject({ width: 792, height: 612, landscape: true });
  expect(two!.props.section).toBeUndefined();
});

test('a footer inside an unclosed header takes its text too', () => { // forcepoint-105.rtf
  const { section, headers, body } = read('{\\header Top\\par{\\footer Bottom\\par}End\\par}Body');
  expect(section.headers).toBeUndefined();
  expect(texts(headers[section.footers!.default!]!)).toEqual(['Top', 'Bottom', 'End']);
  expect(texts(body)).toEqual(['Body']);
});

test('a second header or footer word in the same group still lets the section end', () => {
  const document = read('{\\header a\\footer b}First\\sect\\sectd{\\header top}Second');
  const [one, two] = sectionsOf(document);
  expect(texts(document.headers[one!.footers!.default!]!)).toEqual(['ab']);
  expect(texts(document.headers[two!.headers!.default!]!)).toEqual(['top']);
  expect(texts(document.body)).toEqual(['First', 'Second']);
});

test('a footer ending in an unfinished row turns its tables into paragraphs', () => { // Word 2021
  const row = '\\trowd\\cellx1000\\cellx2000\\pard\\intbl A\\cell B\\cell\\row\\pard After\\par';
  const parts = (end: string, start = row) => {
    const { section, headers } = read('{\\footer ' + start + '\\trowd\\cellx1000\\pard\\intbl C\\cell' + end + '}Body');
    return headers[section.footers!.default!]!;
  };
  expect(texts(parts(''))).toEqual(['A', 'B', '', 'After', 'C']);
  const repeated = row.replace('\\row', '\\row\\row');
  expect(texts(parts('', repeated))).toEqual(['A', 'B', '', '', 'After', 'C']);
  expect(texts(parts('\\row', repeated))).toEqual(['After', '']);
  expect(parts('\\row').blocks.map((block) => block.type)).toEqual(['table', 'paragraph', 'table', 'paragraph']);
  expect(parts('\\pard End\\par').blocks.map((block) => block.type)).toEqual(['table', 'paragraph', 'paragraph', 'paragraph']);
});

test('a label outside an old list is not part of the text', () => {
  expect(texts(read('A{\\pntxta after}{\\pntxtb before}B').body)).toEqual(['AB']);
});

test('text before a row mark stays in that row, even after its last declared cell', () => {
  const row = '\\trowd\\cellx2900\\cellx8000\\pard\\intbl a\\cell b\\cell\\pard\\intbl X\\row\\pard Y\\par';
  const document = read(row);
  expect((document.body.blocks[0] as Table).rows[0]!.cells.map(({ content }) => texts(content))).toEqual([['a'], ['b'], ['X']]);
  expect(texts(document.body)).toEqual(['Y']);
});

test('incomplete columns keep valid widths and Word supplies the first missing width', () => { // forcepoint-105.rtf
  const columns = (words: string) => read('\\sectd\\cols3' + words + ' a').section.columns!.widths;
  expect(columns('\\colno1\\colno2')).toBeUndefined();
  expect(columns('\\colno1\\colsr20\\colno3\\colw31681')).toEqual([
    { width: 468, gap: 1 }, { width: 468, gap: 0, missing: true }, { width: 31681 / 20, gap: 0 },
  ]);
  expect(columns('\\colw1800\\colw0\\colno2\\colw100\\colw31682\\colsr32767\\colno3\\colw60')).toEqual([
    { width: 90, gap: 0 }, { width: 5, gap: 0 }, { width: 3, gap: 0 },
  ]);
  const incomplete = read('\\sectd\\cols2\\colno1\\colw4000 A\\column B');
  const saved = readFile(write(incomplete));
  expect(texts(saved.body)).toEqual(['A\x0eB']);
  expect(saved.section.columns?.widths).toEqual([{ width: 200, gap: 0 }, { width: 468, gap: 0, missing: true }]);
});

// ---- what is in the text ----

test('fields, links and bookmarks', () => {
  expect(first('{\\field{\\*\\fldinst{PAGE }}{\\fldrslt 3}}').content.map(({ text, embed }) => text ?? embed!.type)).toEqual(['fieldStart', '3', 'fieldEnd']);
  expect(embedIn<FieldStart>('{\\field{\\*\\fldinst{PAGE }}{\\fldrslt 3}}', 'fieldStart').instruction.trim()).toBe('PAGE');
  expect(first('{\\field{\\*\\fldinst HYPERLINK "https://a.org/" \\\\l "x" \\\\o "tip"}{\\fldrslt b}}').content).toMatchObject([{ text: 'b', props: { link: { url: 'https://a.org/', anchor: 'x', tooltip: 'tip' } } }]);
  expect(first('{\\*\\bkmkstart n}a{\\*\\bkmkend n}').content.map(({ embed }) => embed?.type)).toEqual(['bookmarkStart', undefined, 'bookmarkEnd']);
});

test('field instructions without their own field are text', () => {
  const orphan = '{\\*\\fldinst {page}}{\\fldrslt 1}';
  expect(textOf(first('a' + orphan + 'b'))).toBe('apage1b');
  expect(textOf(first('{\\field{\\*\\fldinst {if }' + orphan + '}}'))).toBe('if page1');
  const intact = '{\\field{\\*\\fldinst {if }' + orphan + '}{\\fldrslt Yes}}';
  expect(textOf(first(intact))).toBe('<fieldStart>Yes<fieldEnd>');
  expect(embedIn<FieldStart>(intact, 'fieldStart').instruction).toBe('if page1');
  expect(textOf(first('{\\field{\\*\\fldinst {if }{\\field' + orphan + '}}}'))).toBe('<fieldStart><fieldEnd>');
});

test('the instruction of a broken field can end a row and still contain live fields', () => { // Word 2021, forcepoint-105.rtf
  const row = '\\trowd\\cellx4000\\cellx8100\\pard\\intbl Alpha\\cell\\pard\\intbl ';
  const bad = '{\\field{\\*\\fldinst {if }{\\unknown{\\*\\fldinst {page}}{\\fldrslt 1}}={\\field{\\*\\fldinst numpages}{\\fldrslt 1}}\\cell\\row\\pard end}}';
  const document = read(row + bad + '\\par Stop\\par');
  for (const { body } of [document, readFile(write(document))]) {
    const { cells } = (body.blocks[0] as Table).rows[0]!;
    expect(cells.map(({ content }) => texts(content))).toEqual([['Alpha'], ['if page1=<fieldStart>1<fieldEnd>']]);
    expect(paragraphs(cells[1]!.content)[0]!.content.find(({ embed }) => embed?.type === 'fieldStart')?.embed).toMatchObject({ instruction: 'numpages' });
    expect(texts(body)).toEqual(['end', 'Stop']);
  }
});

test('a form field', () => {
  expect(embedIn<FieldStart>('{\\field{\\*\\fldinst{FORMCHECKBOX}{\\*\\formfield{\\fftype1\\ffres1\\ffhps20{\\*\\ffname Check}{\\*\\ffhelptext "Help"}\\ffdefres0}}}{\\fldrslt}}', 'fieldStart').form).toMatchObject({ type: 'checkbox', name: 'Check', checked: true, default: false, extra: '<w:helpText w:type="text" w:val="&quot;Help&quot;"/>' });
});

test('notes and comments', () => {
  const document = read('a{\\super\\chftn}{\\footnote\\pard\\plain{\\super\\chftn} note}{\\super *}{\\footnote\\ftnalt\\pard\\plain * end}{\\*\\atrfstart 1}b{\\*\\atrfend 1}{\\*\\atnid AB}{\\*\\atnauthor Ann}\\chatn{\\*\\annotation{\\*\\atnref 1}\\pard\\plain why}', '\\ftnbj '), notes = paragraphs(document.body)[0]!.content.flatMap(({ embed }) => (embed && /note$/.test(embed.type) ? [embed as Note] : []));
  expect(notes.map(({ type, mark, content }) => [type, mark, texts(content)])).toEqual([['footnote', undefined, ['<noteMark> note']], ['endnote', '*', ['* end']]]);
  expect(Object.values(document.comments)).toMatchObject([{ author: 'Ann', initials: 'AB' }]);
  expect(texts(Object.values(document.comments)[0]!.content)).toEqual(['why']);
});

test('footnotes are endnotes in a file that does not say that it has any, and the other way round', () => { // Word 2021, asked with 18 headers
  const body = 'a{\\super\\chftn}{\\footnote\\pard\\plain one}b{\\super\\chftn}{\\footnote\\ftnalt\\pard\\plain two}';
  const kinds = (header: string) => paragraphs(read(body, `${header} `).body)[0]!.content.flatMap(({ embed }) => embed?.type ?? []);
  for (const header of ['\\ftnbj', '\\ftntj', '\\fet1', '\\fet2', '\\fet2\\endnotes', '\\ftnbj\\fet0']) expect(kinds(header)).toEqual(['footnote', 'endnote']);
  for (const header of ['', '\\fet0', '\\endnotes', '\\enddoc', '\\aftnbj', '\\ftnnar']) expect(kinds(header)).toEqual(['endnote', 'footnote']);
});

test('marks of notes as Word writes them: one character is before the note, and what is left of the mark after it', () => {
  const marks = (body: string) => first(body).content.map(({ text, embed }) => text ?? [(embed as Note).mark]);
  expect(marks('a*{\\footnote\\pard\\plain n}, b')).toEqual(['a', ['*'], ', b']);
  expect(marks('word [{\\footnote\\pard\\plain n}1] b')).toEqual(['word ', ['[1]'], ' b']);
  expect(marks('word{\\super [{\\footnote\\pard\\plain n}1]}, b')).toEqual(['word', ['[1]'], ', b']);
  expect(marks('word{\\super [1]{\\footnote\\pard\\plain n}}{\\b b}')).toEqual(['word', ['[1]'], 'b']); // as LibreOffice and we have it
  expect(marks('{\\b word}{\\i{\\footnote\\pard\\plain n}b}')).toEqual(['word', [''], 'b']);
});

test('a note has no notes and no headers of its own', () => {
  const document = read('a{\\super\\chftn}{\\footnote\\pard\\plain{\\super\\chftn} one{\\super\\chftn}{\\footnote\\ftnalt\\pard\\plain{\\super\\chftn} two\\par three}{\\header gone} four}', '\\ftnbj '), [note] = paragraphs(document.body)[0]!.content.flatMap(({ embed }) => (embed?.type === 'footnote' ? [embed as Note] : []));
  expect([texts(note!.content), document.headers]).toEqual([['<noteMark> one<noteMark> two', 'three four'], {}]);
});

const PNG = '89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364600000000600023081d02f0000000049454e44ae426082';
test('a picture, cut and scaled, once though it comes in two forms', () => {
  const document = read(`{\\*\\shppict{\\pict\\picscalex50\\picscaley100\\piccropl100\\picwgoal1000\\pichgoal500\\pngblip ${PNG}}}{\\nonshppict{\\pict\\wmetafile8 0102}}`), { drawing } = paragraphs(document.body)[0]!.content[0]!.embed as InlineDrawing;
  expect(paragraphs(document.body)[0]!.content.length).toBe(1);
  expect(drawing).toMatchObject({ type: 'picture', frame: { width: 22.5, height: 25 }, image: { crop: { left: 0.1 } } });
  expect(Object.values(document.media).map(({ type }) => type)).toEqual(['image/png']);
});

test('a picture that is cut by more than it has', () => {
  const [{ embed } = {}] = first(`{\\pict\\picscalex-10\\picscaley-10\\piccropl1500\\piccropr1500\\picwgoal2000\\pichgoal400\\pngblip ${PNG}}`).content, { drawing } = embed as InlineDrawing;
  expect(drawing).toEqual({ type: 'picture', id: '1', frame: { x: 0, y: 0, width: 5, height: 2 }, image: { type: 'image', media: 'image1.png' } });
});

test('orphaned shape property names and values stay out of the text', () => { // forcepoint-105.rtf
  expect(texts(read('A{\\sp{\\sn shapePath}{\\sv 4}}{\\sp{\\sn fFilled}{\\sv 0}}B').body)).toEqual(['AB']);
  expect(texts(read('A{\\sp{\\sn fLayoutInCell}{^sv 1}}B').body)).toEqual(['A^sv 1B']);
  expect(texts(read('A\\sn B\\sv C').body)).toEqual(['ABC']);
});

test('a shape with text and a place', () => {
  const { drawing, anchor } = embedIn<InlineDrawing>('{\\shp{\\*\\shpinst\\shpleft200\\shptop400\\shpright2200\\shpbottom1400\\shpbxcolumn\\shpbypara\\shpwr2\\shpwrk1{\\sp{\\sn shapeType}{\\sv 2}}{\\sp{\\sn fillColor}{\\sv 255}}{\\shptxt\\pard in\\par}}{\\shprslt{\\*\\do\\dobxcolumn}}}a', 'drawing');
  expect(drawing).toMatchObject({ type: 'shape', geometry: { preset: 'roundRect' }, frame: { width: 100, height: 50 }, fill: { type: 'solid', color: { rgb: 'FF0000' } } });
  expect(texts((drawing as { text?: RichText }).text!)).toEqual(['in']);
  expect(anchor).toMatchObject({ x: { offset: 10 }, y: { offset: 20 }, wrap: 'square', wrapSide: 'left' });
});

test('a drawing of Word 6', () => {
  expect(embedIn<InlineDrawing>('{\\*\\do\\dobxcolumn\\dobypara\\dprect\\dpx100\\dpy100\\dpxsize1000\\dpysize500\\dpfillfgcr255\\dpfillfgcg0\\dpfillfgcb0\\dpfillpat1\\dplinew15}a', 'drawing').drawing).toMatchObject({ type: 'shape', frame: { width: 50, height: 25 } });
});

test('a polygon may be given on its own or as a closed polyline', () => {
  const polygon = (lead: string) => embedIn<InlineDrawing>('{\\do\\dobxpage\\dobypage' + lead + '\\dppolygon\\dppolycount3\\dpfillfgcr200\\dpfillfgcg125\\dpfillfgcb80\\dpfillpat1\\dpptx0\\dppty0\\dpptx500\\dppty500\\dpptx0\\dppty500\\dpx360\\dpy720\\dpxsize500\\dpysize500}a', 'drawing').drawing;
  expect(polygon('')).toEqual(polygon('\\dppolyline'));
  expect(polygon('')).toMatchObject({ type: 'shape', frame: { width: 25, height: 25 }, fill: { type: 'solid', color: { rgb: 'C87D50' } } });
});

test('a formula', () => {
  expect(embedIn<MathEmbed>('{\\mmath{\\*\\moMath{\\mf{\\mnum{\\mr a}}{\\mden{\\mr b}}}}}', 'math').omml).toMatch(/<m:f>.*<m:num>.*a.*<m:den>.*b/s);
});

test('a phonetic guide', () => {
  const { base, text } = embedIn<Ruby>("{\\field{\\*\\fldinst EQ \\\\* jc2 \\\\* hps10 \\\\o\\\\ad(\\\\s\\\\up 9(ka),X)}{\\fldrslt}}", 'ruby');
  expect([texts(base), texts(text)]).toEqual([['X'], ['ka']]);
});

test('a phonetic guide with a bookmark in it', () => {
  const { base } = embedIn<Ruby>("{\\field{\\*\\fldinst EQ \\\\* jc2 \\\\* hps10 \\\\o\\\\ad(\\\\s\\\\up 9(ka),X{\\*\\bkmkstart b}Y{\\*\\bkmkend b}Z)}{\\fldrslt}}", 'ruby');
  expect(plainText(base, ({ type }) => `<${type}>`)).toBe('X<bookmarkStart>Y<bookmarkEnd>Z');
});

test('who wrote it, and the settings', () => {
  const document = read('a', '{\\info{\\title T}{\\author Ann}{\\creatim\\yr2020\\mo2\\dy3\\hr4\\min5}{\\*\\category c}}{\\*\\userprops{\\propname k}\\proptype30{\\staticval v}}\\deftab567\\facingp ');
  expect(document.properties).toMatchObject({ title: 'T', author: 'Ann', created: '2020-02-03T04:05:00Z', category: 'c', custom: { k: 'v' } });
  expect(document.settings).toMatchObject({ defaultTabSize: 28.35, evenAndOddHeaders: true });
});

test('text without a size is 12 points large', () => {
  const document = read('a');
  expect(resolveRun(document, {}, resolveParagraph(document, {})).props).toMatchObject({ size: 12, font: { latin: 'Arial' } });
});

// ---- damage and pieces ----

test('a list outside of the table of lists is one, and no text', () => {
  const list = '{\\list{\\listlevel\\levelnfc0{\\leveltext\\\'02\\\'00.;}{\\levelnumbers\\\'01;}}{\\listname one;}\\listid7}{\\listoverride\\listid7\\listoverridecount0\\ls1}', document = read(`${list}\\pard\\ls1 a`);
  expect(texts(document.body)).toEqual(['a']);
  expect(labels(document)).toEqual(['1.']);
});

test('a hyphen in a label is as Word has it in its own files', () => {
  expect(read('a', "{\\*\\listtable{\\list{\\listlevel\\levelnfc0{\\leveltext\\'03A\\'1e\\'00;}{\\levelnumbers\\'03;}}\\listid7}}").listDefinitions['0']!.levels[0]!.text).toBe('A\u2011%1');
});

test('a section that ends with the file is the last one', () => { // 350387.rtf, which has its header on all pages in Word
  const { body: { blocks }, section, headers } = read('{\\sectd\\marglsxn720{\\header top\\par}a\\par b\\sect }');
  expect([section.marginLeft, texts(headers[section.headers!.default!]!)]).toEqual([36, ['top']]);
  expect(blocks.map((block) => isParagraph(block) && [plainText({ blocks: [block] }), block.props.section])).toEqual([['a', undefined], ['b', undefined]]);
});

test('the number of the page at a place of its own is a frame in the header', () => { // asked of Word 2021
  const document = read('\\sectd\\pgndec\\pgnx6120\\pgny15120 a\\sect\\sectd b\\sect\\sectd\\pgnx2000 c\\sect c\\sect\\sectd{\\header Own\\par}d\\sect\\sectd\\pgnx0\\pgny0 e\\sect\\sectd\\pgny1000{\\header Last\\par}f');
  const shown = sectionsOf(document).map(({ headers }) => headers && paragraphs(document.headers[headers.default!]!).map(({ props, content }) => {
    const { width, x, y } = frameOf(props) ?? {};
    return width === undefined ? content.map(({ text }) => text).join('') : [(x as { offset: number }).offset + width, (y as { offset: number }).offset];
  }));
  expect(shown).toEqual([[[306, 756]], undefined, [[512, 36], [306, 756]], [[512, 36], [306, 756]], ['Own'], undefined, [[576, 50], 'Last']]);
});

test('what a group says of a section ends with it', () => { // asked of Word 2021
  const margins = (body: string): unknown[] => sectionsOf(read(body)).map(({ marginLeft, start }) => [marginLeft, start]);
  expect(margins('\\sectd a\\sect{\\sectd\\sbknone\\marglsxn3000 }b')).toEqual([[72, undefined], [72, undefined]]);
  expect(margins('\\sectd\\marglsxn2000 {\\sectd\\marglsxn3000 a\\sect b}c\\sect d').map((all) => (all as unknown[])[0])).toEqual([150, 100, 100]);
});

test('a section can take back the gutter of the document', () => {
  const { body: { blocks }, section } = read('\\sectd\\guttersxn0 a\\sect\\sectd b\\par', '\\gutter720');
  expect([(blocks.filter(isParagraph)[0]!.props.section as SectionProps).gutter, section.gutter]).toEqual([undefined, 36]);
});

test('the black behind the numbers of Word 2000 is not there', () => {
  const level = (fill: string): unknown => read('a', `{\\*\\listtable{\\list{\\listlevel\\levelnfc0{\\leveltext\\'02\\'00.;}{\\levelnumbers\\'01;}\\chbrdr\\brdrnone\\chshdng0${fill}}\\listid7}}`).listDefinitions['0']!.levels[0]!.character?.shading;
  expect([level('\\chcfpat1\\chcbpat1'), level('\\chcbpat1')]).toMatchObject([undefined, { fill: { rgb: 'FF0000' } }]);
});

test('words of a level that have no number, as Word writes them', () => {
  const level = (words: string) => read('a', `{\\*\\listtable{\\list{\\listlevel\\levelnfc0${words}{\\leveltext\\'02\\'00.;}{\\levelnumbers\\'01;}\\b\\i0}\\listid7}}`).listDefinitions['0']!.levels[0]!;
  expect(level('\\levellegal\\levelnorestart')).toMatchObject({ legal: true, restart: 0, character: { bold: true, italic: false } });
  expect(level('\\levellegal0\\levelnorestart0')).not.toHaveProperty('legal');
  expect(level('\\levellegal0\\levelnorestart0')).not.toHaveProperty('restart');
  expect(level('\\levelold\\levelspace120\\levelindent360')).toMatchObject({ room: { width: 18, distance: 6 } });
  expect(level('\\levelspace120\\levelindent360')).not.toHaveProperty('room');
});

test('a bullet has no number, though its text has a place for one', () => {
  const lists = "{\\*\\listtable{\\list{\\listlevel\\levelnfc23{\\leveltext\\'02\\'00-;}{\\levelnumbers\\'01;}}\\listid7}}{\\*\\listoverridetable{\\listoverride\\listid7\\listoverridecount0\\ls1}}";
  expect(labels(read('\\pard\\ls1 a', lists))).toEqual(['-']);
});

test('what is within itself thousands of times is not followed all the way', () => {
  const deep = (begin: string, end = '}', count = 5000): string => begin.repeat(count) + end.repeat(count);
  for (const body of [deep('{\\*\\moMath{\\mr a}'), deep('{\\*\\moMath{\\md{\\me', '}}}'), deep('{\\shpgrp{\\*\\shpinst', '}}'), `{\\*\\do${deep('\\dpgroup', '\\dpendgroup')}}`, deep('{\\footnote a')]) {
    expect(write(read(`before${body} after`)).length).toBeGreaterThan(0);
  }
});

test('groups that are not known are passed over, if they say so', () => {
  expect(texts(read('a{\\*\\unheardof b{c}}{\\unheardof d}\\unheardof5 e').body)).toEqual(['ade']);
});

test('what is cut off or closed too often is read as far as it goes', () => {
  expect(texts(readFile(bytes('{\\rtf1 a\\par{\\b b')).body)).toEqual(['a', 'b']);
  expect(texts(readFile(bytes('{\\rtf1 a}}}} b')).body)).toEqual(['a']);
  expect(texts(readFile(bytes('{\\rtf1 a\\par}\n\x018$ b{\\b c}')).body)).toEqual(['a']);
  expect(() => readFile(bytes('no rtf'))).toThrow('no Rich Text Format');
});

test('a piece for the clipboard is open if its last paragraph has no end', () => {
  const isOpen = (body: string): (boolean | undefined)[] => paragraphs(readFragment(bytes(`{\\rtf1 ${body}}`)).body).map(({ open }) => open);
  expect(isOpen('a\\par b')).toEqual([undefined, true]);
  expect(isOpen('a\\par b\\par')).toEqual([undefined, undefined]);
  expect(isOpen('\\trowd\\cellx999\\intbl a\\cell\\row\\pard')).toEqual([true]);
});

test('the last paragraph looks as the file says, though nothing ends it', () => {
  expect(first('\\pard\\qc a').props).toEqual({ align: 'center' });
  expect(paragraphs(readFile(bytes('{\\rtf1\\pard\\qc a')).body)[0]!.props).toEqual({ align: 'center' });
});

test('groups in groups without end take no stack and little time', () => {
  const start = process.threadCpuUsage(); // not the time that passes, for others may be at work
  for (const source of ['{'.repeat(300_000), '{\\b '.repeat(100_000), '\\trowd\\cellx9\\intbl a\\cell\\row'.repeat(3000), 'a{\\footnote '.repeat(2000), '{\\field{\\*\\fldinst '.repeat(3000), '{\\shp{\\*\\shpinst{\\shptxt '.repeat(1000), "\\u9999?".repeat(50_000)]) read(`${source}a`);
  expect(process.threadCpuUsage(start).user / 1000).toBeLessThan(10_000);
});

test('what a file does not say that it does as today is done as of old', () => {
  const flags = (header: string): object => read(' a', header).settings.compatibility;
  expect(flags('')).toMatchObject({ doNotUseHTMLParagraphAutoSpacing: true, doNotBreakWrappedTables: true, splitPgBreakAndParaMark: true });
  expect(flags('')).not.toHaveProperty('doNotExpandShiftReturn');
  expect(flags('\\nolead\\noxlattoyen\\htmautsp')).toMatchObject({ noLeading: true, doNotExpandShiftReturn: true, spaceForUL: true });
  expect(Object.keys(flags('\\nolead\\noxlattoyen\\htmautsp'))).not.toContain('doNotUseHTMLParagraphAutoSpacing');
});

test('the text of a button is there where a result would be', () => {
  const texts = (rest: string): unknown[] => paragraphs(read(`{\\field{\\*\\fldinst {GOTOBUTTON Here {\\b click}}}${rest}}\\par`).body)[0]!.content.map(({ text, embed, props }) => (embed ? embed.type : [text, props.bold]));
  for (const rest of ['', '{\\fldrslt}', '{\\fldrslt {\\b click}}']) expect(texts(rest)).toEqual(['fieldStart', ['click', true], 'fieldEnd']);
});

test('the text of a button has a look of its own, or that of the field', () => {
  const start = (code: string): object => paragraphs(read(`{\\field{\\*\\fldinst {${code}}}{\\fldrslt}}\\par`).body)[0]!.content[0]!.embed!;
  expect(start('\\b GOTOBUTTON Here click')).toEqual({ type: 'fieldStart', instruction: 'GOTOBUTTON Here click' });
  expect(start('GOTOBUTTON Here {\\b click}')).toMatchObject({ instruction: 'GOTOBUTTON Here click', code: { blocks: [{ content: [{ text: 'GOTOBUTTON Here ' }, { text: 'click', props: { bold: true } }] }] } });
});

test('where a table begins, with or without a style that says it otherwise', () => {
  const styles = (indent: string): string => `{\\stylesheet{\\s0 Normal;}{\\*\\ts11\\tsrowd\\trpaddl100\\trpaddfl3\\trpaddr100\\trpaddfr3${indent} Normal Table;}}`;
  const indents = (header?: string): unknown[] => ['\\trleft-100', '\\trleft-100\\tblind0\\tblindtype3', '\\trleft0', '\\trleft0\\tblind200\\tblindtype3']
    .map((words) => (read(`\\trowd\\ts11\\trgaph100${words}\\cellx1000\\pard\\intbl a\\cell\\row\\pard b`, header).body.blocks[0] as Table).props.indent);
  expect(indents(styles(''))).toEqual([undefined, undefined, 5, 10]);
  expect(indents(styles('\\tblind200\\tblindtype3'))).toEqual([0, 0, 5, undefined]);
  expect(indents()).toEqual([0, 0, 5, 10]); // tables of a document without any style for them begin a little further in
});

test('the first cell sets the distance from trleft to the text when there is no table indent', () => { // tdf121623.rtf
  const indent = (cell: string, row = '') => {
    const doc = read(`\\trowd\\trleft40\\trpaddfl3\\trpaddl0${row}${cell}\\cellx2198\\pard\\intbl a\\cell\\row\\pard b`);
    return resolveTable(doc, doc.body.blocks[0] as Table).props.indent;
  };
  const pad = '\\clpadft3\\clpadt125', line = '\\clbrdrl\\brdrs\\brdrw40';
  expect(indent(pad)).toBe(8.25);
  expect(indent(pad, '\\tblind10\\tblindtype3')).toBe(0.5);
  expect(indent(line + '\\clpadft3\\clpadt0')).toBe(3);
  expect(indent(line + pad)).toBe(8.25);
});

test('runs of blanks are widened, in files of Word 2002 and later only if their styles begin with a font of East Asia', () => {
  const isWidened = (header: string): boolean => read(' a', header).settings.averageBlanks === true;
  expect(['', '\\nolead', '\\dntblnsbdb', '\\stshfdbch0\\stshfloch0'].map(isWidened)).toEqual([true, true, false, false]);
  const fonts = '{\\fonttbl{\\f0\\froman\\fcharset0 Times New Roman;}{\\f2\\fmodern\\fcharset128 MS Mincho;}}';
  const asked = ['', '\\stshfdbch0', '\\stshfdbch2', '\\stshfdbch2\\dntblnsbdb'].map((words) => read(' a', `${words}${fonts}`)); // of Word 2021
  expect(asked.map(({ settings, defaults }) => [settings.compatibility.balanceSingleByteDoubleByteWidth, settings.averageBlanks, defaults.character.font?.eastAsian]))
    .toEqual([[undefined, true, undefined], [undefined, undefined, undefined], [true, undefined, 'MS Mincho'], [undefined, undefined, 'MS Mincho']]);
  expect(asked.map((document) => readFile(write(document)).settings).map(({ compatibility, averageBlanks }) => [compatibility.balanceSingleByteDoubleByteWidth, averageBlanks]))
    .toEqual([[undefined, true], [undefined, undefined], [true, undefined], [undefined, undefined]]);
});

test('text is compressed unless the file says that it is not, or names another font for East Asian text', () => { // asked of Word 2021
  const spacing = ({ settings: { characterSpacing, compressesAnyFont } }: WordDocument): unknown => [characterSpacing, compressesAnyFont];
  const asked = ['', '\\jcompress', '\\jexpand', '\\stshfdbch0'].map((words) => read(' a', words)), expected = [['punctuation', true], ['punctuation', true], ['none', undefined], ['punctuation', undefined]];
  expect([asked.map(spacing), asked.map((document) => spacing(readFile(write(document))))]).toEqual([expected, expected]);
});

test('the mark of a paragraph that says nothing of itself is not as the style has it', () => {
  const [one, two] = paragraphs(read('\\pard\\plain\\par\\plain\\fs20\\par', '{\\stylesheet{\\s0\\fs20 Normal;}}').body);
  expect([one!.mark, two!.mark]).toEqual([{ size: 12, sizeComplex: 12 }, undefined]);
});

test('an entry of the table of contents over several lines', () => {
  expect(embedIn<Embed & { instruction: string }>('{\\tc {\\v SECTION C\\par\\par BUILDING \\par}}a', 'fieldStart').instruction).toBe('TC "SECTION C BUILDING" \\f C \\l "1"');
});

test('the text of entries is part of the document, unless some of it is hidden', () => { // asked of Word 2021
  const shown = (words: string): string[] => paragraphs(read(`${words}: a`).body).map(({ content }) => content.map(({ text = '' }) => text).join(''));
  expect(['{\\tc {Alpha}\\tcl2}', '{\\tc One\\par Two}', '{\\xe {Zeta}{\\*\\txe See Pi}}', '{\\*\\tc {\\v0 Nu}}'].map(shown)).toEqual([['Alpha: a'], ['One', 'Two: a'], ['Zeta: a'], ['Nu: a']]);
  expect(['{\\tc {\\v Beta}}', '{\\v{\\tc Iota}}', '{\\tc {Kappa {\\v Lambda} Mu}}', '{\\xe\\v Phi}'].map(shown)).toEqual([[': a'], [': a'], [': a'], [': a']]);
  const fields = paragraphs(read('{\\tc {One\\par\\tab Two}\\tcl2}a').body).flatMap(({ content }) => content.flatMap(({ embed }) => (embed?.type === 'fieldStart' ? [embed] : [])));
  expect(fields).toMatchObject([{ instruction: 'TC "One \tTwo" \\f C \\l "2"' }]);
});

test('the place of a frame is the last that is said', () => {
  const x = (words: string): unknown => (paragraphs(read(`\\pard${words}\\absw2000 a\\par`).body)[0]!.props as { readonly frame?: { readonly x?: unknown } }).frame?.x;
  expect(['\\posxl\\posx70\\phmrg', '\\phmrg\\posx70\\posxc', '\\posx70'].map(x)).toEqual([{ relativeTo: 'margin', offset: 3.5 }, { relativeTo: 'margin', align: 'center' }, { relativeTo: 'column', offset: 3.5 }]);
});

test('a frame may overlap unless its control word has a nonzero value', () => {
  const document = read('\\pard\\absw2000\\absnoovrlp1 a\\par\\pard\\absw2000\\absnoovrlp0 b\\par\\pard\\absw2000\\absnoovrlp c\\par');
  expect(paragraphs(document.body).map(({ props }) => props.suppressOverlap)).toEqual([true, false, false]);
});

test('a frame of which all is 0, left and in the line is none', () => {
  const frame = (words: string): unknown => paragraphs(read(`\\pard${words} a\\par`).body)[0]!.props.frame;
  for (const none of ['\\pvmrg\\posxl\\absw0\\absh0\\phcol \\posyil\\dxfrtext0', '\\posxl', '\\wrapdefault', '\\dxfrtext240']) expect(frame(none), none).toBeUndefined();
  for (const some of ['\\phpg\\posxl', '\\posxr', '\\posyt', '\\absw200', '\\posxl\\nowrap', '\\pvpara\\posy0']) expect(frame(some), some).toBeDefined();
});

test('a paragraph that says nothing of a frame has none, though its style does', () => {
  const document = read('{\\stylesheet{\\s1\\pvpg\\phmrg\\posy878 banner;}}\\pard\\s1 a\\par\\pard\\s1\\pvpg\\phmrg\\posy878 b\\par'), [one, two] = document.body.blocks.filter(isParagraph);
  expect([one, two].map((block) => frameOf(resolveParagraph(document, block!.props).props)?.y)).toEqual([undefined, { relativeTo: 'page', offset: 43.9 }]);
});

test('a destination that has no group of its own does not take the rest of the document', () => {
  expect(texts(read('\\pard\\shp a\\par b\\par').body)).toEqual(['a', 'b']);
  expect(texts(read('a\\*\\nobodyknows b\\par c\\par').body)).toEqual(['ab', 'c']);
});

test('Word gives a cell that ends at or before its start 495 twips, then measures the next from there', () => {
  const columns = (row: string): unknown => (read(`${row}\\pard\\intbl 1\\cell 2\\cell\\row\\pard x\\par`).body.blocks[0] as Table).columns;
  expect(columns('\\trowd\\trgaph100\\cellx0\\cellx0')).toEqual([24.75, 24.75]);
  expect(columns('\\trowd\\cellx0\\cellx6480')).toEqual([24.75, 299.25]);
  expect(columns('\\trowd\\cellx500\\cellx500')).toEqual([25, 24.75]);
  expect(columns('\\trowd\\cellx \\cellx ')).toEqual([18, 24.75]);
});

test('an out-of-range cell edge in a damaged row does not squeeze all the other columns away', () => {
  const row = (edge: string) => tableIn('\\trowd\\cellx500' + edge + '\\pard\\intbl a\\cell b\\cell\\row\\pard x');
  expect(row('\\cellx4294967295').columns).toEqual([25, 24.75]);
  expect(row('\\clftsWidth3\\clwWidth1400\\cellx4294967295').rows[0]!.cells[1]!.props.width).toBe(70);
  const damaged = row('\\clftsWidth3\\clwWidth4294967295\\cellx4294967295');
  expect(damaged.columns).toEqual([25, 24.75]);
  expect(damaged.rows[0]!.cells[1]!.props.width).toBe(1);
  expect(row('\\cellx31680').columns).toEqual([25, 1559]);
});

test('the next edge is measured from the repaired one even when the cell asks for another width', () => {
  const row = tableIn('\\trowd\\cellx500\\clftsWidth3\\clwWidth1000\\cellx0\\cellx2000\\pard\\intbl a\\cell b\\cell c\\cell\\row\\pard x');
  expect(row.rows[0]!.cells.map(({ props }) => props.width)).toEqual([25, 50, 50.25]);
});

test('in text of complex scripts, words with an a are about the other scripts', () => {
  const right = { font: { latin: 'Times', other: 'Times', complex: 'David' }, bold: true, italicComplex: true, size: 9, sizeComplex: 30, language: 'de-DE', languageComplex: 'he-IL' };
  const [about, own] = ['\\ab\\af1\\afs18\\alang1031 ', '\\b0\\i\\f4\\fs60\\lang1037 a'];
  expect(props(`\\ltrch\\fcs1 ${about}\\rtlch\\fcs0 ${own}`)).toEqual({ ...right, rtl: true });        // Word 2021 for w:rtl
  expect(props(`\\rtlch\\fcs0 ${about}\\ltrch\\fcs1 ${own}`)).toEqual({ ...right, complex: true });    // for w:cs
  expect(props(`\\ltrch ${about}\\rtlch ${own}`)).toEqual({ ...right, rtl: true });                    // as the specification has it
  // What we wrote until December 2026.
  expect(props('\\ltrch\\fcs0\\b\\fs18\\lang1031\\f1\\rtlch\\fcs1\\af4\\ab0\\ai\\afs60\\alang1037 a')).toEqual({ ...right, rtl: true });
  // Text of Latin letters, and bytes in the character set of the font that shows them.
  expect(props('\\rtlch\\fcs1 \\ab\\af4\\afs60 \\ltrch\\fcs0 \\fs18\\f1 a')).toEqual({ font: { latin: 'Times', other: 'Times', complex: 'David' }, boldComplex: true, size: 9, sizeComplex: 30 });
  expect(texts(read("{\\ltrch\\fcs1 \\af0 \\rtlch\\fcs0 \\f4 \\'f9\\'ec}").body)).toEqual(['של']);
});

test('the numbers of old lists have a room, those of an outline the one that the section says', () => { // asked Word 2021
  const rooms = (rtf: string): unknown => Object.values(read(rtf).listDefinitions).flatMap(({ levels }) => levels.map(({ text, room }) => [text, room]));
  const number = (kind: string): string => `\\pard{\\*\\pn\\${kind}\\pndec\\pnstart1{\\pntxta .}}a\\par`, level = '{\\*\\pnseclvl1\\pndec\\pnindent360\\pnsp100{\\pntxta )}}';
  expect(rooms(number('pnlvlbody\\pnindent720'))).toEqual([['%1.', { width: 36, distance: 0 }]]);
  expect(rooms(number('pnlvlbody'))).toEqual([['%1.', { width: 0, distance: 0 }]]);
  expect(rooms(number('pnlvl1'))).toEqual([['%1.', { width: 36, distance: 0 }]]);
  expect(rooms(`\\sectd${level}${number('pnlvl1\\pnindent1440')}`)).toEqual([['%1)', { width: 18, distance: 5 }]]);
  expect(rooms(`\\sectd${level}a\\sect\\sectd${number('pnlvl1')}`)).toEqual([['%1.', { width: 36, distance: 0 }]]);
});
