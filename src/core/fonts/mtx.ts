// MicroType Express, the packing of the fonts that PowerPoint puts into presentations (www.w3.org/submissions/MTX). A
// font is first written shorter: each outline as steps from point to point, without what can be computed. Then it is
// packed: copies of what came before, in Huffman codes that adapt to what is read.
//
// Of its three parts only the first is read, which has all but the programs that fit glyphs to a coarse grid of pixels.
// Those are left out, and with them the tables that serve them alone.

const LARGEST = 1 << 26;                     // bytes: more than any font has, for a few bytes can stand for very many
const HEADER = 10;

// The tables of the font by their tags. Damaged data is a RangeError.
export function unpackMtx(data: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), end = view.getUint32(3) & 0xffffff;
  if (end < HEADER || end > data.length) throw new RangeError('The parts of the font are out of order');
  return readTables(unpack(data.subarray(HEADER, end), data[0]!));
}

// ---- codes ----

class Bits {
  readonly #data: Uint8Array;
  #at = 0;

  constructor(data: Uint8Array) { this.#data = data; }

  next(): number {
    const byte = this.#at >> 3;
    if (byte >= this.#data.length) throw new RangeError('The packed font ends too early');
    return (this.#data[byte]! >> (7 - (this.#at++ & 7))) & 1;
  }

  number(bits: number): number {
    let value = 0;
    for (let i = 0; i < bits; i++) value = value * 2 + this.next();
    return value;
  }
}

// A Huffman tree that counts what it has read. Its nodes are numbered from the root (1) on by their weight, the
// heaviest first, and the two under a node are neighbors. One that grows heavier than those before it changes places
// with the first of them, with all that is under it.
class Codes {
  readonly #bits: Bits;
  readonly #weight: Int32Array;
  readonly #up: Uint16Array;
  readonly #down: Uint16Array;               // the first of the two under a node, or 0
  readonly #symbol: Uint16Array;
  readonly #place: Uint16Array;              // of the symbols

  constructor(bits: Bits, count: number) {
    this.#bits = bits;
    this.#weight = new Int32Array(2 * count).fill(1);
    [this.#up, this.#down, this.#symbol] = [new Uint16Array(2 * count), new Uint16Array(2 * count), new Uint16Array(2 * count)];
    this.#place = Uint16Array.from({ length: count }, (_, symbol) => count + symbol);
    for (let node = 2 * count - 1; node > 0; node--) {
      this.#up[node] = node >> 1;
      if (node >= count) { this.#symbol[node] = node - count; continue; }
      this.#down[node] = 2 * node;
      this.#weight[node] = this.#weight[2 * node]! + this.#weight[2 * node + 1]!;
    }
  }

  // Makes a symbol as likely as if it had been read so many times.
  expect(symbol: number, times: number): void {
    for (let i = 0; i < times; i++) this.#count(this.#place[symbol]!);
  }

  next(): number {
    let node = 1;
    while (this.#down[node]) node = this.#down[node]! + this.#bits.next();
    const symbol = this.#symbol[node]!;     // before it changes places
    this.#count(node);
    return symbol;
  }

  #count(leaf: number): void {
    const weight = this.#weight;
    let node = leaf;
    for (; node !== 1; node = this.#up[node]!) {
      let first = node;
      while (first > 2 && weight[first - 1] === weight[node]) first--;
      if (first !== node) this.#swap(first, node);
      node = first;
      weight[node]!++;
    }
    weight[1]!++;
  }

  #swap(a: number, b: number): void {
    for (const list of [this.#down, this.#symbol]) [list[a], list[b]] = [list[b]!, list[a]!];
    for (const node of [a, b]) {
      const down = this.#down[node]!;
      if (down) this.#up[down] = this.#up[down + 1] = node; else this.#place[this.#symbol[node]!] = node;
    }
  }
}

// ---- copies ----

// What may be copied before there is anything: pairs of small numbers, and each byte four times.
const START = 2 * 32 * 96 + 4 * 256;
function beginning(length: number): Uint8Array {
  const data = new Uint8Array(START + length);
  let at = 0;
  for (let first = 0; first < 32; first++) for (let second = 0; second < 96; second++) { data[at++] = first; data[at++] = second; }
  for (let byte = 0; byte < 256; byte++) data.fill(byte, at, at += 4);
  return data;
}

const BYTES = 256, LENGTHS = 8, FAR = 512;

function unpack(packed: Uint8Array, version: number): Uint8Array {
  const bits = new Bits(packed), hasRuns = version > 1 && bits.next() === 1;
  const distances = new Codes(bits, 8), lengths = new Codes(bits, LENGTHS);
  for (const codes of [distances, lengths]) for (let round = 0; round < 2; round++) for (let i = 0; i < 8; i++) codes.expect(i, 1);

  // A symbol is a byte, or a copy with the number of digits of its distance and the beginning of its length, or one of
  // three: the byte that is 2, 4 or 6 back.
  const size = bits.number(24), data = beginning(size), end = START + size;
  let digits = 1;
  while (8 ** digits < size) digits++;
  const near = BYTES + LENGTHS * digits, symbols = new Codes(bits, near + 3);
  symbols.expect(BYTES, 1);
  symbols.expect(BYTES + 1, 1);
  symbols.expect(near, 12);
  symbols.expect(near + 1, 6);

  for (let at = START; at < end;) {
    const symbol = symbols.next();
    if (symbol < BYTES) { data[at++] = symbol; continue; }
    if (symbol >= near) { data[at] = data[at - 2 * (symbol - near + 1)]!; at++; continue; }
    let length = 0, distance = 0;
    for (let digit = symbol - BYTES; ; digit = lengths.next()) {
      length = length * 4 + (digit & 3);
      if (!(digit & 4)) break;
      if (length > size) throw new RangeError('A copy that is longer than the font');
    }
    for (let i = (symbol - BYTES) >> 3; i >= 0; i--) distance = distance * 8 + distances.next();
    distance++;
    length += distance >= FAR ? 3 : 2;
    const from = at - distance - length + 1; // the distance is to its end
    if (from < 0 || at + length > end) throw new RangeError('A copy from outside of the font');
    for (let i = 0; i < length; i++) data[at++] = data[from + i]!;
  }
  const plain = data.subarray(START);
  return hasRuns ? withRuns(plain) : plain;
}

// The first byte is a mark. After it come how often to repeat a byte, and that; or 0, and then the mark itself is meant.
function withRuns(data: Uint8Array): Uint8Array {
  const mark = data[0];
  let size = 0;
  for (const result of [undefined, 'again']) {
    const out = new Uint8Array(result ? size : 0);
    let to = 0;
    for (let at = 1; at < data.length; at++) {
      let times = 1, byte = data[at]!;
      if (byte === mark) {
        times = data[++at] ?? 0;
        if (times) byte = data[++at] ?? 0; else times = 1;
      }
      if (result) out.fill(byte, to, to + times);
      to += times;
    }
    if (result) return out;
    size = to;
    if (size > LARGEST) throw new RangeError('The font is too large');
  }
  return data;
}

// ---- tables ----

const LEFT_OUT: ReadonlySet<string> = new Set(['cvt ', 'fpgm', 'prep', 'hdmx', 'VDMX', 'loca', 'glyf']);

function readTables(data: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), tables = new Map<string, Uint8Array>();
  let glyf: Input | undefined;
  for (let i = 0, at = 12; i < view.getUint16(4); i++, at += 16) {
    const tag = String.fromCharCode(...data.subarray(at, at + 4)), start = view.getUint32(at + 8), table = data.slice(start, start + view.getUint32(at + 12));
    if (tag === 'glyf') glyf = new Input(table);
    if (!LEFT_OUT.has(tag)) tables.set(tag, table);
  }
  if (tables.has('CFF ')) return tables;      // its outlines are of another kind, and as they were
  const head = tables.get('head'), maxp = tables.get('maxp');
  if (!glyf || !head || !maxp || head.length < 54 || maxp.length < 6) throw new RangeError('The font has no outlines');

  const most = maxp[8]! * 256 + maxp[9]!, glyphs = Array.from({ length: maxp[4]! * 256 + maxp[5]! }, () => readGlyph(glyf, most)), loca = new DataView(new ArrayBuffer(4 * glyphs.length + 4));
  const outlines = new Uint8Array(glyphs.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const [i, glyph] of glyphs.entries()) {
    outlines.set(glyph, at);
    loca.setUint32(4 * i + 4, at += glyph.length);
  }
  head[51] = 1;                              // the places in 'loca' have four bytes each
  return tables.set('glyf', outlines).set('loca', new Uint8Array(loca.buffer));
}

class Input {
  readonly #view: DataView;
  at = 0;

  constructor(data: Uint8Array) { this.#view = new DataView(data.buffer, data.byteOffset, data.byteLength); }

  get left(): number { return this.#view.byteLength - this.at; }
  u8(): number { return this.#view.getUint8(this.at++); }
  u16(): number { this.at += 2; return this.#view.getUint16(this.at - 2); }
  i16(): number { this.at += 2; return this.#view.getInt16(this.at - 2); }
  skip(count: number): void { this.at += count; }

  // A number that is mostly less than 253.
  short(): number {
    const code = this.u8();
    return code === 253 ? this.u16() : code === 254 ? 506 + this.u8() : code === 255 ? 253 + this.u8() : code;
  }
}

// ---- glyphs ----

const HAS_BOX = 0x7fff;
const WORDS = 1, SCALE = 8, MORE = 32, TWO_SCALES = 64, MATRIX = 128, HAS_PROGRAM = 256;

const u16 = (...values: number[]): number[] => values.flatMap((value) => [(value >> 8) & 0xff, value & 0xff]);
const padded = (bytes: number[]): Uint8Array => { while (bytes.length & 3) bytes.push(0); return Uint8Array.from(bytes); };

// `most`: how many contours the font says that a glyph has at most.
function readGlyph(input: Input, most: number): Uint8Array {
  let contours = input.i16(), box: number[] | undefined;
  if (contours < 0) return readComposite(input, most);
  if (contours === HAS_BOX) {
    contours = input.u16();
    box = [input.i16(), input.i16(), input.i16(), input.i16()];
  }
  if (!contours) return new Uint8Array();

  let count = 0;
  const ends: number[] = [];
  for (let i = 0; i < contours; i++) ends.push((count += input.short() + (i ? 0 : 1)) - 1);
  if (count > input.left) throw new RangeError('A glyph with more points than there are');
  const steps = Array.from({ length: count }, () => input.u8()), flags: number[] = [], across: number[] = [], up: number[] = [];
  let x = 0, y = 0, [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const step of steps) {
    const [dx, dy] = readStep(step & 0x7f, input);
    x += dx;
    y += dy;
    [left, bottom, right, top] = [Math.min(left, x), Math.min(bottom, y), Math.max(right, x), Math.max(top, y)];
    flags.push((step & 0x80 ? 0 : ON_CURVE) | writeStep(dx, across, SHORT_X, SAME_X) | writeStep(dy, up, SHORT_Y, SAME_Y));
  }
  input.short();                             // the lengths of its programs
  input.short();
  return padded([...u16(contours, ...box ?? [left, bottom, right, top], ...ends, 0), ...flags, ...across, ...up]);
}

// The first byte says how many more there are, and which part of the numbers it has itself.
function readStep(kind: number, input: Input): readonly [number, number] {
  const sign = (bit: number): number => (kind & bit ? 1 : -1);
  if (kind < 10) return [0, sign(1) * (((kind & 14) << 7) + input.u8())];
  if (kind < 20) return [sign(1) * ((((kind - 10) & 14) << 7) + input.u8()), 0];
  if (kind < 84) {
    const base = kind - 20, byte = input.u8();
    return [sign(1) * (1 + (base & 0x30) + (byte >> 4)), sign(2) * (1 + ((base & 12) << 2) + (byte & 15))];
  }
  if (kind < 120) {
    const base = kind - 84;
    return [sign(1) * (1 + (Math.floor(base / 12) << 8) + input.u8()), sign(2) * (1 + (((base % 12) >> 2) << 8) + input.u8())];
  }
  if (kind < 124) {
    const [a, b, c] = [input.u8(), input.u8(), input.u8()];
    return [sign(1) * ((a << 4) + (b >> 4)), sign(2) * (((b & 15) << 8) + c)];
  }
  return [sign(1) * input.u16(), sign(2) * input.u16()];
}

const ON_CURVE = 1, SHORT_X = 2, SHORT_Y = 4, SAME_X = 16, SAME_Y = 32;

// Adds a step to those in one direction, and gives the flags that tell how it is written.
function writeStep(step: number, out: number[], short: number, same: number): number {
  if (!step) return same;
  if (Math.abs(step) > 255) { out.push(...u16(step)); return 0; }
  out.push(Math.abs(step));
  return short | (step > 0 ? same : 0);
}

// Whether the next glyph may begin here.
function mayBegin(input: Input, most: number): boolean {
  if (input.left < 2) return input.left === 0;
  const contours = input.i16();
  input.skip(-2);
  return (contours >= -1 && contours <= most) || contours === HAS_BOX;
}

// Made of others: as in the font, but for the lengths of its programs. Some glyphs say that they have a program and have none, and
// then there are no lengths either: one in Ubuntu Mono.
function readComposite(input: Input, most: number): Uint8Array {
  const out = u16(-1, input.i16(), input.i16(), input.i16(), input.i16());
  for (let flags = MORE; flags & MORE;) {
    flags = input.u16();
    out.push(...u16(flags & ~HAS_PROGRAM, input.u16()));
    const size = (flags & WORDS ? 4 : 2) + (flags & SCALE ? 2 : flags & TWO_SCALES ? 4 : flags & MATRIX ? 8 : 0);
    for (let i = 0; i < size; i++) out.push(input.u8());
    if (flags & HAS_PROGRAM && !(flags & MORE) && input.left) {
      const start = input.at, isLast = mayBegin(input, most);
      input.short();
      input.short();
      if (isLast && !mayBegin(input, most)) input.skip(start - input.at);
    }
  }
  return padded(out);
}
