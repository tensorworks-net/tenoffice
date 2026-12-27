// The looks of tables: what a cell has from the table's style, and from nowhere.
import { expect, test } from 'vitest';
import type { DrawingTable, DrawingTableStyle } from '../../core/drawing/model.ts';
import { cellLook, cellText } from '../../core/drawing/paint/table.ts';
import { isParagraph, richText } from '../../core/text/text.ts';
import { cell, table } from '../content.ts';
import { createPresentation } from '../create.ts';
import type { Presentation } from '../model.ts';
import { pptx } from '../pptx/index.ts';
import { fodp, odp } from './index.ts';

const NAMESPACES = ['office', 'style', 'text', 'table', 'draw:drawing', 'svg:svg-compatible', 'fo:xsl-fo-compatible', 'presentation'].map((name) => {
  const [prefix, last = prefix] = name.split(':');
  return `xmlns:${prefix}="urn:oasis:names:tc:opendocument:xmlns:${last}:1.0"`;
}).join(' ');
const cellStyle = (name: string, fill = '', more = ''): string => `<style:style style:name="${name}" style:family="table-cell"><style:graphic-properties ${fill && `draw:fill="solid" draw:fill-color="${fill}"`}/>${more}</style:style>`;
const TEMPLATE = `${cellStyle('b', '#cccccc', '<style:text-properties fo:font-weight="bold"/>')}${cellStyle('o', '#00ffff')}${cellStyle('e')}<table:table-template table:name="T"><table:body table:style-name="b"/><table:even-rows table:style-name="e"/><table:odd-rows table:style-name="o"/></table:table-template>`;
const fileWith = (table: string): Uint8Array => new TextEncoder().encode(`<?xml version="1.0"?><office:document ${NAMESPACES} office:mimetype="application/vnd.oasis.opendocument.presentation" office:version="1.3">
  <office:styles><style:default-style style:family="graphic"><style:graphic-properties draw:fill-color="#ffaa55"/></style:default-style>
    <style:style style:name="standard" style:family="graphic"><style:graphic-properties draw:fill="solid" draw:fill-color="#729fcf" fo:padding-left="1cm"/><style:text-properties fo:font-size="10pt"/></style:style>${TEMPLATE}</office:styles>
  <office:master-styles><style:master-page style:name="Default"/></office:master-styles>
  <office:body><office:presentation><draw:page draw:master-page-name="Default"><draw:frame svg:width="10cm" svg:height="4cm"><table:table ${table}><table:table-column/>${'<table:table-row><table:table-cell><text:p>a</text:p></table:table-cell></table:table-row>'.repeat(3)}</table:table></draw:frame></draw:page></office:presentation></office:body></office:document>`);
const tableIn = ({ slides: [slide] }: Presentation): DrawingTable => {
  const [shape] = slide!.shapes;
  if (shape?.type !== 'table') throw new Error('not a table');
  return shape.table;
};
const looks = (presentation: Presentation): unknown[] => {
  const table = tableIn(presentation), environment = { tableStyle: (id: string): DrawingTableStyle | undefined => presentation.tableStyles[id] } as unknown as Parameters<typeof cellLook>[3];
  return table.rows.map((_, row) => [(cellLook(table, row, 0, environment).fill?.value as { color?: { rgb: string } } | undefined)?.color?.rgb, cellText(table, row, 0, environment).bold ?? false]);
};

test('a table without a style has cells that look like shapes', async () => {
  const [{ cells: [cell] }] = tableIn(await fodp.read!(fileWith(''))).rows as unknown as [{ cells: DrawingTable['rows'][number]['cells'] }];
  expect(cell).toMatchObject({ fill: { type: 'solid', color: { rgb: '729FCF' } }, body: { insetTop: 0 } });
  expect(cell!.body!.insetLeft).toBeCloseTo(28.35, 1);
});

test('a cell has one part of the style of its table, stripes begin with the even one, and all of that comes back', async () => {
  const read = await fodp.read!(fileWith('table:template-name="T" table:use-banding-rows-styles="true"'));
  expect(looks(read)).toEqual([['FFAA55', false], ['00FFFF', false], ['FFAA55', false]]);
  const again = await odp.read!(await odp.write!(read));
  expect(looks(again)).toEqual(looks(read));
  expect(tableIn(again).style).toBe(tableIn(read).style);
  expect(looks(await fodp.read!(fileWith('table:template-name="T"')))).toEqual([['CCCCCC', true], ['CCCCCC', true], ['CCCCCC', true]]);
});

test('cells without a fill still show the table background after converting through ODP', async () => {
  const solid = (rgb: string) => ({ type: 'solid', color: { rgb } } as const), blue = solid('0070C0'), red = solid('FF0000');
  const start = createPresentation(), shape = table([
    [cell('1', { fill: { type: 'none' } }), cell('2', { fill: red }), '3'],
  ], { style: 'No Style, No Grid', fill: blue, frame: { x: 0, y: 0, width: 300, height: 60 } });
  const doc = { ...start, slides: [{ ...start.slides[0]!, shapes: [{ ...shape, id: '2' }] }] };
  const back = await odp.read!(await odp.write!(doc));
  for (const copy of [back, await pptx.read!(await pptx.write!(back))]) {
    expect(tableIn(copy).rows[0]!.cells.map(({ fill }) => fill)).toEqual([blue, red, blue]);
  }
});

test('Impress applies the wider border to each part of a merged edge, including after conversion to PowerPoint', async () => {
  const line = (width: number) => ({ width, fill: { type: 'solid', color: { rgb: 'FF0000' } } } as const);
  const start = createPresentation(), shape = table([
    [cell('', { span: 3, borders: { bottom: line(3) } })],
    ['', '', cell('', { borders: { top: line(5) } })],
  ], { style: 'No Style, No Grid', frame: { x: 0, y: 0, width: 300, height: 120 } });
  const back = await odp.read!(await odp.write!({ ...start, slides: [{ ...start.slides[0]!, shapes: [{ ...shape, id: '2' }] }] }));
  for (const doc of [back, await pptx.read!(await pptx.write!(back))]) {
    const [above, below] = tableIn(doc).rows;
    expect(above!.cells[0]!.borders?.bottom?.width).toBe(3);
    expect(below!.cells.slice(1).map((cell) => cell.borders?.top?.width)).toEqual([3, 5]);
  }
});

test('the style of a table has its name where old files of OpenOffice put it', async () => {
  const file = new TextDecoder().decode(fileWith('table:template-name="T" table:use-banding-rows-styles="true"'));
  const old = file.replace('<table:table-template table:name="T">', '<table:table-template text:style-name="T">').replace(/<(table:(?:body|even-rows|odd-rows)) table:style-name/g, '<$1 text:style-name');
  expect(old).not.toBe(file);
  expect(looks(await fodp.read!(new TextEncoder().encode(old)))).toEqual([['FFAA55', false], ['00FFFF', false], ['FFAA55', false]]);
});

test('the parts of a style that lie on top of each other become whole ones', async () => {
  const start = createPresentation(), solid = (rgb: string) => ({ type: 'solid', color: { rgb } }) as const;
  const table: DrawingTable = { columns: [{ id: 'a', width: 100 }], rows: ['r', 's', 't'].map((id) => ({ id, height: 20, cells: [{ text: richText(id) }] })), style: 'mine', parts: { firstRow: true, bandedRows: true } };
  const style: DrawingTableStyle = { name: 'mine', parts: { whole: { fill: solid('111111'), text: { bold: true } }, band1Horizontal: { fill: solid('222222') }, firstRow: { text: { italic: true } } } };
  const back = await odp.read!(await odp.write!({ ...start, tableStyles: { mine: style }, slides: [{ ...start.slides[0]!, shapes: [{ type: 'table', id: '1', frame: { x: 0, y: 0, width: 100, height: 60 }, table }] }] }));
  expect(looks(back)).toEqual([['111111', true], ['222222', true], ['111111', true]]);
  expect(back.tableStyles['mine']!.parts.firstRow).toMatchObject({ text: { bold: true, italic: true } });
});

test('what is to be seen of a cell is said for PowerPoint too, which knows neither the style of the table nor what goes for shapes', async () => {
  const start = createPresentation(), solid = (rgb: string) => ({ type: 'solid', color: { rgb } }) as const, across = { fill: solid('0000FF'), width: 1 };
  const table: DrawingTable = { columns: [{ id: 'a', width: 100 }], style: 'mine', rows: [{ id: 'r', height: 20, cells: [{ text: richText('r'), borders: { diagonalDown: across } }] }, { id: 's', height: 20, cells: [{ text: richText('s'), fill: { type: 'none' }, body: { anchor: 'center', insetTop: 0 } }] }] };
  const style: DrawingTableStyle = { name: 'mine', parts: { whole: { fill: { type: 'solid', color: { rgb: '000000', changes: [['alpha', 0.4]] } }, borders: { insideHorizontal: { fill: solid('FF0000'), width: 2 } } } } };
  const file = await fodp.write!({ ...start, tableStyles: { mine: style }, slides: [{ ...start.slides[0]!, shapes: [{ type: 'table', id: '1', frame: { x: 0, y: 0, width: 100, height: 40 }, table }] }] }) as Uint8Array, text = new TextDecoder().decode(file);
  const [first, second] = [...text.matchAll(/<style:table-cell-properties ([^>]*)\/>/g)].map(([, found]) => found!);
  for (const said of ['fo:background-color="#999999"', 'fo:border-top="none"', 'fo:border-bottom="2pt solid #FF0000"', 'style:diagonal-tl-br="1pt solid #0000FF"', 'fo:padding-top="3.6pt"']) expect(first).toContain(said);
  for (const said of ['fo:background-color="#FFFFFF"', 'fo:border-top="2pt solid #FF0000"', 'style:vertical-align="middle"', 'fo:padding-top="0pt"']) expect(second).toContain(said);
  const { rows: [{ cells: [cell] }] } = tableIn(await fodp.read!(file)) as unknown as { rows: [{ cells: DrawingTable['rows'][number]['cells'] }] };
  expect([cell!.fill, Object.keys(cell!.borders ?? {})]).toEqual([undefined, ['diagonalDown']]);
});

test('and a file of PowerPoint, which has nothing else, is read by that', async () => {
  const cells = '<style:style style:name="c" style:family="table-cell"><style:table-cell-properties fo:background-color="#ffc000" fo:border-left="2pt solid #ff0000" style:vertical-align="middle" fo:padding-top="0in" fo:padding-bottom="0.05in" fo:padding-left="0.1in" fo:padding-right="0.1in"/></style:style>';
  const file = new TextDecoder().decode(fileWith('table:template-name="T"')).replace('</office:styles>', `${cells}</office:styles>`).replace('<table:table-cell>', '<table:table-cell table:style-name="c">');
  expect(tableIn(await fodp.read!(new TextEncoder().encode(file))).rows[0]!.cells[0]).toMatchObject({ fill: { type: 'solid', color: { rgb: 'FFC000' } }, borders: { left: { width: 2 } }, body: { anchor: 'center', insetTop: 0 } });
});

test('lines in cells are as high as the program that made the table has them, which their style says', async () => {
  const heightIn = (presentation: Presentation): unknown => tableIn(presentation).rows[0]!.cells[0]!.text?.blocks.find(isParagraph)?.props.lineHeight;
  const again = async (presentation: Presentation): Promise<Presentation> => odp.read!(await odp.write!(presentation));
  const table: DrawingTable = { columns: [{ id: 'a', width: 200 }], rows: [{ id: 'r', height: 40, cells: [{ text: richText('A') }] }] }, start = createPresentation();
  const office: Presentation = { ...start, slides: [{ ...start.slides[0]!, shapes: [{ type: 'table', id: '1', frame: { x: 50, y: 50, width: 200, height: 40 }, table }] }] };
  expect(heightIn(await again(office))).toBeUndefined(); // as in PowerPoint, which is what holds if nothing is said
  const other = await fodp.read!(fileWith(''));
  expect(heightIn(await again(other))).toBe(heightIn(other)); // for which that is the other way
});
