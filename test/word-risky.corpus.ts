// Puts what a stranger could think of into a Word document, if `fits` lets it: whole by the model, and likely to go wrong,
// such as steps too small, counts too large, shares of nothing and names that are none. Drawings, their texts and what all
// documents have are from slides-risky.ts, and what only Word has is here. Everything has to be laid out, painted, written,
// read and put right without an error and within some seconds.
// `./dev node test/word-risky.corpus.ts [part of a name] [--formats docx,odt] [--every 19 --from 3] [--last file]`.
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { applyAll } from '../src/core/document/op.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { embedded, isRichText, paragraph, run, type Block, type Embed } from '../src/core/text/text.ts';
import { createPresentation } from '../src/slides/index.ts';
import { fits } from '../src/word/edit/fits.ts';
import { insertField } from '../src/word/edit/fields.ts';
import { insertTable } from '../src/word/edit/tables/insert.ts';
import { select } from '../src/word/edit/index.ts';
import { createDocument, type WordFormat } from '../src/word/index.ts';
import type { Table, WordDocument } from '../src/word/model.ts';
import { misfits } from './misfits.ts';
import { risky } from './slides-risky.ts';
import { troubleWith } from './word-bear.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { formats: { type: 'string', default: 'docx,odt,rtf,doc,html' }, last: { type: 'string' }, every: { type: 'string', default: '1' }, from: { type: 'string', default: '0' } } });
const formats = values.formats.split(',') as WordFormat[], fonts = fixedFonts(), HUGE = 1e10, TINY = 1e-9, NUMBERS = [0, -1, TINY, HUGE, -HUGE, 0.5, 1e4], COUNTS = [0, 0.5, 1e4], WORDS = ['', 'x', '__proto__', 'constructor'];
const LETTERS = 'Some words, and\ta few more of them. '.repeat(8), blank = createDocument();
type Case = readonly [name: string, document: object];

const said = (value: unknown): string => JSON.stringify(value)?.slice(0, 200) ?? 'nothing';
const body = (...blocks: readonly unknown[]): object => ({ body: { blocks: [...blocks, paragraph(LETTERS), paragraph('end')] as Block[] } });
const inline = (embed: object): Block => paragraph([run('before '), embedded(embed as Embed), run(' behind')]);
const sized = (names: string): object[] => names.split(' ').flatMap((name) => NUMBERS.map((value) => ({ [name]: value })));
const of = <T>(all: readonly T[], make: (one: T) => object): object[] => all.map(make);

function* paragraphs(): Generator<Case> {
  const looks = [
    ...sized('indentStart indentEnd indentFirst indentStartChars indentEndChars indentFirstChars spaceBefore spaceAfter defaultTabSize'), { indentStart: 400, indentEnd: 400 },
    ...of(NUMBERS, (lines) => ({ spaceBefore: { lines }, spaceAfter: { lines } })), ...of(['multiple', 'atLeast', 'exactly'].flatMap((kind) => NUMBERS.map((by) => ({ [kind]: by }))), (lineSpacing) => ({ lineSpacing })),
    ...of(NUMBERS, (at) => ({ tabs: [{ at }, { at, align: 'decimal', leader: 'dot' }, { at: 5, align: 'x', leader: 'x' }] })), ...of(NUMBERS, (width) => ({ borderTop: { style: 'double', width, space: width }, borderBar: { style: 'x', width } })),
    ...of(NUMBERS, (width) => ({ frame: { width, height: { points: width, rule: 'exact' }, x: { relativeTo: 'page', offset: width }, y: { relativeTo: 'paragraph', offset: width }, marginX: width, marginY: width, wrap: 'around' } })),
    ...of(COUNTS, (lines) => ({ frame: { dropCap: 'drop', lines } })), ...of(WORDS, (id) => ({ list: { id, level: 100 }, style: id, outlineLevel: 100 })), { align: 'x', verticalAlign: 'x', lineHeight: 'x', shading: { pattern: 'x' } },
  ];
  for (const look of looks) yield [`paragraph ${said(look)}`, body(paragraph(LETTERS, look))];
  const letters = [
    ...sized('size sizeComplex raise baseline spacing scale kerning'), ...of(NUMBERS, (width) => ({ fitText: { width }, border: { style: 'single', width, space: width } })), ...of(['x', 'twoLines'], (combine) => ({ eastAsianLayout: { combine, vertical: true } })),
    { underline: 'x', strike: 'x', caps: 'x', script: 'x', emphasis: 'x', ligatures: 'x', numberForm: 'x', language: 'x', languageEastAsian: '', highlight: { theme: 'x' }, shading: { pattern: 'x' } }, { link: { url: 'http://a b', anchor: '__proto__' } },
    ...of(WORDS, (at) => ({ inserted: { author: at, date: at }, deleted: { id: at }, formatChange: { author: at, before: { size: HUGE } } })), ...of(WORDS, (font) => ({ font: { latin: font, eastAsian: font, looks: { latin: { name: font, panose: font } } }, style: font })),
  ];
  for (const look of letters) yield [`letters ${said(look)}`, body(paragraph([run(LETTERS, look), run('  '), run('世界 עברית', look)]))];
}

function* pages(): Generator<Case> {
  const sections = [
    ...sized('width height marginTop marginBottom marginLeft marginRight headerDistance footerDistance gutter paper'), ...of(NUMBERS, (width) => ({ width, height: width })), ...of(COUNTS, (count) => ({ columns: { count, gap: 5, line: true } })),
    ...of(NUMBERS, (width) => ({ columns: { count: 2, gap: width, widths: [{ width, gap: width }, { width, gap: width }] } })), { columns: { count: 3, gap: 5, widths: [] } }, ...of(COUNTS, (every) => ({ lineNumbers: { every, start: HUGE, distance: -HUGE, restart: 'x' } })),
    ...of([...WORDS, 'upperRoman', 'lowerLetter', 'hebrew1', 'cardinalText', 'chineseCounting', 'thaiLetters'].filter(Boolean).flatMap((format) => [HUGE, -1, 0.5].map((start) => ({ format, start }))), (pageNumbers) => ({ pageNumbers })),
    ...of(NUMBERS, (by) => ({ grid: { type: 'linesAndChars', linePitch: by, characterSpace: by } })), ...of(NUMBERS, (width) => ({ borders: { top: { style: 'double', width, space: width }, left: { style: 'x', width }, offsetFrom: 'x', display: 'x' } })),
    ...of(WORDS, (id) => ({ headers: { default: id, first: id }, footers: { even: id }, titlePage: true })), ...of(['x', 'verticalRightToLeft'], (direction) => ({ direction, verticalAlign: 'x', start: 'x', gutterSide: 'x' })),
    { headers: { default: 'self' } },
  ];
  const field = applyAll(createDocument(), insertField(createDocument(), select(['body'], 0), 'PAGE \\* MERGEFORMAT').ops).body;
  for (const look of sections) {
    const section = { ...blank.section, ...look }, note = inline({ type: 'footnote', content: { blocks: [paragraph('note')] } });
    yield [`section ${said(look)}`, { ...body(paragraph(LETTERS), note, paragraph('', { section }), paragraph('\f'), paragraph(LETTERS)), section, headers: { self: field }, settings: { ...blank.settings, evenAndOddHeaders: true } }];
  }
}

function* tables(): Generator<Case> {
  const start = createDocument(), made = applyAll(start, insertTable(start, select(['body'], 0), 3, 3).ops).body.blocks.find((block): block is Table => block.type === 'table')!, { rows, columns } = made, cell = rows[0]!.cells[0]!;
  const everyCell = (props: object): object => ({ rows: rows.map((row) => ({ ...row, cells: row.cells.map((one) => ({ ...one, props: { ...one.props, ...props } })) })) }), everyRow = (props: object): object => ({ rows: rows.map((row) => ({ ...row, props })) });
  const others = [
    { rows: [] }, { columns: [] }, { rows: [], columns: [] }, { rows: rows.map((row) => ({ ...row, cells: [] })) }, { rows: [{ props: {}, cells: [{ props: {}, content: { blocks: [] } }] }] }, { rows: rows.map((row, i) => (i ? row : { ...row, cells: [cell] })) },
    ...of(NUMBERS, (width) => ({ columns: columns.map(() => width) })), ...of(NUMBERS, (width) => ({ columns: columns.map(() => width), props: { layout: 'fixed', width } })), ...of(NUMBERS, (percent) => ({ props: { width: { percent }, indent: percent, cellSpacing: percent } })),
    ...of(NUMBERS, (width) => everyCell({ width, margins: { start: width, end: width, top: width, bottom: width } })), ...of(COUNTS, (span) => everyCell({ span })), ...of(['continue', 'start', 'x'], (merge) => everyCell({ merge })), ...of(COUNTS, (span) => everyCell({ span, merge: 'continue' })),
    ...of(NUMBERS, (points) => everyRow({ height: { points, rule: 'exact' }, cellSpacing: points })), ...of(COUNTS, (columnsBefore) => everyRow({ columnsBefore, columnsAfter: columnsBefore, widthBefore: 5 })), everyRow({ header: true, cantSplit: true }),
    ...of(NUMBERS, (offset) => ({ props: { floating: { x: { relativeTo: 'page', offset }, y: { relativeTo: 'margin', offset }, margin: { start: offset, top: offset } } } })), ...of(COUNTS, (rowBandSize) => ({ props: { style: 'TableGrid', rowBandSize, columnBandSize: rowBandSize } })),
    ...of(WORDS, (style) => ({ props: { style, align: 'x', layout: 'x' } })), everyCell({ direction: 'x', verticalAlign: 'x' }), everyCell({ direction: 'verticalRightToLeft' }), ...of(NUMBERS, (width) => ({ props: { borders: { top: { style: 'triple', width }, insideVertical: { style: 'x', width } } } })),
    everyCell({ controls: { start: [], end: 1e4 } }),
  ];
  for (const other of others) yield [`table ${said(other)}`, body({ ...made, ...other })];
}

function* embeds(): Generator<Case> {
  const words = { blocks: [{ ...paragraph('base'), open: true }] }, shape = { type: 'shape', id: '1', geometry: { preset: 'rect' }, frame: { x: 0, y: 0, width: 50, height: 50 } }, note = (inside: unknown[]): object => ({ type: 'footnote', content: { blocks: inside } });
  const code = (instruction: string): object => body(paragraph([embedded({ type: 'fieldStart', instruction } as Embed), run('was'), embedded({ type: 'fieldEnd' } as Embed)]));
  const anchors = ['margin', 'page', 'column', 'character', 'paragraph', 'line', 'leftMargin', 'insideMargin', 'topMargin'].flatMap((relativeTo) => [...of([HUGE, -HUGE], (offset) => ({ relativeTo, offset })), { relativeTo, align: 'x' }, { relativeTo, align: 'inside' }, { relativeTo, percent: HUGE }, { relativeTo }]);
  for (const place of anchors) yield [`anchor ${said(place)}`, body(inline({ type: 'drawing', drawing: shape, anchor: { x: place, y: place, wrap: 'square' } }))];
  for (const more of [...of([[], [[0, 0]], [[HUGE, 0], [-HUGE, 5], [0, 0]]], (wrapPolygon) => ({ wrap: 'tight', wrapPolygon })), ...of(NUMBERS, (percent) => ({ width: { relativeTo: 'x', percent }, height: { relativeTo: 'page', percent }, z: percent }))]) {
    yield [`anchor ${said(more)}`, body(inline({ type: 'drawing', drawing: shape, anchor: { x: { relativeTo: 'page' }, y: { relativeTo: 'page' }, wrap: 'square', ...more } }))];
  }
  for (const more of [...of(NUMBERS, (left) => ({ margin: { left, top: left, right: left, bottom: left }, overhang: { left, top: left, right: left, bottom: left } })), ...of(NUMBERS, (percent) => ({ rule: { align: 'x', percent } }))]) yield [`drawing ${said(more)}`, body(inline({ type: 'drawing', drawing: shape, ...more }))];
  for (const by of NUMBERS) yield [`ruby ${by}`, body(inline({ type: 'ruby', base: words, text: words, raise: by, size: by, baseSize: by, align: 'x' }))];
  yield ['empty ruby', body(inline({ type: 'ruby', base: { blocks: [] }, text: { blocks: [] } }))];
  yield ['note in a note', body(inline(note([inline(note([inline(note([]))]))])), inline({ type: 'endnote', content: { blocks: [inline(note([paragraph('x')]))] }, mark: '' }))];
  for (const align of ['left', 'center', 'x']) yield [`positioned tab ${align}`, body(inline({ type: 'positionedTab', align, relativeTo: 'x', leader: '__proto__' }), inline({ type: 'clearingBreak', side: 'x' }))];
  for (const omml of ['<a/>', '<m:oMath/>', '<m:oMath><m:f/><m:rad/><m:nary/><m:m/><m:d/></m:oMath>', '<m:oMath><m:r/><m:sSub><m:e/></m:sSub><m:acc/><m:eqArr/></m:oMath>', '<m:oMathPara/>']) yield [`equation ${omml}`, body(inline({ type: 'math', omml }))];
  for (const xml of ['', ' ', '<a/><b/>', '<w:sdt/>', '<w:p/>', '<w:altChunk r:id="x"/>', '<w:tbl/>']) yield [`raw ${xml}`, body(inline({ type: 'raw', xml }), { type: 'raw', block: true, xml }, paragraph('x', { extra: xml }), paragraph([run('x', { extra: xml })]))];
  for (const instruction of ['', ' ', 'x', 'TOC \\o "1-999999999"', 'TOC \\o "9-1" \\c x', 'TOC \\t "', 'INDEX \\c 99999', 'PAGE \\* x', 'PAGE \\# "', '= 1/0', '= ((((', `= ${'('.repeat(3000)}`, '= SUM(ABOVE)', '= SUM(A1:ZZZZZ99999999)', 'REF __proto__ \\r', 'SEQ x \\r99999999999', 'STYLEREF 1',
    'DATE \\@ "', 'EQ \\f(', 'EQ \\o(\\s\\up 9(a),', 'SYMBOL 99999999', 'IF', 'MERGEFIELD', 'NUMPAGES \\* ROMAN', 'HYPERLINK', 'INCLUDEPICTURE "x"', 'FORMTEXT', '__proto__', 'constructor']) yield [`field ${instruction.slice(0, 50)}`, code(instruction)];
  for (const type of ['fieldStart', 'fieldEnd', 'commentEnd', 'bookmarkEnd', 'moveFromStart', 'moveToEnd', 'permissionStart', 'controlEnd', 'controlStart', 'separator', 'noteMark']) {
    const embed = { type, id: '__proto__', ...(type === 'fieldStart' && { instruction: 'PAGE' }), ...(type === 'controlStart' && { kind: 'x', binding: { path: '///' }, date: { value: 'x', format: 'x', calendar: 'x' }, symbols: { checked: { text: '' }, unchecked: { text: '' } } }) };
    yield [`half ${type}`, body(inline(embed), { ...paragraph([embedded(embed as Embed)]) })];
  }
  for (const form of [{ type: 'x' }, { type: 'dropdown' }, { type: 'dropdown', selected: HUGE, entries: ['a'] }, { type: 'dropdown', selected: -1, entries: [] }, { type: 'checkbox', size: HUGE, default: 'x' }, { type: 'text', maxLength: -1, input: 'x', format: '#' }]) {
    yield [`form ${said(form)}`, body(paragraph([embedded({ type: 'fieldStart', instruction: 'FORMDROPDOWN', form } as Embed), embedded({ type: 'fieldEnd' } as Embed)]))];
  }
}

function* wholes(): Generator<Case> {
  const listed = (level: object, count = 9): object => ({
    ...body(paragraph('a', { list: { id: '1', level: 0 } }), paragraph('b', { list: { id: '1', level: 3 } }), paragraph('c', { list: { id: '1', level: 100 } })), lists: { 1: { definition: 'd', overrides: { 0: { start: HUGE }, x: {} } } },
    listDefinitions: { d: { levels: Array.from({ length: count }, () => ({ format: 'decimal', text: '%1.', ...level })) } },
  });
  for (const format of ['x', 'none', 'bullet', 'upperRoman', 'lowerRoman', 'upperLetter', 'ordinalText', 'cardinalText', 'hebrew1', 'chineseCounting', 'thaiCounting', 'hindiNumbers', 'vietnameseCounting', 'custom'].flatMap((name) => [HUGE, -1, 0.5].map((start) => ({ format: name, start })))) yield [`list ${said(format)}`, listed(format)];
  for (const level of [{ text: '%1%2%3%99%0%' }, { text: '' }, { picture: 'gone', pictureSize: { width: HUGE, height: TINY } }, { restart: HUGE, distance: -HUGE, follow: 'x', align: 'x' }, { customFormat: '\u0000' }, { style: '__proto__', paragraph: { indentStart: HUGE } }, { paragraph: { list: { id: '1', level: 1 } } }]) yield [`list ${said(level)}`, listed(level)];
  yield ['list without levels', listed({}, 0)];
  const style = (more: object): object => ({ type: 'paragraph', name: 'S', ...more }), used = body(paragraph('x', { style: 'S' }), paragraph([run('y', { style: 'S' })]));
  for (const S of [{ basedOn: 'S' }, { basedOn: '__proto__' }, { basedOn: 'T', linked: 'T', next: 'x' }, { type: 'table', conditions: { x: {}, firstRow: { table: { width: { percent: HUGE } } } } }, { type: 'list' }, { name: '' }, { paragraph: { list: { id: '1', level: 100 } } }, { paragraph: { style: 'S' }, character: { style: 'S' } }]) {
    yield [`style ${said(S)}`, { ...used, styles: { ...blank.styles, S: style(S), T: style({ basedOn: 'S', name: 'T' }) } }];
  }
  yield ['no styles', { ...used, styles: {}, defaults: { character: {}, paragraph: {} } }];
  const settings = [
    ...sized('defaultTabSize zoom'), ...of(NUMBERS, (zone) => ({ hyphenation: { auto: true, zone, consecutive: zone } })), ...of(NUMBERS, (start) => ({ footnotes: { start, format: 'upperRoman', position: 'x', restart: 'x' }, endnotes: { start, format: 'x', position: 'x' } })),
    ...of(WORDS, (one) => ({ compatibility: { [`${one}x`]: one, compatibilityMode: one }, decimalSymbol: one, listSeparator: one, variables: { a: one }, themeLanguages: { latin: one, eastAsian: one }, lineBreakRules: { language: one, notAtStart: one } })),
    ...of(['<a/>', '<m:mathPr/>'], (math) => ({ math })), { compatibility: { compatibilityMode: '1e999' } }, { protection: { type: 'x' }, colorMap: { x: 'y' }, characterSpacing: 'x', textRules: 'x' },
  ];
  const noted = body(inline({ type: 'footnote', content: { blocks: [paragraph('note')] } }), inline({ type: 'endnote', content: { blocks: [paragraph('note')] } }));
  for (const one of settings) yield [`settings ${said(one)}`, { ...noted, settings: { ...blank.settings, ...one } }];
  for (const lines of [{}, { first: { blocks: [] } }, { first: { blocks: [inline({ type: 'separator' })] }, continued: { blocks: [] }, notice: { blocks: [paragraph(LETTERS)] } }]) yield [`separators ${said(lines)}`, { ...noted, noteSeparators: { footnote: lines, endnote: lines } }];
  const comment = (more: object): object => ({ author: 'a', content: { blocks: [paragraph('c')] }, ...more });
  for (const at of WORDS) yield [`comment ${at}`, { ...body(paragraph([embedded({ type: 'commentStart', id: 'c' } as Embed), run('x'), embedded({ type: 'commentEnd', id: 'c' } as Embed)])), comments: { c: comment({ date: at, utc: at, parent: 'd', initials: at }), d: comment({ parent: 'c' }), [`${at}e`]: comment({ content: { blocks: [] }, durableId: at }) } }];
  for (const type of ['Book', 'x', 'constructor']) {
    for (const by of ['APA', 'MLA', 'Chicago', 'IEEE', 'x', { name: 'a', file: 'b' }]) yield [`source ${type} ${said(by)}`, { ...body(paragraph([embedded({ type: 'fieldStart', instruction: 'BIBLIOGRAPHY' } as Embed), run('x'), embedded({ type: 'fieldEnd' } as Embed)])), bibliography: { style: by, sources: [{ tag: 'a', type }, { tag: 'a', type, year: 'x', people: { author: [{}], x: 'y', '': [] }, '<': 'x' }] } }];
  }
  for (const background of [{ theme: 'x' }, { rgb: 'x' }]) yield [`background ${said(background)}`, { ...used, background, backgroundFill: { type: 'image', media: 'gone' } }];
  yield ['nothing', { body: { blocks: [] } }];
}

// Shapes, tables and charts of slides stand in the text here, and the words in them once more by themselves.
function* drawings(): Generator<Case> {
  const presentation = createPresentation();
  for (const [name, { shapes = [], timing }, rest] of risky(presentation)) {
    const common = Object.fromEntries(Object.entries(rest ?? {}).filter(([key]) => ['properties', 'media', 'fonts', 'kept'].includes(key)));
    if (rest && Object.keys(common).length) yield [name, { ...body(), ...common }];
    if (rest || timing) continue;
    for (const drawing of shapes as readonly Drawing[]) {
      const text = 'text' in drawing && isRichText(drawing.text) ? drawing.text.blocks : [];
      yield [`drawing ${name}`, body(inline({ type: 'drawing', drawing }), inline({ type: 'drawing', drawing: { ...drawing, id: '3' }, anchor: { x: { relativeTo: 'page', offset: 5 }, y: { relativeTo: 'page', offset: 5 }, wrap: 'tight' } }), ...text)];
    }
  }
}

const counts = { tried: 0, refused: 0, trouble: 0 }, problems = new Map<string, string[]>(), misfit = new Map<string, number>(), PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
let stopped = false, index = 0;
process.on('SIGTERM', () => { stopped = true; });
for (const cases of [paragraphs, pages, tables, embeds, wholes, drawings]) for (const [name, parts] of cases()) {
  if (stopped) break;
  if (!name.includes(wanted) || index++ % Number(values.every) !== Number(values.from)) continue;
  await new Promise(setImmediate);
  const document = { ...blank, media: { 'p.png': { type: 'image/png', data: PNG } }, ...parts } as WordDocument, places = Array.from(misfits(fits, [], document), ([place]) => place);
  counts.tried++;
  if (places.length) {
    counts.refused++;
    for (const place of new Set(places)) misfit.set(place, (misfit.get(place) ?? 0) + 1);
    continue;
  }
  if (values.last) writeFileSync(values.last, name);
  const trouble = await troubleWith(document, fonts, formats);
  if (!trouble) continue;
  counts.trouble++;
  const kind = trouble.replace(/\d{3,}/g, '#');
  problems.set(kind, [...(problems.get(kind) ?? []), name]);
}
console.log(counts);
if (wanted) console.log('refused:', [...misfit].map(([place, count]) => `${place} ${count}`).join(', '));
for (const [problem, names] of [...problems].sort((a, b) => b[1].length - a[1].length)) console.log(`${names.length} × ${problem}\n    ${names.slice(0, 3).join('\n    ')}`);
