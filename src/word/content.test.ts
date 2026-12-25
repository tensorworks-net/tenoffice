import { expect, test } from 'vitest';
import { encodePng } from '../core/image/png.ts';
import { isParagraph, plainText, type Paragraph } from '../core/text/text.ts';
import { A4, createDocument, LETTER, wordStyles } from './create.ts';
import {
  bookmark, bullets, caption, cell, contents, control, field, footnote, heading, link, mergeField, numbers, paragraph, picture, pictureSize, row, run, section, table,
} from './content.ts';
import { updateFields } from './fields/index.ts';
import { sectionOf, type ControlStart, type FieldStart, type Table, type WordDocument } from './model.ts';
import { resolveParagraph } from './resolve/index.ts';
import { validate } from './edit/check.ts';

const only = ({ body }: WordDocument, index = 0): Paragraph => body.blocks[index] as Paragraph;

test('strings are paragraphs, and lines within a paragraph breaks', () => {
  const { body } = createDocument(['a\nb', paragraph('c\nd'), paragraph(['e', run(['f', run('g', { bold: false })], { bold: true })])]);
  expect(body.blocks.map((block) => isParagraph(block) && block.content.map(({ text }) => text))).toEqual([['a'], ['b'], ['c\vd'], ['e', 'f', 'g']]);
  expect(only({ body } as WordDocument, 3).content.map(({ props }) => props.bold)).toEqual([undefined, true, false]);
});

test('every text ends with a paragraph', () => {
  const document = createDocument(table([['a', table([['b']])]]));
  expect(isParagraph(document.body.blocks.at(-1))).toBe(true);
  expect((document.body.blocks[0] as Table).rows[0]!.cells[1]!.content.blocks).toHaveLength(2);
  expect(validate(document)).toEqual([]);
});

test('styles and lists that are named are there, with those they need', () => {
  const { styles, lists, listDefinitions } = createDocument([heading(2, 'A'), ...bullets(['b']), ...numbers(['c']), ...numbers(['d']), paragraph(link('e', '#x')), paragraph(['f', footnote('g')])]);
  expect(Object.keys(styles)).toEqual(expect.arrayContaining(['Heading2', 'Heading2Char', 'ListParagraph', 'Hyperlink', 'FootnoteText', 'FootnoteTextChar', 'FootnoteReference']));
  expect([Object.keys(lists).length, Object.keys(listDefinitions).length]).toEqual([3, 3]); // each list of numbers is one of its own
});

test('styles can be changed and added', () => {
  const styles = wordStyles({ Normal: { character: { size: 10 } }, Heading1: { character: { bold: true } }, Total: { paragraph: { align: 'end' } } });
  expect([styles['Normal']!.character!.size, styles['Heading1Char']!.character!.bold, styles['Total']!.basedOn]).toEqual([10, true, 'Normal']);
  expect(styles['Heading1']!.paragraph).toEqual(wordStyles({})['Heading1']!.paragraph);
  expect(resolveParagraph(createDocument('', { styles }), { style: 'Total' }).props.align).toBe('end');
});

test('headers and footers are on all pages, whatever sections there are', () => {
  const document = createDocument([...section('a', { ...LETTER, columns: { count: 2, gap: 20 } }), 'b'], { header: 'H', footer: paragraph(field('PAGE', '1')), section: A4 });
  expect(sectionOf(only(document).props)).toMatchObject({ headers: { default: 'headers' }, footers: { default: 'footers' }, columns: { count: 2 } });
  expect(document.section).toEqual(A4);
  expect(createDocument('x', { header: 'H' }).section.headers).toEqual({ default: 'headers' });
});

test('what the language of a document entails', () => {
  const { defaults, settings } = createDocument('x', { language: 'de-DE', settings: { evenAndOddHeaders: true } });
  expect([defaults.character.language, settings.decimalSymbol, settings.listSeparator, settings.evenAndOddHeaders]).toEqual(['de-DE', ',', ';', true]);
  expect(settings.defaultTabSize).toBe(createDocument().settings.defaultTabSize);
});

test('tables', () => {
  const { columns, props, rows } = table([['a', 'b'], row([cell('c', { span: 2, fill: { fill: { rgb: 'FF0000' } } } as never)], { height: 20 } as never)], { columns: [100, { width: 50, align: 'end' }], headerRows: 1, style: 'PlainTable1' });
  expect([columns, props.style, props.look!.firstRow]).toEqual([[100, 50], 'PlainTable1', true]);
  expect(rows.map(({ props }) => props)).toEqual([{ header: true }, { height: 20 }]);
  expect(rows.map(({ cells }) => cells.map(({ props: { width } }) => width))).toEqual([[100, 50], [150]]);
  expect(rows[0]!.cells.map(({ content }) => (content.blocks[0] as Paragraph).props.align)).toEqual([undefined, 'end']);
  expect(table([['a', 'b', 'c', 'd']]).rows[0]!.cells[0]!.props.width).toEqual({ percent: 0.25 });
});

test('pictures keep their proportions', () => {
  const media = { type: 'image/png', data: encodePng({ width: 20, height: 10, data: new Uint8Array(800) }) };
  const { width, height } = pictureSize(media);
  expect(width / height).toBe(2);
  expect([pictureSize(media, { width: 50 }), pictureSize(media, { width: 50, height: 10 })]).toEqual([{ width: 50, height: 25 }, { width: 20, height: 10 }]);
  expect(() => pictureSize({ type: 'image/png', data: new Uint8Array(3) })).toThrow(RangeError);
  expect(picture('a.png', { width: 50, height: 25, description: 'D' }).embed).toMatchObject({ type: 'drawing', drawing: { type: 'picture', description: 'D', frame: { width: 50, height: 25 }, image: { media: 'a.png' } } });
});

test('captions are counted, and referred to', () => {
  const document = createDocument([caption('Figure', 'One', 'one'), caption('Figure', 'Two', 'two'), paragraph(['See ', field('REF two', 'it')])]);
  expect(plainText(updateFields(document).document.body)).toBe('Figure 1: One\nFigure 2: Two\nSee Figure 2');
});

test('contents without pages: the headings, which Word is still to complete', () => {
  const once = updateFields(createDocument([...contents(), heading(1, 'A'), heading(2, 'B')])).document;
  expect(plainText(once.body)).toBe('Contents\nA\nB\n\nA\nB');
  expect(JSON.stringify(once.body)).toContain('"dirty":true');
  // What somebody has made with pages is not taken away.
  const made = createDocument([paragraph(field('TOC \\o "1-3"', 'A 7')), heading(1, 'A'), heading(1, 'B')]);
  expect(plainText(updateFields(made).document.body)).toBe('A 7\nA\nB');
});

test('controls', () => {
  const [start, text, end] = control('text', { tag: 'name' });
  expect([start!.embed, text, end!.embed]).toEqual([{ type: 'controlStart', kind: 'text', placeholder: true, tag: 'name' }, { text: 'Click or tap here to enter text.', props: { style: 'PlaceholderText' } }, { type: 'controlEnd' }]);
  expect(control('checkbox', { checked: true })[1]!.text).toBe('\u2612');
  expect((control('dropdown', { items: [{ text: 'a', value: '1' }] }, 'a')[0]!.embed as ControlStart).placeholder).toBeUndefined();
});

test('codes of fields', () => {
  const code = (inlines: readonly { readonly embed?: unknown }[]): string => (inlines[0]!.embed as FieldStart).instruction;
  expect([code(mergeField('Name')), code(mergeField('First Name', { format: '#,##0.00', before: '"' })), code(mergeField('Day', { format: 'd MMMM' }))])
    .toEqual(['MERGEFIELD Name', 'MERGEFIELD "First Name" \\# "#,##0.00" \\b "\\""', 'MERGEFIELD Day \\@ "d MMMM"']);
  expect(bookmark('b', 'x').map(({ embed, text }) => embed?.type ?? text)).toEqual(['bookmarkStart', 'x', 'bookmarkEnd']);
});
