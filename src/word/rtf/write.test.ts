import { expect, test } from 'vitest';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { SectionProps, Table, WordDocument } from '../model.ts';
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

test('notes, bookmarks and fields', () => {
  const content = [
    run('a'), of({ type: 'footnote', content: text(paragraph([of({ type: 'noteMark' }), run(' note')])) }), of({ type: 'endnote', mark: '*', content: text(paragraph('end')) }), of({ type: 'bookmarkStart', id: '0', name: 'n' }), run('b'), of({ type: 'bookmarkEnd', id: '0' }),
    of({ type: 'fieldStart', instruction: 'REF n \\h' }), run('c'), of({ type: 'fieldEnd' }),
  ];
  expect(contentAgain(...content)).toEqual(content);
});

test('a form field with all that it says', () => {
  const form = { type: 'text', name: 'T', enabled: true, default: 'x', maxLength: 5, format: 'UPPERCASE', extra: '<w:helpText w:type="text" w:val="h &quot;1&quot;"/><w:statusText w:type="text" w:val="s"/>' }, start = of({ type: 'fieldStart', instruction: 'FORMTEXT', form });
  expect(contentAgain(start, run('x'), of({ type: 'fieldEnd' }))[0]).toEqual(start);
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
  const found = contentAgain(of({ type: 'drawing', drawing, anchor: { x: { relativeTo: 'page', offset: 50 }, y: { relativeTo: 'paragraph', offset: 10 }, wrap: 'square', wrapSide: 'left', z: 3 } }), run('a'))[0]!.embed as unknown as { readonly drawing: object; readonly anchor: object };
  expect(found.drawing).toMatchObject({ type: 'shape', frame: { width: 100, height: 50 }, geometry: { preset: 'roundRect' }, fill: drawing.fill, line: { width: 2 }, text: { blocks: [{ content: [run('in')] }] } });
  expect(found.anchor).toMatchObject({ x: { relativeTo: 'page', offset: 50 }, y: { relativeTo: 'paragraph', offset: 10 }, wrap: 'square', wrapSide: 'left' });
});

test('formulas', () => {
  const omml = '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath>', [found] = contentAgain(of({ type: 'math', omml }));
  expect((found!.embed as unknown as { readonly omml: string }).omml).toMatch(/<m:f>.*<m:num>.*<m:t[^>]*>a<\/m:t>.*<m:den>.*b/s);
});

test('properties and settings', () => {
  const properties = { title: 'T é', author: 'Ann', keywords: 'k', created: '2020-02-03T04:05:00Z', custom: { a: 'text', n: 5, yes: true } } as const, document = createDocument('a'), result = again({ ...document, properties, settings: { ...document.settings, evenAndOddHeaders: true, defaultTabSize: 20 } });
  expect(result.properties).toMatchObject(properties);
  expect(result.settings).toMatchObject({ evenAndOddHeaders: true, defaultTabSize: 20 });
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

test('what is lost is told', () => {
  const messages: string[] = [];
  write(createDocument([paragraph([of({ type: 'controlStart', id: '1' }), run('a'), of({ type: 'controlEnd', id: '1' })])]), { onWarning: ({ message }) => messages.push(message) });
  expect(messages).toEqual(['Content controls cannot be written in this format']);
});

test('flags of compatibility', () => {
  const document = createDocument([]), flags = (compatibility: Record<string, boolean>): object => again({ ...document, settings: { ...document.settings, compatibility } }).settings.compatibility;
  expect(flags({})).toEqual({});
  expect(flags({ noLeading: true, splitPgBreakAndParaMark: true, spaceForUL: true })).toEqual({ noLeading: true, splitPgBreakAndParaMark: true, spaceForUL: true });
});

test('what a style takes back is said, though it is as in a file that says nothing', () => {
  const document = createDocument([paragraph('a', { style: 'One', indentStart: 0 })], {
    styles: { Normal: { type: 'paragraph', name: 'Normal', default: true, character: { size: 11, bold: true }, paragraph: { spaceAfter: 8, indentStart: 20 } }, One: { type: 'paragraph', name: 'One', basedOn: 'Normal', character: { size: 12, bold: false }, paragraph: { spaceAfter: 0 } } },
  }), file = textIn(write(document));
  expect(/\{\\s\d+([^{}]*) One;/.exec(file)?.[1]?.match(/\\(?:li|sa|fs|b)\d+/g)).toEqual(['\\sa0', '\\li400', '\\b0', '\\fs24']);
  expect(/\\pard\\plain ([^{}]*)\{?a/.exec(file)?.[1]).toMatch(/\\li0\b/);
});
