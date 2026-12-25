// Decodes what fax machines send, ITU-T T.4 and T.6: rows of black and white as the lengths of their runs, or as how far
// the ends of these are from the ones in the row above. TIFF files of scanned pages are made of it.

export interface Fax {
  readonly columns: number;
  readonly rows: number;
  // `rows`: runs only, each row from a new byte on (TIFF calls it compression 2). `g3`: runs only, with marks between rows.
  // `g3-mixed`: a bit after the mark tells which way the row is made. `g4`: always from the one above.
  readonly scheme: 'rows' | 'g3' | 'g3-mixed' | 'g4';
}

// Codes for runs of 0 to 63, then for 64, 128… 1728. Longer runs, in steps of 64 too, are the same for both colors.
const WHITE = `00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101
  101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010
  00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010
  00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100
  11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101
  011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011`;
const BLACK = `0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000
  0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001
  000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111
  000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111
  0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100
  0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101`;
const LONG = '00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111';

// How a row differs from the one above: PASS and HORIZONTAL, or how far an end is from the one there.
const PASS = 4, HORIZONTAL = 5;
const MODES: Readonly<Record<string, number>> = { 1: 0, '011': 1, '000011': 2, '0000011': 3, '010': -1, '000010': -2, '0000010': -3, '0001': PASS, '001': HORIZONTAL };

// Tables by the next 13 bits, of what the code there means and how long it is.
const BITS = 13, NONE = -128;
interface Table { readonly values: Int16Array; readonly lengths: Uint8Array }
function table(codes: Iterable<readonly [code: string, value: number]>): Table {
  const values = new Int16Array(1 << BITS).fill(NONE), lengths = new Uint8Array(1 << BITS);
  for (const [code, value] of codes) {
    const from = parseInt(code, 2) << (BITS - code.length), to = from + (1 << (BITS - code.length));
    values.fill(value, from, to);
    lengths.fill(code.length, from, to);
  }
  return { values, lengths };
}
const run = (i: number): number => (i < 64 ? i : (i - 63) * 64);
const runs = (codes: string): Table => table(`${codes} ${LONG}`.split(/\s+/).map((code, i) => [code, run(i)]));
let tables: { readonly runs: readonly [white: Table, black: Table]; readonly modes: Table } | undefined;

// Rows of bits, each from a new byte on, where 1 is black. What is damaged or missing is white.
export function decodeFax(data: Uint8Array, { columns, rows, scheme }: Fax): Uint8Array<ArrayBuffer> {
  tables ??= { runs: [runs(WHITE), runs(BLACK)], modes: table(Object.entries(MODES)) };
  const { runs: colors, modes } = tables;
  const stride = (columns + 7) >> 3, bits = new Uint8Array(stride * rows);
  let at = 0;                              // in bits
  const end = data.length * 8, marked = scheme === 'g3' || scheme === 'g3-mixed';

  const peek = (): number => {
    const byte = at >> 3;
    return ((((data[byte]! << 16) | (data[byte + 1]! << 8) | data[byte + 2]!) >> (24 - BITS - (at & 7))) & ((1 << BITS) - 1));
  };
  const read = ({ values, lengths }: Table): number => {
    const next = peek();
    at += lengths[next]!;
    return at <= end ? values[next]! : NONE;
  };
  const readRun = (color: number): number => {
    for (let length = 0; ;) {
      const part = read(colors[color]!);
      if (part === NONE) return NONE;
      length += part;
      if (part < 64) return length;
      if (length > columns) return length;
    }
  };
  // Eleven zeros or more, and a one: the mark between rows.
  const skipMark = (): boolean => {
    let to = at;
    if (at >= end || peek() >> (BITS - 11)) return false;
    while (to < end && !((data[to >> 3]! >> (7 - (to & 7))) & 1)) to += data[to >> 3] || to & 7 ? 1 : 8;
    at = to + 1;
    return true;
  };

  // Where the color changes in a row, white first, and then the row's end a few times.
  let above: number[] = [columns, columns, columns, columns];
  for (let y = 0; y < rows && at < end; y++) {
    let across = scheme !== 'g4';          // the row stands for itself
    if (scheme === 'rows') at = (at + 7) & ~7;
    if (marked) {
      let marks = 0;
      while (skipMark()) {
        marks++;
        if (scheme === 'g3-mixed' && at < end) across = !!((data[at >> 3]! >> (7 - (at++ & 7))) & 1);
      }
      if (marks > 1 && y > 0) break;       // several of them are the end
    }
    const row: number[] = [];
    let x = 0, color = 0, b = 0, started = false, damaged = false;
    const change = (to: number): void => {
      x = Math.max(x, Math.min(to, columns));
      if (row.length && x === row.at(-1)) row.pop(); // nothing in between: no change at all
      else row.push(x);
      color ^= 1;
      started = true;
    };
    while (x < columns && !damaged) {
      if (across) {
        const length = readRun(color);
        if (length === NONE) damaged = true;
        else change(x + length);
        continue;
      }
      // The next change above that is to the other color.
      while (b > 1 && above[b - 2]! > x) b -= 2;
      if ((b & 1) !== color) b++;
      while (above[b]! < columns && (started ? above[b]! <= x : above[b]! < x)) b += 2;
      const mode = read(modes);
      if (mode === NONE) damaged = true;
      else if (mode === PASS) {
        x = above[b + 1] ?? columns;
        started = true;
      } else if (mode === HORIZONTAL) {
        const first = readRun(color), second = readRun(color ^ 1);
        if (first === NONE || second === NONE) damaged = true;
        else {
          change(x + first);
          change(x + second);
        }
      } else change((above[b] ?? columns) + mode);
    }
    if (damaged && scheme === 'g4') break; // there is no telling where the next row begins
    if (damaged) {
      if (marked) while (at < end && peek() >> (BITS - 11)) at++;
      if (!row.length) continue;
    }
    for (let i = 0; i < row.length; i += 2) fill(bits, y * stride * 8, row[i]!, row[i + 1] ?? columns);
    row.push(columns, columns, columns, columns);
    above = row;
  }
  return bits;
}

function fill(bits: Uint8Array, row: number, from: number, to: number): void {
  for (let at = row + from; at < row + to; ) {
    if ((at & 7) === 0 && at + 8 <= row + to) {
      bits[at >> 3] = 255;
      at += 8;
    } else {
      bits[at >> 3]! |= 128 >> (at & 7);
      at++;
    }
  }
}
