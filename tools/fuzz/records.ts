// Binary formats that are rows of records, taken apart and put together again: Excel's, PowerPoint's and Office's drawings.
import { concat } from '../../src/core/ole/records.ts';
import { pick, type Dice } from '../../test/dice.ts';

interface Piece { readonly head: Uint8Array; readonly data: Uint8Array; readonly type: number }

export interface RecordFormat {
  readonly of: RegExp;                     // the names of the streams or parts
  readonly split: (data: Uint8Array) => Piece[];
  readonly headOf: (piece: Piece) => Uint8Array; // for its data as it is now
}

const viewOf = (data: Uint8Array): DataView => new DataView(data.buffer, data.byteOffset, data.length);

const biff: RecordFormat = {
  of: /^(?:Workbook|Book|Ctls|MBD\w+\/Workbook)$/,
  split(data) {
    const pieces: Piece[] = [], view = viewOf(data);
    for (let at = 0; at + 4 <= data.length;) {
      const end = at + 4 + view.getUint16(at + 2, true);
      pieces.push({ type: view.getUint16(at, true), head: data.subarray(at, at + 4), data: data.subarray(at + 4, end) });
      at = end;
    }
    return pieces;
  },
  headOf: ({ type, data }) => new Uint8Array(new Uint16Array([type, data.length]).buffer),
};

// Containers are records with records in them; those are what is taken, so that each has its own chance.
const drawings: RecordFormat = {
  of: /^(?:PowerPoint Document|Pictures)$/,
  split(data) {
    const pieces: Piece[] = [], view = viewOf(data);
    for (let at = 0; at + 8 <= data.length;) {
      const container = (view.getUint16(at, true) & 15) === 15, end = at + 8 + (container ? 0 : view.getUint32(at + 4, true));
      pieces.push({ type: view.getUint16(at + 2, true), head: data.subarray(at, at + 8), data: data.subarray(at + 8, end) });
      at = end;
    }
    return pieces;
  },
  headOf({ head, data }) {
    if ((head[0]! & 15) === 15) return head;
    const out = head.slice();
    viewOf(out).setUint32(4, data.length, true);
    return out;
  },
};

function variable(data: Uint8Array, at: number, most: number): readonly [value: number, next: number] {
  let value = 0, i = 0;
  for (; i < most; i++) {
    const byte = data[at + i] ?? 0;
    value |= (byte & 0x7f) << (7 * i);
    if (byte < 0x80) break;
  }
  return [value, at + Math.min(i + 1, most)];
}

const xlsb: RecordFormat = {
  of: /(?:^xl\/).*\.bin$/i,
  split(data) {
    const pieces: Piece[] = [];
    for (let at = 0; at < data.length;) {
      const [type, next] = variable(data, at, 2), [length, start] = variable(data, next, 4);
      pieces.push({ type, head: data.subarray(at, next), data: data.subarray(start, start + length) });
      at = start + length;
    }
    return pieces;
  },
  headOf({ head, data }) {
    const bytes = [...head];
    for (let left = data.length; ; left >>= 7) {
      bytes.push((left & 0x7f) | (left > 0x7f ? 0x80 : 0));
      if (left <= 0x7f) return Uint8Array.from(bytes);
    }
  },
};

export const RECORDS: readonly RecordFormat[] = [biff, drawings, xlsb];

const SPECIAL = [0, 1, 2, 0x7f, 0x80, 0xff];
type Change = (pieces: readonly Piece[], at: number, roll: Dice) => readonly [what: string, by: readonly Piece[]];
const values: Change = (pieces, at, roll) => {
  const piece = pieces[at]!, data = piece.data.slice();
  for (let n = 1 + roll(3); n > 0 && data.length; n--) {
    const place = roll(data.length);
    if (roll(3)) data[place] = roll(2) ? pick(roll, SPECIAL) : roll(256); else data.fill(pick(roll, [0, 0xff]), place, place + 4);
  }
  return ['other values', [{ ...piece, data }]];
};
const CHANGES: readonly Change[] = [
  values, values, values, values,
  (pieces, at, roll) => ['shorter', [{ ...pieces[at]!, data: pieces[at]!.data.subarray(0, roll(pieces[at]!.data.length + 1)) }]],
  (pieces, at, roll) => ['longer', [{ ...pieces[at]!, data: concat([pieces[at]!.data, new Uint8Array(roll(40)).fill(pick(roll, SPECIAL))]) }]],
  () => ['missing', []],
  (pieces, at, roll) => { const times = pick(roll, [2, 3, 5, 100, 5000]); return [`× ${times}`, Array.from({ length: times }, () => pieces[at]!)]; },
  (pieces, at, roll) => ['with another before it', [pick(roll, pieces), pieces[at]!]],
  (pieces, at, roll) => ['with the head of another', [{ ...pick(roll, pieces), data: pieces[at]!.data }]],
  (pieces, at, roll) => { const { type } = pieces[at]!, same = pieces.filter((piece) => piece.type === type); return ['with the content of another', [{ ...pieces[at]!, data: pick(roll, same).data }]]; },
];

export function damageRecords(data: Uint8Array, { split, headOf }: RecordFormat, { roll, say }: { roll: Dice; say: (what: string) => void }): Uint8Array {
  const pieces = split(data);
  if (!pieces.length) return data;
  if (!roll(20)) { const at = roll(pieces.length); say(`ends at record ${at}`); return concat(pieces.slice(0, at).flatMap((piece) => [piece.head, piece.data])); }
  // Of the types in use each is as likely as any other, or it would always be cells that are hit.
  const type = pick(roll, [...new Set(pieces.map((piece) => piece.type))]), at = pick(roll, pieces.flatMap((piece, i) => (piece.type === type ? [i] : [])));
  const [what, by] = pick(roll, CHANGES)(pieces, at, roll);
  say(`record ${at} (0x${type.toString(16)}) ${what}`);
  return concat([...pieces.slice(0, at), ...by, ...pieces.slice(at + 1)].flatMap((piece) => [headOf(piece), piece.data]));
}
