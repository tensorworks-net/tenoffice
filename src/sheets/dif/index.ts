// DIF, the Data Interchange Format of VisiCalc: values of one table, two lines for each.
import type { Format, ReadOptions } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import { Allowance } from '../../core/limits.ts';
import { decodeFile } from '../../core/package/encoding.ts';
import { joined } from '../../core/text/joined.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import { createWorkbook, sheetName } from '../create.ts';
import { GridBuilder } from '../grid.ts';
import type { Scalar, Workbook } from '../model.ts';

const isBlank = (line: string | undefined): boolean => line === undefined || line.trim() === '';

export function readDif(data: Uint8Array | string, options: ReadOptions = {}): Workbook {
  const lines = (typeof data === 'string' ? data : decodeFile(data).text).split(/\r\n?|\n/), grid = new GridBuilder(new Allowance('cells', options));
  if (lines[0]?.trim().toUpperCase() !== 'TABLE') throw new DocumentError('damaged', 'This is not a DIF file');
  let name = 'Sheet1', at = 0;
  // The head: topics of three lines each, until the one that is called DATA
  for (; at < lines.length; at += 3) {
    const topic = lines[at]!.trim().toUpperCase();
    if (topic === 'TABLE') name = unquoted(lines[at + 2] ?? '') || name;
    if (topic === 'DATA') { at += 3; break; }
  }
  let row = -1, column = 0;
  while (at + 1 < lines.length) {
    const [, type, number = ''] = /^(-?\d+)\s*,\s*(.*)$/.exec(lines[at]!.trim()) ?? [];
    let text = lines[at + 1]!;
    at += 2;
    if (type === undefined) {
      if (isBlank(lines[at - 2])) at--;
      continue;
    }
    if (type === '-1') {
      if (/^\s*EOD/i.test(text)) break;
      row++;
      column = 0;
      continue;
    }
    if (type === '1' && text.startsWith('"')) {
      const start = at - 1;
      at = afterText(lines, start);
      if (at > start + 1) text = lines.slice(start, at).join('\n');
    }
    const value = type === '1' ? unquoted(text) : readNumber(Number(number), text.trim().toUpperCase());
    if (value !== undefined && value !== '' && row >= 0) grid.cell(row, column, { value });
    column++;
  }
  return createWorkbook({ sheets: [{ name: sheetName(name), grid: grid.build() }] });
}

// A line inside quotes may look exactly like a record. Only recover at one if the text has no closing quote.
function afterText(lines: readonly string[], start: number): number {
  let next: number | undefined;
  for (let at = start; at < lines.length; at++) {
    if (at > start && next === undefined && isRecord(lines, at)) next = at;
    const line = lines[at]!;
    for (let quote = line.indexOf('"', at === start ? 1 : 0); quote >= 0; quote = line.indexOf('"', quote + 2)) {
      if (line[quote + 1] !== '"') return line.slice(quote + 1).trim() ? next ?? at + 1 : at + 1;
    }
  }
  return next ?? lines.length;
}

const isRecord = (lines: readonly string[], at: number): boolean =>
  /^\s*(?:-?1\s*,\s*0|0\s*,\s*[-+\d.E]+)\s*$/i.test(lines[at]!) && /^\s*(?:"|(?:V|NA|ERROR|TRUE|FALSE|BOT|EOD)\s*$)/i.test(lines[at + 1] ?? '');
const unquoted = (text: string): string => (/^\s*"[^]*"\s*$/.test(text) ? text.trim().slice(1, -1).replaceAll('""', '"') : text);

function readNumber(value: number, kind: string): Scalar | undefined {
  if (kind === 'NA') return { error: '#N/A' };
  if (kind === 'ERROR') return { error: '#VALUE!' };
  if (kind === 'TRUE' || kind === 'FALSE') return kind === 'TRUE';
  return Number.isFinite(value) ? value : undefined;
}

// The active sheet.
export function writeDif(workbook: Workbook, index = workbook.activeSheet ?? 0): string {
  const sheet = workbook.sheets[index],
    used = sheet?.grid.used,
    quote = (text: string): string => `"${text.replaceAll('"', '""')}"`;
  const width = used ? used.right + 1 : 0, height = used ? used.bottom + 1 : 0;
  const lines = [
    'TABLE', '0,1',
    quote(sheet?.name ?? ''),
    'VECTORS',
    `0,${width}`,
    '""', 'TUPLES',
    `0,${height}`,
    '""', 'DATA', '0,0', '""',
  ];
  // BOT alone advances the row. On large sheets leave off trailing blanks, which can number in the billions.
  const fill = width * height <= 2 ** 20;
  let row = -1, column = 0;
  const blanksTo = (end: number): void => {
    if (column < end) lines.push('1,0\r\n""\r\n'.repeat(end - column - 1) + '1,0\r\n""');
    column = end;
  };
  const rowsTo = (end: number): void => {
    while (row < end) {
      if (fill && row >= 0) blanksTo(width);
      if (++row < height) lines.push('-1,0', 'BOT');
      column = 0;
    }
  };
  for (const [at, across, { value }] of sheet?.grid.cells() ?? []) {
    if (value === undefined) continue;
    rowsTo(at);
    blanksTo(across);
    if (typeof value === 'string' || isRichText(value)) lines.push('1,0', quote(isRichText(value) ? plainText(value) : value));
    else if (typeof value === 'number') lines.push(`0,${value}`, 'V');
    else if (typeof value === 'boolean') lines.push(`0,${value ? 1 : 0}`, value ? 'TRUE' : 'FALSE');
    else lines.push('0,0', value.error === '#N/A' ? 'NA' : 'ERROR');
    column++;
  }
  rowsTo(height);
  lines.push('-1,0', 'EOD', '');
  return joined(lines, '\r\n');
}

export const dif: Format<Workbook> = {
  id: 'dif',
  extensions: ['dif'],
  type: 'application/x-dif',
  read: readDif,
  write: (workbook) => new TextEncoder().encode(writeDif(workbook)),
};
