// The drawings of the binary Office formats, as [MS-ODRAW] demands them: records that fill what they are in, shapes with
// numbers from the clusters of their drawing, pictures that are where the store says. For Word, Excel and PowerPoint alike.
import { u16, u32 } from './values.ts';

export type Tell = (rule: string, detail?: string | number) => void;
export interface ArtRecord { readonly type: number; readonly version: number; readonly instance: number; readonly data: Uint8Array; readonly children: readonly ArtRecord[] }

const HEAD = 8, CONTAINER = 15;
export const ART = {
  group: 0xf000, store: 0xf001, drawing: 0xf002, shapes: 0xf003, shape: 0xf004, groupHead: 0xf006, entry: 0xf007, drawingHead: 0xf008, groupFrame: 0xf009, shapeHead: 0xf00a, options: 0xf00b,
  text: 0xf00d, childAnchor: 0xf00f, anchor: 0xf010, client: 0xf011, moreOptions: 0xf121, lastOptions: 0xf122,
} as const;

// The records in some data, which they have to fill. `leaves`: kinds that hold no records, though their version says so.
export function artRecords(data: Uint8Array, tell: Tell, where = 'the drawings', leaves?: ReadonlySet<number>): ArtRecord[] {
  const found: ArtRecord[] = [];
  let at = 0;
  while (at < data.length) {
    const length = u32(data, at + 4), type = u16(data, at + 2), first = u16(data, at), version = first & 15;
    if (at + HEAD + length > data.length) { tell('A record is longer than what it is in', `0x${type.toString(16)} in ${where}: ${length} of ${data.length - at - HEAD}`); break; }
    const own = data.subarray(at + HEAD, at + HEAD + length);
    found.push({ type, version, instance: first >> 4, data: own, children: version === CONTAINER && !leaves?.has(type) ? artRecords(own, tell, `0x${type.toString(16)}`, leaves) : [] });
    at += HEAD + length;
  }
  return found;
}

const child = (record: ArtRecord | undefined, type: number): ArtRecord | undefined => record?.children.find((one) => one.type === type);
const isBlip = (type: number): boolean => type >= 0xf01a && type <= 0xf02a;

// The numbers in a table of properties, by their names. What is longer stands after them.
export function options(record: ArtRecord, tell: Tell): Map<number, number> {
  const { instance: count, data } = record, found = new Map<number, number>();
  let more = count * 6, last = -1, arrays = 0;
  if (record.version !== 3) tell('A table of properties has another version than 3', record.version);
  for (let i = 0; i < count; i++) {
    const code = u16(data, i * 6), name = code & 0x3fff, value = u32(data, i * 6 + 2);
    if (name <= last) tell('Properties are not in order or are there twice', `${name} after ${last}`);
    last = name;
    // Word does not always count the six bytes before the elements of an array.
    if (code & 0x8000) { more += value; arrays += 6; }
    if (!found.has(name)) found.set(name, value);
  }
  if (more > data.length || more + arrays < data.length || (data.length - more) % 6) tell('A table of properties has another length than what is in it', `${more} of ${data.length}`);
  return found;
}

// How many pictures there are. `delay`: the stream in which those are that the store only refers to.
export function checkStore(store: ArtRecord | undefined, delay: Uint8Array | undefined, tell: Tell): number {
  if (!store) return 0;
  if (store.instance !== store.children.length) tell('The store of pictures has another number of them than it says', `${store.children.length} for ${store.instance}`);
  checkEntries(store.children, tell, delay);
  return store.children.length;
}
export function checkEntries(entries: readonly ArtRecord[], tell: Tell, delay?: Uint8Array): void {
  for (const entry of entries) {
    if (entry.type === ART.entry) checkEntry(entry, delay, tell);
    else if (!isBlip(entry.type)) tell('Something else than a picture is in the store', entry.type.toString(16));
  }
}
function checkEntry({ data, version }: ArtRecord, delay: Uint8Array | undefined, tell: Tell): void {
  const size = u32(data, 20), uses = u32(data, 24), at = u32(data, 28), name = data[33]!, inside = data.subarray(36 + name);
  if (version !== 2) tell('The entry of a picture has another version than 2', version);
  if (inside.length) {
    const [blip] = artRecords(inside, tell, 'the entry of a picture');
    if (!blip || !isBlip(blip.type)) tell('The entry of a picture holds none');
    else if (inside.length !== size) tell('A picture has another length than its entry says', `${inside.length} for ${size}`);
  } else if (uses && size) {
    if (!delay || at === 0xffffffff || at + size > delay.length) { tell('A picture is not where its entry says', `${at} + ${size} of ${delay?.length}`); return; }
    if (!isBlip(u16(delay, at + 2)) || u32(delay, at + 4) + HEAD !== size) tell('A picture is not where its entry says', `0x${u16(delay, at + 2).toString(16)}, ${u32(delay, at + 4) + HEAD} for ${size}`);
  }
}

export interface Cluster { readonly drawing: number; readonly used: number }
export interface ArtGroup { readonly clusters: readonly Cluster[]; readonly most: number; readonly drawings: number; readonly pictures: number }
export function checkGroup(group: ArtRecord, delay: Uint8Array | undefined, tell: Tell): ArtGroup | undefined {
  const head = child(group, ART.groupHead);
  if (!head || group.children[0] !== head) { tell('The group of drawings does not begin with its head'); return undefined; }
  const count = u32(head.data, 4) - 1, most = u32(head.data);
  if (head.data.length !== 16 + count * 8) tell('The clusters are not as many as is said', `${head.data.length} for ${count}`);
  if (most > 0x03ffd7ff) tell('The numbers of shapes go too high', most);
  const clusters = Array.from({ length: Math.max(0, count) }, (_, i) => ({ drawing: u32(head.data, 16 + i * 8), used: u32(head.data, 20 + i * 8) }));
  if (clusters.some(({ used }) => used > 1024)) tell('A cluster has more than 1024 shapes');
  for (const one of group.children) if (one.type === ART.options || one.type === ART.lastOptions) options(one, tell);
  return { clusters, most, drawings: u32(head.data, 12), pictures: checkStore(child(group, ART.store), delay, tell) };
}

export interface ArtShape { readonly id: number; readonly flags: number; readonly kind: number; readonly isTop: boolean; readonly record: ArtRecord; readonly options: ReadonlyMap<number, number> }
export const FLAG = { group: 1, child: 2, patriarch: 4, deleted: 8, ole: 0x10, master: 0x20, anchor: 0x200, background: 0x400, kind: 0x800 } as const;
const PICTURES = [0x104, 0x186, 0x1c5]; // that of a picture, a fill and a line

export function checkDrawing(drawing: ArtRecord, group: ArtGroup, known: Set<number>, tell: Tell): readonly ArtShape[] {
  const head = child(drawing, ART.drawingHead), found: ArtShape[] = [];
  if (!head) { tell('A drawing has no head'); return found; }
  const read = (record: ArtRecord, isTop: boolean): void => {
    const shape = child(record, ART.shapeHead);
    if (!shape || shape.data.length !== 8) { tell('A shape has no head'); return; }
    const id = u32(shape.data), flags = u32(shape.data, 4), tables = record.children.filter(({ type }) => type === ART.options || type === ART.moreOptions || type === ART.lastOptions), own = new Map<number, number>();
    if (shape.version !== 2) tell('The head of a shape has another version than 2', shape.version);
    if (shape.instance > 202 && shape.instance !== 0xfff) tell('A shape is of a kind that there is not', shape.instance);
    for (const table of tables) for (const [name, value] of options(table, tell)) if (!own.has(name)) own.set(name, value);
    for (const name of PICTURES) if ((own.get(name) ?? 0) > group.pictures && group.pictures) tell('A shape uses a picture that is not in the store', `${own.get(name)} of ${group.pictures}`);
    if (known.has(id)) tell('Two shapes have the same number', id);
    known.add(id);
    const cluster = group.clusters[(id >>> 10) - 1];
    if (!cluster) tell('The number of a shape is in no cluster', id);
    else if (cluster.drawing !== head.instance) tell('The number of a shape is in the cluster of another drawing', `${id}: ${cluster.drawing} for ${head.instance}`);
    else if ((id & 1023) >= cluster.used) tell('The number of a shape is higher than its cluster has used', `${id & 1023} of ${cluster.used}`);
    if (id >= group.most) tell('The number of a shape is higher than the highest', `${id} of ${group.most}`);
    if (((flags & FLAG.group) !== 0) !== (child(record, ART.groupFrame) !== undefined)) tell('A group has no frame, or something else has one', id);
    if ((flags & FLAG.child) && !child(record, ART.childAnchor)) tell('A shape in a group does not say where it is', id);
    if ((flags & FLAG.child) && isTop) tell('A shape that is in no group says that it is in one', id);
    found.push({ id, flags, kind: shape.instance, isTop, record, options: own });
  };
  const walk = (container: ArtRecord, isTop: boolean): void => {
    const [first, ...others] = container.children;
    if (!first || first.type !== ART.shape) { tell('A group does not begin with the shape that it is'); return; }
    read(first, isTop);
    for (const one of others) if (one.type === ART.shape) read(one, false); else if (one.type === ART.shapes) walk(one, false); else if (one.type !== 0xf11d) tell('Something else than a shape is in a group', one.type.toString(16));
  };
  const outermost = child(drawing, ART.shapes);
  if (!outermost) tell('A drawing has no shapes');
  else {
    const [patriarch, ...tops] = outermost.children;
    if (patriarch?.type === ART.shape) read(patriarch, true);
    if (!patriarch || !((found[0]?.flags ?? 0) & FLAG.patriarch)) tell('A drawing does not begin with the shape around all others');
    for (const one of tops) if (one.type === ART.shape) read(one, true); else if (one.type === ART.shapes) walk(one, true); else tell('Something else than a shape is in a group', one.type.toString(16));
  }
  // The background, which stands outside, is not counted.
  const count = found.length;
  for (const one of drawing.children) if (one.type === ART.shape) read(one, true);
  if (u32(head.data) !== count) tell('A drawing has another number of shapes than it says', `${count} for ${u32(head.data)}`);
  return found;
}
