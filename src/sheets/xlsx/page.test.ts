import { expect, test } from 'vitest';
import { parseXml } from '../../core/package/xml.ts';
import { readPage } from './page.ts';

const NAMESPACE = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const read = (content: string) => readPage(parseXml(`<worksheet ${NAMESPACE}>${content}</worksheet>`));

test('a page setup that names no paper is for Letter; without one nothing is said', () => {
  expect(read('<pageSetup orientation="landscape"/>')).toEqual({ paper: 1, landscape: true });
  expect(read('<pageSetup paperSize="9"/>')).toEqual({ paper: 9 });
  expect(read('')).toBeUndefined();
});
