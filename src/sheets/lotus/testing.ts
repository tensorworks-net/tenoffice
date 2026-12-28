// For tests: files put together from records, and what the cells of a workbook hold.
import { Writer } from '../../core/ole/biff/bytes.ts';
import type { Scalar, Workbook } from '../model.ts';
import { cellName } from '../refs.ts';

export type Fill = (out: Writer) => unknown;

export function recordsOf(...records: readonly (readonly [type: number, fill?: Fill])[]): Uint8Array<ArrayBuffer> {
  const out = new Writer();
  for (const [type, fill] of records) {
    const start = out.u16(type).u16(0).length;
    fill?.(out);
    out.setU16(start - 2, out.length - start);
  }
  return out.copy();
}

// { A1: 'Name', B1: [12, '0.00'], C1: ['Total', undefined, 'right'] }: values, their formats and sides.
export type Seen = Record<string, unknown>;
export function seen({ sheets }: Workbook, sheet = 0): Seen {
  const result: Seen = {};
  for (const [row, column, { value, format }] of sheets[sheet]!.grid.cells()) {
    const side = format?.align?.horizontal, number = format?.number, plain = value as Scalar;
    result[cellName(row, column)] = side ? [plain, number, side] : number === undefined ? plain : [plain, number];
  }
  return result;
}
