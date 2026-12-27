// What Word makes of files that are not as they should be. All of this was seen: it is what Word had written after it had
// opened such a file (see test/docx-word.corpus.ts).
import { expect, test } from 'vitest';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, type Paragraph, type RichText } from '../../core/text/text.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { WORD_DEFAULTS } from '../defaults.ts';
import type { Table, WordDocument } from '../model.ts';
import { MAIN } from './parts.ts';
import { documentOf, fileOf, readPackage, written } from './testing.ts';

const p = (content: string, props = ''): string => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${content}</w:p>`;
const r = (text: string, props = ''): string => `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<w:t>${text}</w:t></w:r>`;
const cell = (text: string): string => `<w:tc>${p(r(text))}</w:tc>`;

// 'a|b(c;d)|e' for a paragraph, one with a line break, a table of two cells and another paragraph.
const said = ({ blocks }: RichText): string => blocks.map((block) => (isParagraph(block) ? block.content.map(({ text, embed }) => text ?? `[${embed!.type}]`).join('')
  : block.type === 'table' ? `(${(block as unknown as Table).rows.map(({ cells }) => cells.map(({ content }) => said(content)).join(';')).join('/')})` : `<${block.type}>`)).join('|');
const text = (body: string, parts?: Parameters<typeof documentOf>[1]): string => said(documentOf(body, parts).body);
const block = (document: WordDocument, index = 0): Paragraph => document.body.blocks[index] as Paragraph;
const look = (props: string): CharacterProps => block(documentOf(p(r('x', props)))).content[0]!.props;
const root = (xml: string): WordDocument => {
  const file = fileOf('');
  file.set(MAIN, file.type(MAIN), xml.replace(/^<([\w:]+)/, '<$1 xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"'));
  return readPackage(file);
};

test('elements that nobody knows are passed over, and what is in them is not', () => {
  const unknown = (content: string): string => `<w:madeUp>${content}</w:madeUp>`;
  expect(text(unknown(p(r('a') + unknown(r('b') + unknown(r('c'))))))).toBe('abc');
  expect(text(p(`<w:r>${unknown('<w:t>a</w:t>')}<w:t>b${unknown('c')}d</w:t></w:r>`))).toBe('abd');
  expect(text(`<w:tbl>${unknown(`<w:tr>${unknown(cell('a'))}${cell('b')}</w:tr>`)}<w:tr>${cell('c')}</w:tr></w:tbl>${p('')}`)).toBe('(a;b/c)|');
  expect(text(p('<constructor/><hasOwnProperty/>' + r('a', '<toString/>')))).toMatch(/a$/);
});

test('breaks and text count wherever they stand', () => {
  expect(text(p(`${r('a')}<w:br/>${r('b')}`))).toBe('a\vb');
  expect(text(`${p(r('a'))}<w:br w:type="page"/>${p(r('b'))}`)).toBe('a|\fb');
  expect(text(p('<w:r><w:t>a<w:br/>b<w:tab/>c<w:t>d</w:t></w:t></w:r>'))).toBe('a\vbcd');
  expect(text(p('<w:r><w:instrText>a<w:br/>b</w:instrText></w:r>'))).toBe('a\vb');
  expect(text(p(`${r('a')}${p(r('b'), '<w:jc w:val="center"/>')}${r('c')}`))).toBe('ab|c');
});

test('what is said twice adds up', () => {
  const twice = documentOf(`<w:p><w:pPr><w:ind w:left="200"/><w:jc w:val="right"/></w:pPr><w:pPr><w:ind w:right="400"/><w:jc w:val="center"/></w:pPr>${r('x', '<w:b w:val="0"/><w:sz w:val="20"/><w:rFonts w:ascii="A"/><w:rFonts w:cs="C"/><w:b/>')}</w:p>`);
  expect(block(twice)).toMatchObject({ props: { align: 'center', indentStart: 10, indentEnd: 20 }, content: [{ props: { bold: true, size: 10, font: { latin: 'A', complex: 'C' } } }] });
  expect(block(documentOf(p('', '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="4"/></w:numPr><w:numPr><w:numId w:val="5"/></w:numPr>'))).props.list).toEqual({ id: '5', level: 1 });
  expect(text(`<w:sdt><w:sdtContent>${p(r('a'))}</w:sdtContent><w:sdtContent>${p(r('b'))}</w:sdtContent></w:sdt>`)).toBe('<controlStart>|a|b|<controlEnd>');
});

test('sections that are there twice are one, with the headers of the first', () => {
  const parts = { header: `<w:hdr>${p(r('first'))}</w:hdr>`, header2: `<w:hdr>${p(r('second'))}</w:hdr>` };
  const { section, headers } = documentOf('<w:sectPr><w:headerReference w:type="default" r:id="header"/><w:pgSz w:w="2000" w:h="4000"/></w:sectPr>'
    + '<w:sectPr><w:headerReference w:type="default" r:id="header2"/><w:pgSz w:w="3000" w:h="4000"/><w:vAlign w:val="center"/></w:sectPr>', parts);
  expect(section).toMatchObject({ width: 150, height: 200, verticalAlign: 'center' });
  expect(said(headers[section.headers!.default!]!)).toBe('first');
});

test('choices between rows and between cells', () => {
  const either = (known: string, other: string): string => `<mc:AlternateContent><mc:Choice Requires="w14">${known}</mc:Choice><mc:Fallback>${other}</mc:Fallback></mc:AlternateContent>`;
  expect(text(`<w:tbl>${either(`<w:tr>${cell('a')}</w:tr>`, `<w:tr>${cell('b')}</w:tr>`)}<w:tr>${either(cell('c'), cell('d'))}</w:tr></w:tbl>${p('')}`)).toBe('(a/c)|');
});

test('an oversized row is written in parts inside one content control', () => {
  const cells = Array.from({ length: 64 }, (_, i) => cell(String(i))).join('');
  const table = documentOf(`<w:tbl><w:sdt><w:sdtPr><w:alias w:val="All"/></w:sdtPr><w:sdtContent><w:tr>${cells}</w:tr></w:sdtContent></w:sdt></w:tbl>`);
  const { rows } = readPackage(written(table)).body.blocks[0] as Table;
  expect(rows.map(({ cells }) => cells.length)).toEqual([63, 1]);
  expect(rows.map(({ props }) => props.controls)).toEqual([{ start: [expect.objectContaining({ alias: 'All' })] }, { end: 1 }]);
  expect(said(rows[1]!.cells[0]!.content)).toBe('63');
});

test('a table inside a paragraph takes the preceding runs into its first cell', () => {
  const table = '<w:tbl><w:tr>' + cell('inside') + cell('other') + '</w:tr></w:tbl>';
  const nested = p(r('before') + '<w:r><w:br/></w:r>' + table);
  expect(text('<w:tbl><w:tr><w:tc>' + nested + '</w:tc></w:tr></w:tbl>')).toBe('((before\vinside;other)|)|');
  expect(text(p(r('before') + table) + p(r('after')))).toBe('(beforeinside;other)||after');
  expect(text(p(r('before') + '<w:tbl/>' + r('after')))).toBe('beforeafter');
});

test('a document may begin with anything', () => {
  expect(said(root(p(r('a'))).body)).toBe('a');
  expect(said(root(`<w:document><w:body>${p(r('a'))}</w:body><w:body>${p(r('b'))}</w:body></w:document>`).body)).toBe('a|b');
  expect(said(root(`<mc:AlternateContent><mc:Choice Requires="w14"><w:document><w:body>${p(r('a'))}</w:body></w:document></mc:Choice></mc:AlternateContent>`).body)).toBe('a');
  expect(said(root(`<w:hdr>${p(r('a'))}</w:hdr>`).body)).toBe('');
  expect(() => root('<other/>')).toThrow('no document');
});

test('of a damaged part beside the text, what stands before the damage counts', () => {
  const file = fileOf(p(r('x'), '<w:pStyle w:val="A"/>'), { styles: '<w:styles/>' }), warnings: string[] = [];
  file.set('/word/styles.xml', 'application/xml', '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="A"><w:name w:val="A"/></w:style><w:style w:ty');
  expect(Object.keys(readPackage(file, { onWarning: ({ where }) => warnings.push(where ?? '') }).styles)).toEqual(['A']);
  expect(warnings).toEqual(['/word/styles.xml']);
  file.set(MAIN, file.type(MAIN), '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/><w:p');
  expect(() => readPackage(file)).toThrow('no document');
});

test('without defaults and without a theme there are those of Word', () => {
  const bare = documentOf(p(r('a')));
  expect([bare.defaults, bare.theme]).toEqual([WORD_DEFAULTS, OFFICE_THEME]);
  const defaults = (inside: string) => documentOf('', { styles: `<w:styles><w:docDefaults>${inside}</w:docDefaults></w:styles>` }).defaults, { character, paragraph } = WORD_DEFAULTS;
  expect(defaults('')).toEqual(WORD_DEFAULTS); // each that is left out, as Word 2021 has it
  expect(defaults('<w:rPrDefault/>')).toEqual({ character: {}, paragraph });
  expect(defaults('<w:pPrDefault/>')).toEqual({ character, paragraph: {} });
});

test('colors go by names too, and those that make no sense say nothing, or in shading that there is none', () => {
  expect(['FF0000', '#ff0000', 'Red', 'lightgrey', 'auto', 'Auto', 'F00', 'lightgray', ''].map((color) => look(`<w:color w:val="${color}"/>`).color))
    .toEqual([{ rgb: 'FF0000' }, { rgb: 'FF0000' }, { rgb: 'FF0000' }, { rgb: 'D3D3D3' }, { auto: true }, undefined, undefined, undefined, undefined]);
  expect(look('<w:shd w:val="clear" w:fill="F00"/>').shading).toEqual({ fill: { auto: true } });
});

test('words that Word does not know say nothing', () => {
  expect(['double', 'Single', '', 'true', '0', 'none'].map((line) => look(`<w:u w:val="${line}"/>`).underline)).toEqual(['double', undefined, undefined, 'none', 'none', 'none']);
  expect(look('<w:u w:color="auto"/>')).toEqual({});
  expect(['yellow', 'YELLOW', 'none'].map((color) => look(`<w:highlight w:val="${color}"/>`).highlight)).toEqual([{ rgb: 'FFFF00' }, undefined, { auto: true }]);
  expect([look('<w:em w:val="DOT"/>'), look('<w:vertAlign w:val="Superscript"/>')]).toEqual([{}, {}]);
});

test('a day will do for a date', () => {
  expect(block(documentOf(p(`<w:ins w:author="A" w:date="2024-02-03">${r('x')}</w:ins>`))).content[0]!.props.inserted).toEqual({ author: 'A', date: '2024-02-03T00:00:00Z' });
});

