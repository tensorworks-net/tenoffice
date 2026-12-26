import { expect, test } from 'vitest';
import { parseXml } from '../../core/package/xml.ts';
import { GridBuilder } from '../grid.ts';
import { readColumns, readDefaults } from './view.ts';

const NAMESPACE = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const read = (content: string) => readDefaults(parseXml(`<worksheet ${NAMESPACE}>${content}</worksheet>`));

test('the height of rows that a file states is kept, even the usual one, for the default font may ask for another', () => {
  expect(read('<sheetFormatPr defaultRowHeight="15"/>')).toEqual({ rowHeight: 15 });
  expect(read('<sheetFormatPr baseColWidth="10" defaultRowHeight="12.75"/>')).toEqual({ baseColumnWidth: 10, rowHeight: 12.75 });
  expect(read('')).toBeUndefined();
});

test('a usual width is kept where nothing else says how wide columns are, for programs differ in that', () => {
  const columnsOf = (content: string) => {
    const grid = new GridBuilder();
    readColumns(parseXml(`<worksheet ${NAMESPACE}>${content}</worksheet>`), grid, []);
    return [...grid.build().columns()];
  };
  const usual = '<cols><col min="2" max="256" width="9.140625"/><col min="257" max="257" width="9.140625" hidden="1"/></cols>';
  expect(columnsOf(usual)).toEqual([[1, 255, { width: 9.140625 }], [256, 1, { hidden: true }]]);
  expect(columnsOf(`<sheetFormatPr defaultColWidth="9.140625" defaultRowHeight="15"/>${usual}`)).toEqual([[256, 1, { hidden: true }]]);
});
