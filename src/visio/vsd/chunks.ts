// What the parts with the content of a drawing are made of: records, one after another, each with a header that says how deep it is.
import { viewOf, type Container, type Pointer } from './container.ts';

export interface Chunk {
  readonly type: number;
  readonly id: number | undefined;
  readonly level: number;
  readonly flags: number;
  readonly data: Uint8Array;
  readonly order: readonly number[];       // of what holds others: the ids of those that have an order, a shape's geometries or a list's rows
  readonly children: Chunk[];              // that follow, one level deeper
}

// What a pointer leads to, with all that belongs to it. Large records are parts of their own instead, with pointers to those that would
// follow them, and look the same here.
export function treeAt(container: Container, pointer: Pointer | undefined, id?: number, level = 0): Chunk | undefined {
  const part = level > DEEPEST ? undefined : container.open(pointer);
  if (!part) return undefined;
  if (part.isStream) {
    const [first] = chunksIn(part.data, container.version, container.lose);
    return first && { ...first, id: first.id ?? id };
  }
  const children = isOld(container.version) && LISTS.has(part.type) ? oldRowsIn(part.data, level + 1) : part.parts.flatMap((one, i) => treeAt(container, one, i, level + 1) ?? []);
  return { type: part.type, id, level, flags: 0, data: part.data, order: part.order, children };
}

const HEADER = 19, LIST_HEAD = 8, NO_ID = 0xffffffff, DEEPEST = 40;

// What holds others begins with its own length and that of a list of ids, which comes after it. The record's length counts eight bytes too few
// for these. And since Visio 2003 there are four bytes more after all records but those that are nothing but bytes.
const among = (...types: readonly (number | readonly [number, number])[]): ReadonlySet<number> =>
  new Set(types.flatMap((one) => (typeof one === 'number' ? [one] : Array.from({ length: one[1] - one[0] + 1 }, (_, i) => one[0] + i))));
const HOLDERS = among(0x0d, 0x15, 0x18, 0x1a, 0x31, 0x2c, [0x46, 0x4f], [0x64, 0x76]), BARE = among(0x0c, 0x0e, [0x10, 0x12], 0x19, 0x1f, 0x28, 0x2d, 0x42, 0xc9, 0xd1);

// Which ones another one holds is told by how deep they are.
function treeOf(chunks: Iterable<Chunk>): Chunk[] {
  const all: Chunk[] = [], open: Chunk[] = [];
  for (const chunk of chunks) {
    while (open.length && open.at(-1)!.level >= chunk.level) open.pop();
    (open.at(-1)?.children ?? all).push(chunk);
    open.push(chunk);
  }
  return all;
}

// `lose` is told if what follows a record cannot be found any more.
export const chunksIn = (data: Uint8Array, version: number, lose: () => void = () => {}): Chunk[] => treeOf(isOld(version) ? oldChunksIn(data, lose) : newChunksIn(data, version, lose));

function* newChunksIn(data: Uint8Array, version: number, lose: () => void): Generator<Chunk> {
  const view = viewOf(data);
  for (let at = 0; at + HEADER <= data.length;) {
    const type = view.getUint32(at, true), id = view.getUint32(at + 4, true), length = view.getUint32(at + 12, true), level = Math.min(view.getUint16(at + 16, true), DEEPEST), start = at + HEADER;
    if (start + length > data.length || !type || type > 0xff) return lose();
    yield { type, id: id === NO_ID ? undefined : id, level, flags: data[at + 18]!, data: data.subarray(start, start + length), order: HOLDERS.has(type) ? orderIn(view, start, Math.min(data.length, start + length + LIST_HEAD)) : [], children: [] };
    at = start + length + (HOLDERS.has(type) ? LIST_HEAD : 0) + (version >= 11 && !BARE.has(type) ? 4 : 0);
  }
}

function orderIn(view: DataView, start: number, end: number): number[] {
  if (start + 8 > end) return [];
  const first = start + view.getUint32(start, true) + LIST_HEAD, count = Math.min(view.getUint32(start + 4, true) / 4, Math.floor((end - first) / 4));
  return Array.from({ length: Math.max(0, count) }, (_, i) => view.getUint32(first + i * 4, true));
}

// ---- versions 2 to 5 ----

// It wrote the same more tightly. The rows of a list are not records of their own unless they have a name: they stand in the list, with a
// table at its end, from the last one to the first, of what each is and where. Each begins at the next multiple of four.
export const isOld = (version: number): boolean => version < 6;
const OLD_HEADER = 12, NO_OLD_ID = 0xffff, ENTRY = 4, LISTS = among([0x64, 0x76]);

function* oldChunksIn(data: Uint8Array, lose: () => void): Generator<Chunk> {
  const view = viewOf(data);
  for (let at = 0; at + OLD_HEADER <= data.length;) {
    const type = view.getUint16(at, true), id = view.getUint16(at + 2, true), level = Math.min(data[at + 4]!, DEEPEST), held = view.getUint16(at + 6, true), start = at + OLD_HEADER, end = start + view.getUint32(at + 8, true);
    if (end > data.length || !type || type > 0xff) return lose();
    const content = data.subarray(start, end);
    yield { type, id: id === NO_OLD_ID ? undefined : id, level, flags: data[at + 5]!, data: content, order: held ? oldOrderIn(content, held) : [], children: LISTS.has(type) ? oldRowsIn(content, level + 1) : [] };
    at = end;
  }
}

// What holds others ends with how many of them have an order, how many there are, and the ids of the former.
function oldOrderIn(data: Uint8Array, held: number): number[] {
  const view = viewOf(data);
  for (let count = 0; count <= held; count++) {
    const at = data.length - 4 - count * 2;
    if (at < 0) break;
    if (view.getUint16(at, true) === count && view.getUint16(at + 2, true) === held) return Array.from({ length: count }, (_, i) => view.getUint16(at + 4 + i * 2, true));
  }
  return [];
}

function oldRowsIn(data: Uint8Array, level: number): Chunk[] {
  const view = viewOf(data), table = data.length - ENTRY, count = table < 0 ? 0 : view.getUint16(table, true), rows: Chunk[] = [];
  if (count * ENTRY > table) return rows;
  for (let i = 0; i < count; i++) {
    const at = table - (i + 1) * ENTRY, start = view.getUint16(at + 2, true) + 3 & ~3, end = i + 1 < count ? view.getUint16(at - 2, true) : view.getUint16(table + 2, true);
    rows.push({ type: view.getUint16(at, true), id: i, level, flags: 0, data: data.subarray(start, Math.min(Math.max(start, end), table)), order: [], children: [] });
  }
  return rows;
}
