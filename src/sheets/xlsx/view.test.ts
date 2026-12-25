import { expect, test } from 'vitest';
import { parseXml } from '../../core/package/xml.ts';
import { readDefaults } from './view.ts';

const NAMESPACE = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const read = (content: string) => readDefaults(parseXml(`<worksheet ${NAMESPACE}>${content}</worksheet>`));

test('the height of rows that a file states is kept, even the usual one, for the default font may ask for another', () => {
  expect(read('<sheetFormatPr defaultRowHeight="15"/>')).toEqual({ rowHeight: 15 });
  expect(read('<sheetFormatPr baseColWidth="10" defaultRowHeight="12.75"/>')).toEqual({ baseColumnWidth: 10, rowHeight: 12.75 });
  expect(read('')).toBeUndefined();
});
