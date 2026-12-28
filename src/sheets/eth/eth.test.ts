import { expect, test } from 'vitest';
import { seen } from '../lotus/testing.ts';
import { readEth } from './index.ts';

const file = (...lines: string[]): string => ['socialcalc:version:1.0', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=X', '--X', '', 'version:1.0', 'part:sheet', '--X', '', 'version:1.5', ...lines, '--X--', ''].join('\n');

test('text, numbers, dates, truth values and errors', () => {
  const warnings: string[] = [], book = readEth(new TextEncoder().encode(file('cell:A1:t:Größe\\c 5\\n\\bend', 'cell:B1:v:-1.5:f:1:ntvf:2', 'cell:C1:vtc:nd:45292:1/1/2024', 'cell:D1:vtf:nl:1:A1=A1', 'cell:E1:vtf:e#DIV/0!:0:1/0:e:#DIV/0!',
    'cell:A2:vtf:t:ab\\cc:A1&B1', 'cell:B2:vt:n%:0.25', 'cell:C2:vt:n$:3', 'cell:D2:vt:ndt:45292.5:ntvf:3', 'cell:E2:vtf:e#LOOP!:0:E2', 'cell:F2:v:x', 'cell:G2:new:1:v:5', 'cell:H2:f:1', 'cell:ZZZZ1:v:1', 'sheet:c:7:r:2:tvf:1',
    'valueformat:1:text-wiki', 'valueformat:2:#,##0.00', 'valueformat:3:d/m/yyyy')), { onWarning: ({ message }) => { warnings.push(message); } });
  expect(seen(book)).toEqual({
    A1: 'Größe: 5\n\\end', B1: [-1.5, '#,##0.00'], C1: [45292, 'd-mmm-yyyy'], D1: true, E1: { error: '#DIV/0!' },
    A2: 'ab:c', B2: [0.25, '#,##0.0%'], C2: [3, '$#,##0.00'], D2: [45292.5, 'd/m/yyyy'], E2: { error: '#VALUE!' },
  });
  expect(warnings).toEqual(['Formulas are here with their results only']);
});

test('columns, merged cells, comments and the format of all numbers', () => {
  const [sheet] = readEth(file('cell:A1:t:Title:colspan:2:rowspan:3:comment:see\\nthere', 'cell:B4:v:2', 'col:B:w:140', 'col:C:hide:yes', 'col:D:w:auto', 'sheet:c:2:r:4:w:70:ntvf:1', 'valueformat:1:0.0', 'valueformat:2:hidden')).sheets;
  expect(sheet!.merges).toEqual(['A1:B3']);
  expect(sheet!.comments).toMatchObject([{ cell: 'A1', text: { blocks: [{ content: [{ text: 'see' }] }, { content: [{ text: 'there' }] }] } }]);
  expect(sheet!.defaults).toEqual({ columnWidth: 10 });
  expect([...sheet!.grid.columnInfos]).toEqual([{ at: 1, count: 1, info: { width: 20 } }, { at: 2, count: 1, info: { hidden: true } }]);
  expect([...sheet!.grid.cells()].map(([row, , { format }]) => [row, format?.number])).toEqual([[0, undefined], [3, '0.0']]);
});

test('what is no sheet of SocialCalc', () => {
  expect(() => readEth('cell:A1:t:x')).toThrow(expect.objectContaining({ name: 'DocumentError', reason: 'damaged' }));
});
