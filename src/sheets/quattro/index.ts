// Spreadsheets of Quattro Pro, of all its versions: .wq1 and .wq2 of DOS, .wb1, .wb2 and .wb3 of Windows, and .qpw since. They are
// read and not written. Of formulas there are the results; colors, borders and charts are left out.
import type { Format } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import { isCfb, readCfb, readStream } from '../../core/package/cfb.ts';
import type { OldReadOptions } from '../lotus/book.ts';
import type { Workbook } from '../model.ts';
import { readDos, WITH_SHEETS } from './dos.ts';
import { readQpw } from './qpw.ts';
import { readWindows } from './windows.ts';

const DOS: ReadonlySet<number> = new Set([0x5120, WITH_SHEETS]), WINDOWS: ReadonlySet<number> = new Set([0x1001, 0x1002, 0x1006, 0x1007]);
const STREAMS = ['NativeContent_MAIN', 'PerfectOffice_MAIN'];

export function readQuattro(data: Uint8Array, options: OldReadOptions = {}): Workbook {
  const content = isCfb(data) ? streamOf(data) : data, [first, second, length] = content, version = (content[4] ?? 0) | ((content[5] ?? 0) << 8);
  if (first === 1 && second === 0 && String.fromCharCode(...content.subarray(4, 7)) === 'QPW') return readQpw(content, options);
  if (first === 0 && second === 0 && length === 2) {
    if (DOS.has(version)) return readDos(content, version, options);
    if (WINDOWS.has(version)) return readWindows(content, options);
  }
  throw new DocumentError('damaged', 'This is not a spreadsheet of Quattro Pro');
}

function streamOf(data: Uint8Array): Uint8Array {
  const root = readCfb(data);
  for (const name of STREAMS) {
    const stream = readStream(root, name);
    if (stream) return stream;
  }
  return new Uint8Array();
}

export const quattro: Format<Workbook> = {
  id: 'quattro',
  extensions: ['wb3', 'wb2', 'wb1', 'wq2', 'wq1', 'qpw'],
  type: 'application/x-quattro-pro',
  read: (data, options) => readQuattro(data, options),
};
