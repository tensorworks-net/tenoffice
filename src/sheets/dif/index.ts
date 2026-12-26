// DIF, the Data Interchange Format of VisiCalc: values of one table, two lines for each.
import type { Format } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import { decodeFile } from '../../core/package/encoding.ts';
import { joined } from '../../core/text/joined.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import { createWorkbook, sheetName } from '../create.ts';
import { GridBuilder } from '../grid.ts';
import type { Scalar, Workbook } from '../model.ts';

const isBlank = (line: string | undefined): boolean => line === undefined || line.trim() === '';

export function readDif(data: Uint8Array | string): Workbook {
  const lines = (typeof data === 'string' ? data : decodeFile(data).text).split(/\r\n?|\n/), grid = new GridBuilder();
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
    const text = [lines[at + 1]!];
    at += 2;
    if (type === undefined) {
      if (isBlank(lines[at - 2])) at--;
      continue;
    }
    if (type === '-1') {
      if (/^\s*EOD/i.test(text[0]!)) break;
      row++;
      column = 0;
      continue;
    }
    if (type === '1' && text[0]![0] === '"') {
      // Until the quotes are closed there are more lines of it, unless the next record begins
      let quotes = quotesIn(text[0]!);
      while ((quotes % 2 || !text.at(-1)!.trimEnd().endsWith('"')) && at < lines.length && !isRecord(lines, at)) {
        quotes += quotesIn(lines[at]!);
        text.push(lines[at++]!);
      }
    }
    const value = type === '1' ? unquoted(text.join('\n')) : readNumber(Number(number), text[0]!.trim().toUpperCase());
    if (value !== undefined && value !== '' && row >= 0) grid.cell(row, column, { value });
    column++;
  }
  return createWorkbook({ sheets: [{ name: sheetName(name), grid: grid.build() }] });
}

const quotesIn = (text: string): number => text.split('"').length - 1;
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
  for (let row = 0; row < height; row++) {
    lines.push('-1,0', 'BOT');
    for (let column = 0; column < width; column++) {
      const value = sheet!.grid.cell(row, column)?.value;
      if (value === undefined || typeof value === 'string' || isRichText(value))
        lines.push('1,0', quote(value === undefined ? '' : isRichText(value) ? plainText(value) : value));
      else if (typeof value === 'number') lines.push(`0,${value}`, 'V');
      else if (typeof value === 'boolean') lines.push(`0,${value ? 1 : 0}`, value ? 'TRUE' : 'FALSE');
      else lines.push('0,0', value.error === '#N/A' ? 'NA' : 'ERROR');
    }
  }
  return joined([...lines, '-1,0', 'EOD', ''], '\r\n');
}

export const dif: Format<Workbook> = {
  id: 'dif',
  extensions: ['dif'],
  type: 'application/x-dif',
  read: (data) => readDif(data),
  write: (workbook) => new TextEncoder().encode(writeDif(workbook)),
};
