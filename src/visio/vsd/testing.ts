// For tests: small binary drawings, made of the parts and records that container.ts and chunks.ts tell of.
import { bytesOf, type Writer } from '../../core/ole/biff/bytes.ts';
import { concat } from '../../core/package/bytes.ts';
import { writeCfb } from '../../core/package/cfb.ts';
import { layoutsFor } from './layouts.ts';

type Fill = Uint8Array | ((out: Writer) => void);
const filled = (data: Fill): Uint8Array => (typeof data === 'function' ? bytesOf(data) : data);
const EMPTY = new Uint8Array();

export interface Node { readonly type: number; readonly data: Uint8Array; readonly parts?: readonly (Node | undefined)[]; readonly order?: readonly number[]; readonly isPacked?: boolean; readonly padding?: readonly number[]; readonly records?: readonly TestRecord[]; readonly pointer?: readonly [offset: number, length: number]; readonly format?: number }
export interface TestRecord { readonly type: number; readonly id: number; readonly data: Uint8Array; readonly children?: readonly TestRecord[]; readonly order?: readonly number[] }

export const part = (type: number, data: Fill = EMPTY, more: Partial<Node> = {}): Node => ({ type, data: filled(data), ...more });
export const list = (type: number, parts: readonly (Node | undefined)[], more: Partial<Node> = {}): Node => ({ type, data: EMPTY, parts, ...more });
export const stream = (type: number, ...records: readonly TestRecord[]): Node => ({ type, data: EMPTY, records });
export const record = (type: number, id = -1, data: Fill = EMPTY, more: Partial<TestRecord> = {}): TestRecord => ({ type, id, data: filled(data), ...more });
export const holder = (type: number, id: number, children: readonly TestRecord[], data: Fill = EMPTY, order: readonly number[] = []): TestRecord => ({ type, id, data: filled(data), children, order });

// ---- since version 6 ----

const BARE = new Set([0x0c, 0x0e, 0x10, 0x11, 0x12, 0x19, 0x1f, 0x28, 0x2d, 0x42, 0xc9, 0xd1]);

function recordsOf(version: number, records: readonly TestRecord[], level = 0): Uint8Array {
  return concat(records.flatMap(({ type, id, data, children, order = [] }) => {
    const content = children ? bytesOf((out) => { out.u32(data.length).u32(order.length * 4).bytes(data); for (const one of order) out.u32(one); }) : data;
    const head = bytesOf((out) => out.u32(type).u32(id >>> 0).u32(children?.length ?? 0).u32(children ? content.length - 8 : content.length).u16(level).u8(0));
    return [head, content, new Uint8Array(version >= 11 && !BARE.has(type) ? 4 : 0), recordsOf(version, children ?? [], level + 1)];
  }));
}

function listOf(data: Uint8Array, pointers: readonly Uint8Array[], order: readonly number[]): Uint8Array {
  return bytesOf((out) => {
    out.u32(data.length + 8).bytes(data).u32(order.length).u32(pointers.length).u32(0);
    for (const pointer of pointers) out.bytes(pointer);
    for (const one of order) out.u32(one);
  });
}

// ---- versions 2 to 5 ----

const HOLDS_ROWS = (type: number): boolean => type >= 0x64 && type <= 0x76, OLD_HEADS: Readonly<Record<number, number>> = { 0x14: 130, 0x15: 66, 0x18: 46, 0x1a: 18, 0x1d: 30, 0x1e: 54, 0x46: 30, 0x48: 30, 0x4a: 30 };

function oldRecordsOf(records: readonly TestRecord[], level = 0): Uint8Array {
  return concat(records.flatMap(({ type, id, data, children = [], order = [] }) => {
    const rows = HOLDS_ROWS(type), content = rows ? oldRowsOf(children) : children.length ? bytesOf((out) => { out.bytes(data).u16(order.length).u16(children.length); for (const one of order) out.u16(one); }) : data;
    return [bytesOf((out) => out.u16(type).u16(id & 0xffff).u8(level).u8(0).u16(rows ? 0 : children.length).u32(content.length)), content, rows ? EMPTY : oldRecordsOf(children, level + 1)];
  }));
}

export function oldRowsOf(rows: readonly TestRecord[]): Uint8Array {
  return bytesOf((out) => {
    const starts = rows.map(({ data }) => { out.zeros(-out.length & 3); const start = out.length; out.bytes(data); return start; }), end = out.length;
    out.zeros(-out.length & 3);
    for (let i = rows.length - 1; i >= 0; i--) out.u16(rows[i]!.type).u16(starts[i]!);
    out.u16(rows.length).u16(end);
  });
}

function oldListOf(type: number, data: Uint8Array, pointers: readonly Uint8Array[], order: readonly number[], padding: readonly number[] = []): Uint8Array {
  return bytesOf((out) => {
    const at = OLD_HEADS[type] ?? 10;
    out.bytes(data).zeros(at - 2 - data.length).u16(order.length).u16(pointers.length);
    for (const pointer of pointers) out.bytes(pointer);
    for (const one of order) out.u16(one);
    for (const unused of padding) out.u16(unused);
  });
}

// ---- files ----

const ROOT = 0x24, SPACE = 64, COMPRESSED = 2, LIST = 0x10, CHUNKS = 0x80;

// Compressed, by the longest piece that was there before. Before the beginning there are zeros.
const RING = 4096, LONGEST = 18, SHORTEST = 3;
export function packed(data: Uint8Array): Uint8Array {
  const all = concat([new Uint8Array(RING), data]), out: number[] = [];
  for (let at = RING; at < all.length;) {
    const flags = out.push(0) - 1;
    for (let bit = 0; bit < 8 && at < all.length; bit++) {
      let long = 0, back = 0;
      for (let far = 1; far <= RING && long < LONGEST; far++) {
        let same = 0;
        while (same < LONGEST && at + same < all.length && all[at + same] === all[at + same - far]) same++;
        if (same > long) { long = same; back = far; }
      }
      if (long < SHORTEST) { out[flags]! |= 1 << bit; out.push(all[at++]!); continue; }
      const from = (RING - LONGEST + at - back) % RING;
      out.push(from & 0xff, from >> 4 & 0xf0 | long - SHORTEST);
      at += long;
    }
  }
  return Uint8Array.from(out);
}

export function streamOf(version: number, root: Node): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array(SPACE)], isOld = version < 6;
  let length = SPACE;
  const place = (node: Node | undefined): Uint8Array => {
    if (!node) return new Uint8Array(isOld ? 16 : 18);
    const { type, data, parts: below, order = [], records, isPacked, pointer, format: bits } = node, pointers = below?.map(place);
    const plain = records ? (isOld ? oldRecordsOf(records) : recordsOf(version, records)) : !pointers ? data : isOld ? oldListOf(type, data, pointers, order, node.padding) : listOf(data, pointers, order);
    const content = isPacked ? packed(records ? plain : concat([new Uint8Array(4), plain])) : plain, at = length, format = bits ?? ((isPacked ? COMPRESSED : 0) | (records ? CHUNKS : pointers ? LIST : 0));
    parts.push(content);
    length += content.length;
    const [offset, size] = pointer ?? [at, content.length];
    return bytesOf((out) => (isOld ? out.u16(type).u16(format).u32(0).u32(offset).u32(size) : out.u32(type).u32(0).u32(offset).u32(size).u16(format)));
  };
  const first = place(root), all = concat(parts);
  all.set(bytesOf((out) => out.latin('Visio (TM) Drawing\r\n')));
  all[0x1a] = version;
  all.set(first, ROOT);
  return all;
}

export const fileOf = (version: number, root: Node): Uint8Array => writeCfb({ entries: [['VisioDocument', streamOf(version, root)]] });

// ---- cells ----

const NUMBER = 0x20;

// A record with cells at their places. A number has a unit before it where there is one: [0x41, 2] are two inches.
export function cells(version: number, type: number, given: Readonly<Record<string, number | readonly [unit: number, value: number]>>, formulas: Readonly<Record<string, Uint8Array>> = {}): Uint8Array {
  const layouts = layoutsFor(version), { fields, mask, blocks } = layouts.cells.get(type) ?? layouts.rows.get(type)!, data = new Uint8Array(blocks), view = new DataView(data.buffer);
  const own = fields.flatMap((field, i) => {
    const value = field && Object.hasOwn(given, field.cell) ? given[field.cell] : undefined, formula = field && formulas[field.cell];
    if (!field || (value === undefined && !formula)) return [];
    const [unit, number] = typeof value === 'object' ? value : [NUMBER, value ?? 0], { kind, at, bit } = field;
    data[mask + (i >> 3)]! |= 1 << (i & 7);
    if (kind === 'd') { data[at] = unit; if (unit === 0xe8) view.setInt32(at + 1, number, true); else view.setFloat64(at + 1, number, true); }
    else if (kind === 'n') view.setFloat64(at, number, true);
    else if (kind === 'w' || kind === 'h' || kind === 'p' || kind === 'r') view.setInt16(at, number, true);
    else if (kind === 'i' || kind === 's') view.setInt32(at, number, true);
    else if (kind === 'f') data[at]! |= number << bit;
    else data[at] = number;
    return formula ? [version < 6 ? bytesOf((out) => out.u16(formula.length + 4).u8(2).u8(i).bytes(formula)) : bytesOf((out) => out.u32(formula.length + 6).u8(2).u8(i).bytes(formula))] : [];
  });
  return concat([data, ...own]);
}

// ---- a whole one ----

const nobody = (out: Writer): void => { out.zeros(10).u32(-1 >>> 0).zeros(4).u32(-1 >>> 0); for (let i = 0; i < 3; i++) out.zeros(4).u32(-1 >>> 0); out.zeros(20); }; // no master and no styles
// A page of letter paper with a shape for each of these texts, one below the other.
export function drawingWith(version: 6 | 11, texts: readonly string[]): Uint8Array {
  const inches = 0x41, group = (type: number, given: Parameters<typeof cells>[2]): TestRecord => holder(0x68, 0, [record(type, 0, cells(version, type, given))]);
  const shapes = texts.map((text, i) => holder(0x48, i + 1, [
    group(0x9b, { PinX: [inches, 4], PinY: [inches, 9 - 1.5 * i], Width: [inches, 3], Height: [inches, 1], LocPinX: [inches, 1.5], LocPinY: [inches, 0.5] }),
    record(0x0e, 0, (out) => { out.zeros(8); if (version < 11) out.latin(`${text}\0`); else out.utf16(`${text}\0`); }),
  ], nobody));
  const page = holder(0x15, 0, [holder(0x46, 0, [group(0x92, { PageWidth: [inches, 8.5], PageHeight: [inches, 11] })], nobody), ...shapes], (out) => { out.u32(-1 >>> 0).zeros(20); });
  return fileOf(version, list(0x14, [list(0x27, [stream(0x15, page)], { order: [0] })]));
}
