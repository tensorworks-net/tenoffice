// The cells of a table in Pages, Numbers and Keynote, packed as Apple's programs keep them: a few bytes that say what kind of value it is
// and which of the parts follow that a cell may have, then these parts. Most are keys into lists that the table has (table.ts).
// Since 2018 or so a row has its cells in the form of version 5, and before that in one of versions 3 and 4.

export type CellKind = 'empty' | 'number' | 'text' | 'date' | 'boolean' | 'duration' | 'error' | 'rich' | 'currency';

// `string`, `rich` and the rest are keys into the lists of these names.
export interface PackedCell {
  readonly kind: CellKind;
  readonly number?: number;       // the value of a number, a duration in seconds, 0 or 1; a date in seconds since the beginning of 2001
  readonly string?: number;
  readonly rich?: number;
  readonly cellStyle?: number;
  readonly textStyle?: number;
  readonly condition?: number;
  readonly formula?: number;
  readonly control?: number;
  readonly error?: number;
  readonly comment?: number;
  readonly format?: number;
}
type Part = keyof PackedCell | 'decimal' | 'double' | 'unused';

const KINDS: Readonly<Record<number, CellKind>> = { 0: 'empty', 2: 'number', 3: 'text', 5: 'date', 6: 'boolean', 7: 'duration', 8: 'error', 9: 'rich', 10: 'currency' };

// By bit. The formats are of a number, a currency, a date, a duration, a text and a box to tick: a cell keeps what it had before it was made
// into something else, so of several the one that goes with its kind counts.
const NEW: readonly Part[] = ['decimal', 'double', 'double', 'string', 'rich', 'cellStyle', 'textStyle', 'condition', 'unused', 'formula', 'control', 'error', 'unused'];
const NEW_FORMATS: readonly (readonly [bit: number, kinds: readonly CellKind[]])[] = [
  [0x2000, ['number', 'currency', 'error']], [0x4000, ['currency']], [0x8000, ['date']], [0x10000, ['duration']], [0x20000, ['text', 'rich']], [0x40000, ['boolean']],
];
const NEW_COMMENT = 0x80000;
// In the order that they stand in, which is not that of the bits.
const OLD: readonly (readonly [bit: number, part: Part])[] = [
  [0x2, 'cellStyle'], [0x80, 'textStyle'], [0x400, 'condition'], [0x800, 'unused'], [0x4, 'format'], [0x8, 'formula'], [0x10, 'string'], [0x20, 'double'], [0x40, 'double'],
  [0x200, 'rich'], [0x1000, 'comment'],
];

export function readCell(data: Uint8Array): PackedCell {
  const view = new DataView(data.buffer, data.byteOffset, data.length), version = data[0] ?? 0, kind = KINDS[data[version < 4 ? 2 : 1] ?? 0] ?? 'empty';
  const cell: { -readonly [K in keyof PackedCell]: PackedCell[K] } = { kind };
  let at = 12;
  const take = (part: Part): void => {
    const size = part === 'decimal' ? 16 : part === 'double' ? 8 : 4;
    if (at + size <= data.length) {
      if (part === 'decimal') cell.number = readDecimal(view, at);
      else if (part === 'double') cell.number = view.getFloat64(at, true);
      else if (part !== 'unused' && part !== 'kind') cell[part] = view.getUint32(at, true);
    }
    at += size;
  };
  if (data.length < 12) return cell;
  if (version < 5) {
    const flags = view.getUint32(4, true);
    for (const [bit, part] of OLD) if (flags & bit) take(part);
    return cell;
  }
  const flags = view.getUint32(8, true);
  for (const [i, part] of NEW.entries()) if (flags & 2 ** i) take(part);
  for (const [bit, kinds] of NEW_FORMATS) if (flags & bit) take(kinds.includes(kind) ? 'format' : 'unused');
  if (flags & NEW_COMMENT) take('comment');
  return cell;
}

// A decimal of IEEE 754 in 16 bytes, the kind with a binary coefficient: 113 bits of it, 14 of the exponent and one for the sign.
export function readDecimal(view: DataView, at: number): number {
  const top = view.getUint16(at + 14, true), exponent = ((top >> 1) & 0x3fff) - 6176, low = view.getUint32(at, true) + view.getUint32(at + 4, true) * 2 ** 32;
  return (top & 0x8000 ? -1 : 1) * withExponent(low, view.getUint32(at + 8, true) + view.getUint16(at + 12, true) * 2 ** 32 + (top & 1) * 2 ** 48, exponent, view, at);
}
// Both the coefficient and the power of ten are exact in most numbers, and so what one makes with the other is the nearest there is.
function withExponent(low: number, high: number, exponent: number, view: DataView, at: number): number {
  if (!low && !high) return 0;
  if (!high && low <= Number.MAX_SAFE_INTEGER && Math.abs(exponent) <= 22) return exponent < 0 ? low / 10 ** -exponent : low * 10 ** exponent;
  const coefficient = view.getBigUint64(at, true) + ((view.getBigUint64(at + 8, true) & 0x1_ffff_ffff_ffffn) << 64n);
  return Number(`${coefficient}e${exponent}`);
}

// Where each cell of a row begins, by its column.
export function* cellsIn(data: Uint8Array, offsets: Uint8Array, isWide: boolean): Generator<readonly [column: number, cell: Uint8Array]> {
  const starts: [column: number, at: number][] = [];
  for (let i = 0; i + 1 < offsets.length; i += 2) {
    const at = offsets[i]! + offsets[i + 1]! * 256;
    if (at !== 0xffff) starts.push([i / 2, isWide ? at * 4 : at]);
  }
  for (const [i, [column, at]] of starts.entries()) if (at < data.length) yield [column, data.subarray(at, starts[i + 1]?.[1] ?? data.length)];
}
