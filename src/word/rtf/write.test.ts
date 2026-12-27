import { expect, test } from 'vitest';
import type { Color } from '../../core/color.ts';
import { writeSfnt } from '../../core/fonts/sfnt.ts';
import type { Shape } from '../../core/drawing/model.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { InlineDrawing, SectionProps, Table, WordDocument } from '../model.ts';
import { labelsOf } from '../resolve/index.ts';
import { read, readFragment } from './read.ts';
import { write, writeFragment } from './write.ts';

const run = (text: string, props: CharacterProps = {}): Inline => ({ text, props });
const of = (embed: object, props: CharacterProps = {}): Inline => ({ embed: embed as Embed, props });
const paragraph = (content: string | readonly Inline[], props: ParagraphProps = {}): Paragraph => ({ type: 'paragraph', props, content: typeof content === 'string' ? [run(content)] : content });
const text = (...blocks: Paragraph[]): RichText => ({ blocks });
const textIn = (data: Uint8Array): string => new TextDecoder('latin1').decode(data);
const again = (document: WordDocument): WordDocument => read(write(document));
const bodyAgain = (...blocks: readonly (Paragraph | Table)[]): readonly unknown[] => again(createDocument(blocks as Paragraph[])).body.blocks;
const contentAgain = (...content: Inline[]): readonly Inline[] => (bodyAgain(paragraph(content))[0] as Paragraph).content;

test('letters of all scripts, and signs that mean something', () => {
  const all = 'a\\{}é–“П你😀\u00a0\u00ad\u2011\u200d\tb\vc\fd';
  expect(contentAgain(run(all))).toEqual([run(all)]);
  expect(textIn(write(createDocument('é你')))).toContain("\\u233\\'e9\\u20320?");
});

test('a field that is linked as a whole stands in its link, and one that is linked in part has the link in it', () => {
  const link = { anchor: '_Toc1' }, page = of({ type: 'fieldStart', instruction: 'PAGEREF _Toc1 \\h' }, { link }), end = (props: CharacterProps): Inline => of({ type: 'fieldEnd' }, props);
  const entry = [run('One\t', { link }), page, run('3', { link }), end({ link }), run(' after')];
  expect(contentAgain(...entry)).toEqual(entry);
  expect(textIn(write(createDocument([paragraph(entry)]))).match(/HYPERLINK/g)).toHaveLength(1);
  const part = [run('a', { link }), of({ type: 'fieldStart', instruction: 'QUOTE bc' }), run('b', { link }), run('c'), end({}), run('d', { link })];
  expect(contentAgain(...part)).toEqual(part);
  const crossed = [run('a', { link }), of({ type: 'fieldStart', instruction: 'QUOTE bc' }, { link }), run('b', { link }), run('c'), end({}), run('d')];
  expect(contentAgain(...crossed).map(({ text, embed }) => text ?? embed?.type)).toEqual(['a', 'fieldStart', 'b', 'c', 'fieldEnd', 'd']);
});

test('letters stay letters in a font that the document calls one of symbols by mistake', () => {
  for (const name of ['Times New Roman', 'OpenSymbol']) {
    const font = { latin: name, other: name }, document = { ...createDocument([paragraph([run('abc☎', { font })])]), fonts: { [name]: { charset: '2', family: 'roman' } } } as WordDocument;
    expect((again(document).body.blocks[0] as Paragraph).content).toEqual([run('abc☎', { font })]);
  }
});

test('letters stay letters beside signs of a symbol font', () => {
  // In one that has the name of a symbol font they look like its signs, and come back as these.
  const symbol = { font: { symbol: 'Symbol' } }, named = { font: { latin: 'Symbol', other: 'Symbol', symbol: 'Symbol' } }, content = (props: CharacterProps): readonly Inline[] => contentAgain(run('ab\uf0b7\t\uf061c', props));
  expect(content(symbol)).toEqual([run('ab'), run('\uf0b7', symbol), run('\t'), run('\uf061', symbol), run('c')]);
  expect(content(named).map(({ text }) => text).join('')).toBe('\uf061\uf062\uf0b7\t\uf061\uf063');
});

test('formatting of characters', () => {
  const all: readonly CharacterProps[] = [
    { bold: true, boldComplex: true, italic: true, italicComplex: true }, { size: 15.5, sizeComplex: 15.5 }, { color: { rgb: '123456' }, highlight: { rgb: 'FFFF00' } }, { underline: 'wave', underlineColor: { rgb: 'FF0000' } }, { strike: 'double' }, { caps: 'small' }, { script: 'super' },
    { raise: -3 }, { spacing: 1.5, scale: 1.2, kerning: 8 }, { hidden: true }, { font: { latin: 'Arial', other: 'Arial' } }, { shading: { fill: { rgb: 'EEEEEE' }, color: { rgb: 'FF0000' }, pattern: 'pct20' } }, { emphasis: 'dot' }, { language: 'de-DE' }, { color: { theme: 'accent2', changes: [['themeShade', 191 / 255]] } },
    { link: { url: 'https://a.org/?a=1&b="2"', tooltip: 'tip' } },
  ];
  for (const props of all) expect(contentAgain(run('a', props), run('b')), JSON.stringify(props)).toEqual([run('a', props), run('b')]);
});

test('formatting of paragraphs', () => {
  const line = { style: 'double', width: 1.5, color: { rgb: 'FF0000' }, space: 4 } as const, all: readonly ParagraphProps[] = [
    { align: 'center' }, { align: 'end', rtl: true }, { indentStart: 36, indentFirst: -18, indentEnd: 5 }, { spaceBefore: 6, spaceAfter: 12, lineSpacing: { multiple: 1.5 } }, { lineSpacing: { exactly: 14 } }, { lineSpacing: { atLeast: 14 } }, { spaceBefore: 'auto' },
    { keepLines: true, keepWithNext: true, pageBreakBefore: true, widowControl: false }, { borderTop: line, borderBetween: line, shading: { fill: { rgb: 'EEEEEE' } } }, { tabs: [{ at: 72, align: 'center', leader: 'dot' }, { at: 100, align: 'start' }] }, { outlineLevel: 2 }, { contextualSpacing: true },
    { frame: { width: 100 } as never, frameDirection: 'up' },
    { frame: { width: 100 }, suppressOverlap: true }, { suppressOverlap: false },
    { frame: { width: 100, x: { relativeTo: 'page', offset: 20 }, y: { relativeTo: 'paragraph', offset: 10 }, wrap: 'around', dropCap: 'drop', lines: 3 } as unknown as NonNullable<ParagraphProps['frame' & keyof ParagraphProps]> },
  ] as readonly ParagraphProps[];
  for (const props of all) expect((bodyAgain(paragraph('a', props), paragraph('b'))[0] as Paragraph).props, JSON.stringify(props)).toEqual(props);
});

test('styles, and what a paragraph takes back of them', () => {
  const { styles } = createDocument(''), own = { ...styles, Own: { type: 'paragraph', name: 'Own', basedOn: 'Normal', paragraph: { spaceBefore: 20 }, character: { bold: true, boldComplex: true } }, Red: { type: 'character', name: 'Red', character: { color: { rgb: 'FF0000' } } } } as const;
  const document = { ...createDocument([paragraph([run('a'), run('b', { bold: false, boldComplex: false }), run('c', { style: 'Red' })], { style: 'Own', spaceBefore: 0 })]), styles: own }, result = again(document);
  expect(result.body.blocks[0]).toEqual(document.body.blocks[0]);
  expect(result.styles['Own']).toMatchObject(own.Own);
  expect(result.styles['Red']).toMatchObject(own.Red);
});

test('lists number as they did', () => {
  const level = (format: string, text: string, indent: number) => ({ start: 1, format, text, paragraph: { indentStart: indent, indentFirst: -18 } });
  const document: WordDocument = {
    ...createDocument([paragraph('a', { list: { id: '1', level: 0 } }), paragraph('b', { list: { id: '1', level: 1 } }), paragraph('c', { list: { id: '2', level: 0 } })]),
    listDefinitions: { d: { levels: [level('upperRoman', '%1.', 36), level('lowerLetter', '%1.%2)', 72)] } }, lists: { 1: { definition: 'd' }, 2: { definition: 'd', overrides: { 0: { start: 7 } } } },
  } as unknown as WordDocument;
  const result = again(document), labels = labelsOf(result, result.body).paragraphs;
  expect([0, 1, 2].map((i) => labels.get(i)?.text)).toEqual(['I.', 'I.a)', 'VII.']);
  // For programs that know no lists.
  expect(textIn(write(document))).toMatch(/\\listtext[^}]*I\.\\tab/);
});

const cell = (content: string | RichText, props: object = {}): object => ({ props, content: typeof content === 'string' ? text(paragraph(content)) : content });
const table = (props: object, columns: readonly number[], ...rows: readonly (readonly object[])[]): Table => ({ type: 'table', props, columns, rows: rows.map((cells) => ({ props: {}, cells })) }) as unknown as Table;

test('lists that leave their levels to a list style count on together', () => {
  const level = { start: 1, format: 'decimal', text: '%1)' }, item = (id: string): Paragraph => paragraph('a', { list: { id, level: 0 } }), styles = { Steps: { type: 'list', name: 'Steps', paragraph: { list: { id: '1', level: 0 } } } } as const;
  const document = createDocument([item('2'), item('3'), item('2')], {
    styles, listDefinitions: { 1: { styleLink: 'Steps', levels: [level] }, 2: { numberingStyle: 'Steps', levels: [] }, 3: { numberingStyle: 'Steps', levels: [] } },
    lists: { 1: { definition: '1' }, 2: { definition: '2' }, 3: { definition: '3' } },
  } as unknown as Partial<WordDocument>), found = again(document);
  for (const one of [document, found]) expect([...labelsOf(one, one.body).paragraphs.values()].map(({ text }) => text)).toEqual(['1)', '2)', '3)']);
});

test('a style that is based on nothing names its font, even that of the document', () => {
  const styles = { Normal: { type: 'paragraph', name: 'Normal', default: true, paragraph: {} }, Other: { type: 'paragraph', name: 'Other', basedOn: 'Normal' } };
  const words = textIn(write({ ...createDocument([paragraph('a', { style: 'Other' })]), styles, defaults: { character: { font: { latin: 'Courier New', other: 'Courier New' } }, paragraph: {} } } as unknown as WordDocument));
  expect(['Normal', 'Other'].map((name) => /\\f\d/.test(new RegExp(`\\{\\\\s\\d+[^{}]* ${name};`).exec(words)![0]))).toEqual([true, false]);
});

test('a table in a cell does not say that its width is automatic, or LibreOffice makes it as wide as the cell', () => {
  const inner = table({ width: 'auto' }, [30, 30], [cell('x'), cell('y')]), outer = table({ width: 'auto' }, [200], [{ props: {}, content: text(inner as unknown as Paragraph, paragraph('a')) }]);
  const words = textIn(write(createDocument([outer, paragraph('b')])));
  expect(words.match(/\\trftsWidth\d/g)).toEqual(['\\trftsWidth1']);
  expect(/nesttableprops[^}]*/.exec(words)?.[0]).not.toContain('trftsWidth');
});

test('tables with joined cells, borders and tables in them', () => {
  const line = { style: 'single', width: 0.5, color: { rgb: 'FF0000' } }, inner = table({}, [30, 30], [cell('x'), cell('y')]);
  const made = table({ borders: { top: line, insideVertical: line }, align: 'center' }, [100, 80, 60], [cell('a', { merge: 'start' }), cell('b', { span: 2, shading: { fill: { rgb: 'EEEEEE' } }, verticalAlign: 'center' })], [cell('', { merge: 'continue' }), cell('c', { borders: { bottom: line }, direction: 'down' }), cell({ blocks: [paragraph('in'), inner as unknown as Paragraph, paragraph('')] })]);
  const [found] = bodyAgain(made, paragraph('end')) as [Table];
  expect(found.columns).toEqual([100, 80, 60]);
  expect(found.props).toMatchObject({ align: 'center', borders: { top: line, insideVertical: line } });
  expect(found.rows.map(({ cells }) => cells.map(({ props }) => props))).toMatchObject([[{ merge: 'start' }, { span: 2, shading: { fill: { rgb: 'EEEEEE' } }, verticalAlign: 'center' }], [{ merge: 'continue' }, { borders: { bottom: line }, direction: 'down' }, {}]]);
  expect(found.rows[1]!.cells[2]!.content.blocks.map(({ type }) => type)).toEqual(['paragraph', 'table', 'paragraph']);
});

test('sections, headers and columns', () => {
  const document = createDocument([]), first: SectionProps = { ...document.section, columns: { count: 2, gap: 20, separator: true }, headers: { default: 'h' }, footers: { default: 'f', first: 'g' }, firstPageDiffers: true } as SectionProps;
  const result = again({ ...document, headers: { h: text(paragraph('top')), f: text(paragraph('foot')), g: text(paragraph('first')) }, body: text(paragraph('a', { section: first }), paragraph('b')) }), section = (result.body.blocks[0] as Paragraph).props.section as SectionProps;
  expect(section).toMatchObject({ columns: { count: 2, gap: 20, separator: true } });
  const said = (id: string | undefined): string => (result.headers[id!]!.blocks[0] as Paragraph).content.map(({ text }) => text).join('');
  expect([said(section.headers?.default), said(section.footers?.default), said(section.footers?.first)]).toEqual(['top', 'foot', 'first']);
});

test('numbers of endnotes, which count in letters where the document says nothing', () => {
  const document = createDocument([paragraph([run('a'), of({ type: 'endnote', content: text(paragraph('b')) })])]);
  expect(textIn(write(document))).toContain('\\aftnnrlc');
  for (const endnotes of [undefined, { format: 'decimal' }, { position: 'sectionEnd' }] as const) {
    expect(again({ ...document, settings: { ...document.settings, ...(endnotes && { endnotes }) } }).settings.endnotes).toEqual(endnotes);
  }
});

test('cells that were put in and taken out', () => {
  const change = { author: 'Ann', date: '2020-02-03T10:11:00Z' }, cell = (props: object): object => ({ props: { width: 50, ...props }, content: text(paragraph('a')) });
  const table = { type: 'table', block: true, props: {}, columns: [50, 50], rows: [{ props: {}, cells: [cell({ inserted: change }), cell({ deleted: change })] }] } as unknown as Table;
  expect((bodyAgain(table, paragraph('b'))[0] as Table).rows[0]!.cells.map(({ props: { inserted, deleted } }) => ({ inserted, deleted }))).toEqual([{ inserted: change }, { deleted: change }]);
});

test('a section as it was before a change, and where its footnotes are', () => {
  const section = { width: 600, height: 800, marginTop: 72, marginBottom: 72, marginLeft: 72, marginRight: 72, headerDistance: 30, footerDistance: 30 }, before = { ...section, headerDistance: 35, width: 500 };
  const now = { ...section, footnotes: { position: 'beneathText' }, formatChange: { author: 'Ann', date: '2020-02-03T10:11:00Z', before } } as const;
  expect(again({ ...createDocument('a'), section: now }).section).toEqual(now);
});

test('sections that are not landscape beside one that is', () => {
  const upright = { ...createDocument('a').section }, wide = { ...upright, width: upright.height, height: upright.width, landscape: true };
  const result = again({ ...createDocument([paragraph('a', { section: upright }), paragraph('b')]), section: wide });
  expect([((result.body.blocks[0] as Paragraph).props.section as SectionProps).landscape, result.section.landscape]).toEqual([undefined, true]);
});

test('notes, bookmarks and fields', () => {
  const content = [
    run('a'), of({ type: 'footnote', content: text(paragraph([of({ type: 'noteMark' }), run(' note')])) }), of({ type: 'endnote', mark: '*', content: text(paragraph('end')) }), of({ type: 'bookmarkStart', id: '0', name: 'n' }), run('b'), of({ type: 'bookmarkEnd', id: '0' }),
    of({ type: 'fieldStart', instruction: 'REF n \\h' }), run('c'), of({ type: 'fieldEnd' }),
  ];
  expect(contentAgain(...content)).toEqual(content);
});

test('DEL survives in text and at the start of a footnote (forcepoint76-1.rtf)', () => {
  // Word 2021 keeps the same character whether literal, hex-quoted, or written as \u127?.
  const content = [run('A\x7fB'), of({ type: 'footnote', content: text(paragraph([of({ type: 'noteMark' }), run('\x7f2917')])) })];
  expect(contentAgain(...content)).toEqual(content);
});

test('adjacent custom note marks stay separate from one another and the following text', () => {
  for (const [first, second] of [['*', '†'], ['[1]', '[2]'], ['[††]', '😀2']] as const) {
    const content = [run('before'), of({ type: 'footnote', mark: first, content: text(paragraph('one')) }),
      of({ type: 'endnote', mark: second, content: text(paragraph('two')) }), run('after')];
    expect(contentAgain(...content)).toEqual(content);
  }
});

test('an empty custom note mark leaves the preceding text in the body', () => {
  for (const type of ['footnote', 'endnote']) {
    const note = (mark: string) => of({ type, content: text(paragraph('note')), mark });
    const saved = contentAgain(run('Before;'), note(''), run('after'));
    expect(saved).toEqual([run('Before;'), note('\u2060'), run('after')]);
    expect(contentAgain(...saved)).toEqual(saved);
  }
});

test('a form field with all that it says', () => {
  const form = { type: 'text', name: 'T', enabled: true, default: 'x', maxLength: 5, format: 'UPPERCASE', extra: '<w:helpText w:type="text" w:val="h &quot;1&quot;"/><w:statusText w:type="text" w:val="s"/>' }, start = of({ type: 'fieldStart', instruction: 'FORMTEXT', form });
  expect(contentAgain(start, run('x'), of({ type: 'fieldEnd' }))[0]).toEqual(start);
  const box = of({ type: 'fieldStart', instruction: 'FORMCHECKBOX', form: { type: 'checkbox', enabled: false, checked: true, extra: '<w:calcOnExit/>' } });
  expect(contentAgain(box, of({ type: 'fieldEnd' }))[0]).toMatchObject({ embed: { form: { enabled: false, checked: true, extra: '<w:calcOnExit/>' } } });
});

test('comments, with answers', () => {
  const comment = (author: string, words: string, parent?: string) => ({ author, initials: author[0]!, date: '2020-02-03T10:11:00Z', content: text(paragraph(words)), ...(parent && { parent }) });
  const document = { ...createDocument([paragraph([of({ type: 'commentStart', id: '1' }), run('a'), of({ type: 'commentEnd', id: '1' }), of({ type: 'commentStart', id: '2' }), run('b'), of({ type: 'commentEnd', id: '2' })])]), comments: { 1: comment('Ann', 'why'), 2: comment('Ben', 'so', '1') } } as unknown as WordDocument;
  expect(Object.values(again(document).comments).map(({ author, date, content, parent }) => [author, date, (content.blocks[0] as Paragraph).content.map(({ text }) => text).join(''), parent === undefined])).toEqual([['Ann', '2020-02-03T10:11:00Z', 'why', true], ['Ben', '2020-02-03T10:11:00Z', 'so', false]]);
});

test('tracked changes', () => {
  const change = { author: 'Ann', date: '2020-02-03T10:11:00Z' }, content = [run('a', { inserted: change }), run('b', { deleted: change }), run('c', { bold: true, boldComplex: true, formatChange: { ...change, before: {} } })];
  expect(contentAgain(...content)).toEqual(content);
});

test('shapes with text, where they stand', () => {
  const drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'roundRect', adjust: { adj: 10000 } }, fill: { type: 'solid', color: { rgb: 'FF0000' } }, line: { width: 2, fill: { type: 'solid', color: { rgb: '0000FF' } } }, text: text(paragraph('in')) };
  const found = contentAgain(of({ type: 'drawing', drawing, anchor: { x: { relativeTo: 'page', offset: 50 }, y: { relativeTo: 'paragraph', offset: 10 }, wrap: 'square', wrapSide: 'left', behind: true, z: 3 } }), run('a'))[0]!.embed as unknown as { readonly drawing: object; readonly anchor: object };
  expect(found.drawing).toMatchObject({ type: 'shape', frame: { width: 100, height: 50 }, geometry: { preset: 'roundRect' }, fill: drawing.fill, line: { width: 2 }, text: { blocks: [{ content: [run('in')] }] } });
  expect(found.anchor).toMatchObject({ x: { relativeTo: 'page', offset: 50 }, y: { relativeTo: 'paragraph', offset: 10 }, wrap: 'square', wrapSide: 'left', behind: true });
});

test('a picture in the line that is only a link stays there', () => { // shp-inline-shape-access.docx
  const image = { type: 'image', url: 'file:///truth.png' }, linked = of({ type: 'drawing', drawing: { type: 'picture', id: '1', frame: { x: 0, y: 0, width: 77, height: 110 }, image } });
  expect(contentAgain(linked)).toMatchObject([{ embed: { drawing: { type: 'picture', frame: { width: 77, height: 110 }, image } } }]);
});

test('a picture in the line that lies on its side keeps its sides: there is no anchor for the box it covers', () => { // tdf143475_rotatedWord2007imageInline.docx
  const frame = { x: 0, y: 0, width: 170, height: 57, rotation: 75 }, image = { type: 'image', url: 'file:///truth.png' };
  expect(contentAgain(of({ type: 'drawing', drawing: { type: 'picture', id: '1', frame, image } }))).toMatchObject([{ embed: { drawing: { frame } } }]);
});

test('a line across the column', () => {
  for (const rule of [{ align: 'center' }, { align: 'left', percent: 0.5 }] as const) {
    const drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 0, height: 1.5 }, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'ACA899' } } };
    expect(contentAgain(of({ type: 'drawing', drawing, rule }))[0]!.embed).toMatchObject({ type: 'drawing', rule, drawing: { type: 'shape', frame: { width: 0, height: 1.5 }, fill: drawing.fill } });
  }
});

test('formulas', () => {
  const omml = '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath>', [found] = contentAgain(of({ type: 'math', omml }));
  expect((found!.embed as unknown as { readonly omml: string }).omml).toMatch(/<m:f>.*<m:num>.*<m:t[^>]*>a<\/m:t>.*<m:den>.*b/s);
});

test('where a formula stands, and the color and size of a part of it', () => {
  const omml = '<m:oMath><m:r><m:rPr><m:sty m:val="p"/></m:rPr><w:rPr><w:color w:val="FF0000"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr><m:t>a</m:t></m:r><m:r><m:t>b</m:t></m:r></m:oMath>';
  for (const display of ['left', 'center', 'right', 'centerGroup']) expect(contentAgain(of({ type: 'math', omml, display }))[0]!.embed).toEqual({ type: 'math', omml, display });
  expect(contentAgain(of({ type: 'math', omml }))[0]!.embed).toEqual({ type: 'math', omml });
});

test('a list that a paragraph takes back from its style, with the indent it has instead', () => {
  const level = { start: 1, format: 'decimal', text: '%1.', paragraph: { indentStart: 18, indentFirst: -18 } }, style = { type: 'paragraph', name: 'Numbered', paragraph: { list: { id: '1', level: 0 } } } as const;
  const document = createDocument([paragraph('a', { style: 'Numbered' }), paragraph('b', { style: 'Numbered', list: null, indentStart: 18, indentFirst: -18 }), paragraph('c', { style: 'Numbered', list: null })], {
    styles: { Numbered: style }, listDefinitions: { 1: { levels: [level] } }, lists: { 1: { definition: '1' } },
  } as Partial<WordDocument>);
  const [, second, third] = again(document).body.blocks as readonly Paragraph[];
  expect(second!.props).toEqual({ style: 'Numbered', list: null, indentStart: 18, indentFirst: -18 });
  expect(third!.props).toEqual({ style: 'Numbered', list: null });
});

test('properties and settings', () => {
  const properties = { title: 'T é', author: 'Ann', keywords: 'k', created: '2020-02-03T04:05:00Z', custom: { a: 'text', n: 5, yes: true } } as const, document = createDocument('a'), result = again({ ...document, properties, settings: { ...document.settings, evenAndOddHeaders: true, defaultTabSize: 20 } });
  expect(result.properties).toMatchObject(properties);
  expect(result.settings).toMatchObject({ evenAndOddHeaders: true, defaultTabSize: 20 });
});

test('document variables keep tabs and line endings, including a Windows line ending', () => {
  const document = createDocument('text'), variables = { Lines: 'one\r\ntwo\tthree', Other: 'a\rb\nc\vd' };
  const file = write({ ...document, settings: { ...document.settings, variables } });
  expect(textIn(file)).toContain('{one\\par two\\tab three}');
  expect(read(file).settings.variables).toEqual(variables);
});

test('document variable names and values keep zero-width characters and direction marks', () => {
  const document = createDocument('text'), variables = { 'a\u200bb': 'x\u200cy\u200dz\u200e1\u200f' };
  expect(again({ ...document, settings: { ...document.settings, variables } }).settings.variables).toEqual(variables);
});

test('protection, with what its password is checked by', () => {
  const extra = '<w:documentProtection w:cryptProviderType="rsaAES" w:cryptAlgorithmClass="hash" w:cryptAlgorithmType="typeAny" w:cryptAlgorithmSid="14" w:cryptSpinCount="100000" w:hash="AQIDBA==" w:salt="BQY="/>';
  const document = createDocument('a'), protect = (extra: string): unknown => again({ ...document, settings: { ...document.settings, protection: { type: 'forms', enforced: true, extra } } }).settings.protection;
  expect(protect(extra)).toEqual({ type: 'forms', enforced: true, extra });
  expect(protect('<w:documentProtection w:algorithmName="SHA-512" w:hashValue="AQIDBA==" w:saltValue="BQY=" w:spinCount="100000"/>')).toEqual({ type: 'forms', enforced: true, extra });
  expect(protect('<w:documentProtection w:formatting="1"/>')).toEqual({ type: 'forms', enforced: true });
});

test('a piece for the clipboard has what it needs and no more', () => {
  const document = createDocument([paragraph('a', { style: 'Heading1' }), paragraph([run('b', { color: { rgb: 'FF0000' } })])]);
  const file = textIn(writeFragment(document, { blocks: [{ ...paragraph('b'), open: true } as Paragraph] }));
  expect(file).not.toMatch(/heading|\\info|\\paperw|\\par\b/);
  const result = readFragment(writeFragment(document, { blocks: [paragraph('a', { style: 'Heading1' }), { ...paragraph('b'), open: true } as Paragraph] })).body.blocks as readonly Paragraph[];
  expect(result.map(({ props, open }) => [props.style, open])).toEqual([['Heading1', undefined], [undefined, true]]);
  expect(result.every(isParagraph)).toBe(true);
});

test('the code of a field may have several paragraphs, in a cell too', () => {
  const blocks = [paragraph(' QUOTE "a '), paragraph([run('b', { bold: true }), run('" ')])], start = { type: 'fieldStart', instruction: 'QUOTE "a b"', code: { blocks } };
  const own = paragraph([of(start), run('a'), of({ type: 'fieldEnd' }), run('c')]), row = { props: {}, cells: [{ props: { width: 100 }, content: text(own) }] };
  const document = again(createDocument([own, { type: 'table', props: {}, columns: [100], rows: [row, row] } as unknown as Paragraph, paragraph('d')])), [first, table, ...rest] = document.body.blocks as unknown as [Paragraph, Table, ...Paragraph[]];
  expect(table.rows.map(({ cells }) => cells.length)).toEqual([1, 1]);
  expect(rest.map(({ content }) => content)).toEqual([[run('d')]]);
  for (const { content } of [first, ...table.rows.map(({ cells }) => cells[0]!.content.blocks[0] as Paragraph)]) {
    expect(content.map(({ text, embed }) => text ?? embed!.type)).toEqual(['fieldStart', 'a', 'fieldEnd', 'c']);
    expect((content[0]!.embed as unknown as { readonly code: RichText }).code.blocks.map((block) => (isParagraph(block) ? block.content.map(({ text, props }) => [text, props.bold ?? false]) : block.type))).toEqual([[[' QUOTE "a ', false]], [['b', true], ['" ', false]]]);
  }
});

test('what is lost is told', () => {
  const messages: string[] = [];
  write(createDocument([paragraph([of({ type: 'controlStart', id: '1' }), run('a'), of({ type: 'controlEnd', id: '1' })])]), { onWarning: ({ message }) => messages.push(message) });
  expect(messages).toEqual(['Content controls cannot be written in this format']);
  messages.length = 0;
  const hidden = { type: 'table', props: { title: 'T' }, columns: [100], rows: [{ props: { hidden: true }, cells: [{ props: {}, content: text(paragraph([run('b', { ligatures: 'standard', language: 'en-US', languageEastAsian: 'qaa-Latn' })])) }] }] } as unknown as Table;
  const document = createDocument([hidden as unknown as Paragraph, paragraph('c')]);
  write({ ...document, section: { ...document.section, pageNumbers: { format: 'ordinal' } } }, { onWarning: ({ message }) => messages.push(message.replace(' cannot be written in this format', '')) });
  expect(messages).toEqual(['Ligatures and other choices among the letters of a font', 'Languages without a number', 'Titles and descriptions of tables', 'That rows are hidden', 'Page numbers as words']);
});

test('flags of compatibility', () => {
  const document = createDocument([]), flags = (compatibility: Record<string, boolean>): object => again({ ...document, settings: { ...document.settings, compatibility } }).settings.compatibility;
  const always = { useFELayout: true };    // which only docx has to ask for
  expect(flags({})).toEqual(always);
  expect(flags({ noLeading: true, splitPgBreakAndParaMark: true, spaceForUL: true })).toEqual({ noLeading: true, splitPgBreakAndParaMark: true, spaceForUL: true, ...always });
});

test('what a style takes back is said, though it is as in a file that says nothing', () => {
  const document = createDocument([paragraph('a', { style: 'One', indentStart: 0 })], {
    styles: { Normal: { type: 'paragraph', name: 'Normal', default: true, character: { size: 11, bold: true }, paragraph: { spaceAfter: 8, indentStart: 20 } }, One: { type: 'paragraph', name: 'One', basedOn: 'Normal', character: { size: 12, bold: false }, paragraph: { spaceAfter: 0 } } },
  }), file = textIn(write(document));
  expect(/\{\\s\d+([^{}]*) One;/.exec(file)?.[1]?.match(/\\(?:li|sa|fs|b)\d+/g)).toEqual(['\\sa0', '\\li400', '\\b0', '\\fs24']);
  expect(/\\pard\\plain ([^{}]*)\{?a/.exec(file)?.[1]).toMatch(/\\li0\b/);
});

test('a comment whose last paragraph has nothing but the marks of a place', () => {
  const content = text(paragraph('a'), paragraph([of({ type: 'bookmarkStart', id: '0', name: 'here' }), of({ type: 'bookmarkEnd', id: '0' })]));
  const document = { ...createDocument([paragraph([of({ type: 'commentStart', id: '1' }), run('b'), of({ type: 'commentEnd', id: '1' })])]), comments: { 1: { author: 'Ann', content } } } as unknown as WordDocument;
  expect(Object.values(again(document).comments)[0]!.content.blocks).toHaveLength(2);
});

test('a background of several colors, and the one for those who know only one', () => {
  const [yellow, green, red] = ['FFFF00', '00FF00', 'FF0000'].map((rgb) => ({ rgb })) as [Color, Color, Color], stops = [{ at: 0, color: green }, { at: 1, color: yellow }];
  for (const [background, backgroundFill] of [
    [green, { type: 'gradient', stops, angle: 90, rotateWithShape: true }], [yellow, { type: 'gradient', stops, angle: 90, rotateWithShape: true }],
    [red, { type: 'gradient', stops: [stops[0]!, { at: 0.25, color: red }, stops[1]!], angle: 0, rotateWithShape: true }],
  ] as const) {
    const result = again({ ...createDocument('a'), background, backgroundFill });
    expect([result.background, result.backgroundFill]).toEqual([background, backgroundFill]);
  }
  expect(again({ ...createDocument('a'), background: red })).toMatchObject({ background: red });
});

test('who moved a text is beside its name', () => {
  const revision = { author: 'Ann', date: '2020-02-03T10:11:00Z' }, content = [of({ type: 'moveToStart', id: '0', name: 'move1', revision }), run('a', { movedTo: revision }), of({ type: 'moveToEnd', id: '0' })];
  expect(textIn(write(createDocument([paragraph(content)])))).toMatch(/\{\\\*\\mvtof move1 0100[0-9a-f]{8}\}/);
  expect(contentAgain(...content)).toEqual(content);
});

test('what a table, a row and a cell were like before a change', () => {
  const by = { author: 'Ann', date: '2020-02-03T10:11:00Z' }, made = table({}, [100, 100], [cell('a', { width: 100 }), cell('b', { width: 100 })], [cell('c', { width: 100 }), cell('d', { width: 100 })]), [first, second] = made.rows;
  const changed = (props: object, rows: readonly object[] = made.rows): Table => ({ ...made, props, rows }) as Table, again = (one: Table): Table => bodyAgain(one)[0] as Table;
  const ofTable = again(changed({ align: 'center', formatChange: { ...by, before: { align: 'end' } } }));
  expect(ofTable.props).toMatchObject({ align: 'center', formatChange: { ...by, before: { align: 'end' } } });
  expect([ofTable.rows[0]!.props.formatChange, ofTable.rows[0]!.cells[0]!.props.formatChange]).toEqual([undefined, undefined]);
  const ofRow = again(changed({}, [{ ...first, props: { header: true, formatChange: { ...by, before: {} } } }, second!]));
  expect([ofRow.props.formatChange, ofRow.rows.map(({ props }) => props.formatChange)]).toEqual([undefined, [{ ...by, before: {} }, undefined]]);
  const red = { fill: { rgb: 'FF0000' } }, ofCell = again(changed({}, [first!, { ...second, cells: [{ ...second!.cells[0]!, props: { width: 100, shading: red, formatChange: { ...by, before: { width: 100 } } } }, second!.cells[1]!] }]));
  expect(ofCell.rows.flatMap(({ cells }) => cells.map(({ props }) => props.formatChange?.before.width))).toEqual([undefined, undefined, 100, undefined]);
  expect(ofCell.rows[1]!.cells[0]!.props).toMatchObject({ shading: red, formatChange: { ...by, before: {} } });
});

test('fonts that are in the file', () => {
  const data = writeSfnt(new Map([['OS/2', new Uint8Array(96)], ['head', new Uint8Array(54)], ['name', new Uint8Array(6)]])), media = { a: { type: 'font/ttf', data } };
  const document = { ...createDocument([paragraph([run('a', { font: { latin: 'Own Font' } })])]), media, fonts: { 'Own Font': { family: 'swiss', embedded: { regular: 'a' } } } } as WordDocument, result = again(document);
  const { embedded, ...rest } = result.fonts!['Own Font']!;
  expect([rest, Object.keys(embedded!), result.media[embedded!.regular!]?.data]).toEqual([{ family: 'swiss' }, ['regular'], data]);
  expect(textIn(writeFragment(document, document.body))).not.toContain('fontemb');
});

test('WordArt, such as a watermark, keeps its letters and their looks', () => {
  const property = (name: string, value: string | number): string => `{\\sp{\\sn ${name}}{\\sv ${value}}}`;
  const document = read(new TextEncoder().encode(`{\\rtf1{\\shp{\\*\\shpinst\\shpright2000\\shpbottom400${property('shapeType', 136)}${property('gtextUNICODE', 'Draft')}${property('gtextFont', 'Verdana')}${property('fGtext', 1)}${property('fillColor', 0xc0c0c0)}}}\\par}`));
  for (const each of [document, again(document)]) {
    const { drawing } = each.body.blocks.filter(isParagraph)[0]!.content.find(({ embed }) => embed?.type === 'drawing')!.embed as InlineDrawing;
    const [run] = (drawing as Shape).text!.blocks.filter(isParagraph)[0]!.content;
    expect(run).toMatchObject({ text: 'Draft', props: { font: { latin: 'Verdana' }, color: { rgb: 'C0C0C0' } } });
  }
});

test('letters in the form of a shape keep the line around them', () => {
  const outline = { width: 3, fill: { type: 'solid', color: { rgb: '112233' } } }, letters = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, body: { warp: { preset: 'textPlain' } }, text: { blocks: [paragraph([{ text: 'A', props: { outline } } as Inline])] } };
  const { content } = bodyAgain(paragraph([{ embed: { type: 'drawing', drawing: letters, anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'none' } }, props: {} } as never]))[0] as Paragraph;
  const { text } = (content.find(({ embed }) => embed?.type === 'drawing')!.embed as InlineDrawing).drawing as Shape;
  expect(text!.blocks.filter(isParagraph)[0]!.content[0]).toMatchObject({ text: 'A', props: { outline } });
});

test('a gradient of several colors of the theme has those colors, for in a list they cannot be the theme\'s', () => {
  const stops = [{ at: 0, color: { theme: 'accent1' } }, { at: 0.3, color: { theme: 'accent2' } }, { at: 1, color: { theme: 'accent3' } }], fill = { type: 'gradient', stops, angle: 90 };
  const letters = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, body: { warp: { preset: 'textPlain' } }, text: { blocks: [paragraph([{ text: 'A', props: { fill } } as Inline])] } };
  const document = createDocument([paragraph([{ embed: { type: 'drawing', drawing: letters, anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'none' } }, props: {} } as never])]);
  const { content } = again(document).body.blocks[0] as Paragraph, { text } = (content.find(({ embed }) => embed?.type === 'drawing')!.embed as InlineDrawing).drawing as Shape;
  const read = text!.blocks.filter(isParagraph)[0]!.content[0]!.props.fill as unknown as { stops: typeof stops };
  expect(read.stops.map(({ color }) => color)).toEqual(['accent1', 'accent2', 'accent3'].map((name) => document.theme.colors[name as 'accent1']));
});

// Each of these was asked of Word 2021, which found nothing, or something else, in what was written before.
test('names at the start of a file are written so that Word reads all of their letters', () => {
  const name = 'Zoë 名😀{x}', document = createDocument([paragraph([run('a', { font: { latin: name }, inserted: { author: name } })], { style: 'Own' })]);
  const named: WordDocument = { ...document, styles: { ...document.styles, Own: { type: 'paragraph', name } } }, words = textIn(write(named));
  const written = "Zo\\u235 ? \\u21517 ?\\u-10179 ?\\u-8704 ?\\'7bx\\'7d;";
  expect(words.split(written)).toHaveLength(4);            // the font, the style and the author
  const found = read(write(named)), [{ content: [{ props }] }] = found.body.blocks as unknown as [{ content: [Inline] }];
  expect([props.font?.latin, props.inserted?.author, Object.values(found.styles).some((style) => style.name === name)]).toEqual([name, name, true]);
});

test('a line break that goes on below what floats is a line break with a word before it', () => {
  const content = [run('a'), of({ type: 'clearingBreak', side: 'all' }), run('b\vc')];
  expect(contentAgain(...content)).toEqual(content);
  expect(textIn(write(createDocument([paragraph(content)])))).toContain('\\lbr3\\line }');
});

test('the bottom of the page has two words, and the kind of paper is said of each section', () => {
  const document = createDocument('a'), section: SectionProps = { ...document.section, verticalAlign: 'bottom', paper: 9 }, data = write({ ...document, section });
  expect(textIn(data)).toMatch(/\\sectd[^{}]*\\psz9[^{}]*\\vertalb\\vertal/);
  expect(read(data).section).toMatchObject({ verticalAlign: 'bottom', paper: 9 });
});

test('paragraphs in a table say which parts of its style they are in', () => {
  const cell = (words: string) => ({ props: {}, content: text(paragraph(words)) }), row = (...words: string[]) => ({ props: {}, cells: words.map(cell) });
  const table = { type: 'table', props: { style: 'Own' }, columns: [50, 50], rows: [row('a', 'b'), row('c', 'd')] } as unknown as Table, document = createDocument([table, paragraph('after')] as Paragraph[]);
  const words = textIn(write({ ...document, styles: { ...document.styles, Own: { type: 'table', name: 'Own', conditions: { firstRow: { character: { bold: true } }, firstColumn: { character: { italic: true } } } } } }));
  const of = (letter: string): string => new RegExp(`\\\\intbl((?:\\\\tsc[a-z]+)*\\\\yts)[^{}]*\\{${letter}\\}`).exec(words)?.[1] ?? '';
  expect(['a', 'b', 'c', 'd'].map(of)).toEqual(['\\tscfirstcol\\tscfirstrow\\yts', '\\tscfirstrow\\yts', '\\tscfirstcol\\yts', '\\yts']);
  expect(words).toMatch(/\\pard\\plain (?!.*\\yts)[^{}]*\{after\}/);
});

test('an answer to a comment says how many comments before it that one is', () => {
  const document = createDocument([paragraph(['1', '2', '3'].flatMap((id) => [of({ type: 'commentStart', id }), of({ type: 'commentEnd', id })]))]), comment = (parent?: string) => ({ author: 'A', content: text(paragraph('x')), ...(parent && { parent }) });
  expect(textIn(write({ ...document, comments: { 1: comment(), 2: comment(), 3: comment('1') } }))).toContain('{\\*\\atnparent -2}');
});

test('text of complex scripts has what is about it last and without an a, or Word takes it for bold and in small capitals', () => {
  const look: CharacterProps = { font: { latin: 'Georgia', other: 'Georgia', complex: 'David' }, bold: true, size: 9, sizeComplex: 30 };
  const wordsOf = (props: CharacterProps): string | undefined => /\{([^{}]*) x\}/.exec(textIn(write(createDocument([paragraph([run('x', props)])]))))?.[1]?.replace(/f\d+(?!\d)/g, (word) => word.replace(/\d+/, '#'));
  expect(wordsOf({ ...look, rtl: true })).toBe('\\ltrch\\fcs1\\ab\\afs18\\af#\\rtlch\\fcs0\\f#\\fs60');
  expect(wordsOf({ ...look, complex: true })).toBe('\\rtlch\\fcs0\\ab\\afs18\\af#\\ltrch\\fcs1\\f#\\fs60');
  for (const mark of [{ rtl: true }, { complex: true }, {}]) {
    const all: CharacterProps = { ...look, ...mark, italicComplex: true, language: 'de-DE', languageComplex: 'he-IL', underline: 'single', caps: 'small', color: { rgb: 'FF0000' } };
    expect(contentAgain(run('x', all))[0]!.props).toEqual(all);
  }
});

test('a comment that is in the text twice is written once', () => {
  const marked = (said: string): Paragraph => paragraph([of({ type: 'commentStart', id: 'c' }), run(said), of({ type: 'commentEnd', id: 'c' })]);
  const written = textIn(write({ ...createDocument([marked('a'), marked('b')]), comments: { c: { author: 'A', content: text(paragraph('said')) } } }));
  expect(['atrfstart', 'atrfend', 'annotation'].map((word) => written.split(`\\${word}`).length - 1)).toEqual([1, 1, 1]);
});
