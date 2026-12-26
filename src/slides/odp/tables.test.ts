// The looks of tables: what a cell has from the table's style, and from nowhere.
import { expect, test } from 'vitest';
import type { DrawingTable, DrawingTableStyle } from '../../core/drawing/model.ts';
import { cellLook, cellText } from '../../core/drawing/paint/table.ts';
import { richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation } from '../model.ts';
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
