// Names that every object of JavaScript has anyway, given to all that can have one, through every format: they are names
// like any others. test/entries.test.ts finds the places in the code that would go wrong.
import { describe, expect, test } from 'vitest';
import type { DocumentProperties } from '../src/core/document/document.ts';
import { entryOf } from '../src/core/entries.ts';
import { paragraph, plainText, run, type Embed, type Inline, type RichText } from '../src/core/text/text.ts';
import * as sheets from '../src/sheets/index.ts';
import * as slides from '../src/slides/index.ts';
import * as word from '../src/word/index.ts';

const NAMES = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];
const each = <T>(make: (name: string, i: number) => T): Record<string, T> => Object.fromEntries(NAMES.map((name, i) => [name, make(name, i)]));
const fontsIn = (text: RichText): (string | undefined)[] => text.blocks.flatMap((block) => ('content' in block ? block.content.flatMap(({ text, props }: Inline) => (text ? [props.font?.latin] : [])) : []));
const properties: DocumentProperties = { title: '__proto__', custom: each((name) => `is ${name}`) };
const customOf = ({ custom }: DocumentProperties): (unknown)[] => NAMES.map((name) => entryOf(custom, name));
const hasLostNothing = (custom: DocumentProperties): void => expect(customOf(custom)).toEqual(NAMES.map((name) => `is ${name}`));

describe('text documents', () => {
  const mark = (type: 'bookmarkStart' | 'bookmarkEnd', id: string, name: string): Embed => ({ type, id, ...(type === 'bookmarkStart' && { name }) }) as Embed;
  const document = word.createDocument(NAMES.map((name, i) => paragraph([
    { embed: mark('bookmarkStart', String(i), name), props: {} }, run(name, { font: { latin: name }, link: { anchor: name } }), { embed: mark('bookmarkEnd', String(i), name), props: {} },
  ], { style: name })), {
    styles: { Normal: { type: 'paragraph', name: 'Normal', default: true }, ...each((name, i): word.Style => ({ type: 'paragraph', name, basedOn: NAMES[i - 1] ?? 'Normal', custom: true, character: { size: 20 + i } })) },
    fonts: each(() => ({ family: 'roman' })), properties,
  });

  test.each(['docx', 'odt', 'fodt', 'rtf', 'doc', 'html', 'md'] as const)('%s', async (format) => {
    const read = await word.read(await word.write(document, format), { name: `x.${format}` }), { body, styles } = read;
    expect(plainText(body).trim().split(/\n+/)).toEqual(format === 'md' ? NAMES.map((name) => expect.stringContaining(name.replaceAll('_', ''))) : NAMES);
    if (format === 'md') return;
    expect(fontsIn(body)).toEqual(NAMES);
    const used = body.blocks.map((block) => ('props' in block ? (block.props as { readonly style?: string }).style : undefined));
    if (format !== 'html') expect(used.map((id) => entryOf(styles, id ?? '')?.name)).toEqual(NAMES);
    if (format !== 'html') expect(used.map((id) => entryOf(styles, id ?? '')?.character?.size)).toEqual([20, 21, 22, 23, 24]);
    if (format !== 'html') hasLostNothing(read.properties);
    const names = body.blocks.flatMap((block) => ('content' in block ? (block.content as Inline[]).flatMap(({ embed }) => (embed?.type === 'bookmarkStart' ? [(embed as word.BookmarkStart).name] : [])) : []));
    expect(names).toEqual(NAMES);
  });
});

describe('workbooks', () => {
  const next = (i: number): string => NAMES[(i + 1) % NAMES.length]!;
  const workbook = sheets.createWorkbook({
    sheets: NAMES.map((name, i) => ({ name, rows: [[{ value: name, format: { style: name, font: { font: { latin: name } } } }, { formula: `${next(i)}!A1&${name}`, value: 'x' }]] })),
    names: Object.fromEntries(NAMES.map((name) => [name, `${name}!$A$1`])),
    styles: { ...sheets.BUILT_IN_STYLES, ...each((name, i): sheets.NamedStyle => ({ custom: true, format: { font: { size: 20 + i } } })) }, properties,
  });

  test.each(['xlsx', 'xlsb', 'xls', 'ods', 'fods', 'xml-excel2003', 'html', 'csv'] as const)('%s', async (format) => {
    const read = await sheets.read(await sheets.write(workbook, format), { name: `x.${format}` });
    const first = read.sheets.map(({ grid }) => grid.cell(0, 0));
    expect(first.map((cell) => cell?.value)).toEqual(format === 'csv' || format === 'html' ? NAMES.slice(0, first.length) : NAMES);
    if (format === 'csv' || format === 'html') return;
    expect(read.sheets.map(({ name }) => name)).toEqual(NAMES);
    expect(read.sheets.map(({ grid }) => grid.cell(0, 1)?.formula)).toEqual(workbook.sheets.map(({ grid }) => grid.cell(0, 1)?.formula));
    expect(first.map((cell) => sheets.resolveFormat(read, cell?.format).font?.font?.latin)).toEqual(NAMES);
    expect(first.map((cell) => cell?.format?.style)).toEqual(NAMES);
    expect(NAMES.map((name) => entryOf(read.styles, name)?.format.font?.size)).toEqual([20, 21, 22, 23, 24]);
    expect((read.names ?? []).map(({ name }) => name)).toEqual(expect.arrayContaining(NAMES));
    if (format !== 'xml-excel2003') hasLostNothing(read.properties);
  });
});

describe('presentations', () => {
  const presentation = slides.createPresentation({ slides: NAMES.map((name) => ({ title: name })), fonts: each(() => ({ family: 'roman' })), properties });
  const named = { ...presentation, slides: presentation.slides.map((slide, i) => ({ ...slide, name: NAMES[i]!, shapes: slide.shapes.map((shape) => ({ ...shape, name: NAMES[i]! })) })) };

  test.each(['pptx', 'odp', 'fodp', 'ppt'] as const)('%s', async (format) => {
    const read = await slides.read(await slides.write(named, format), { name: `x.${format}` });
    expect(read.slides.map(({ shapes }) => shapes.flatMap((shape) => ('text' in shape && shape.text ? [plainText(shape.text)] : []))[0])).toEqual(NAMES);
    if (format !== 'ppt') expect(read.slides.map(({ shapes }) => shapes[0]?.name)).toEqual(NAMES);
    hasLostNothing(read.properties);
  });
});
