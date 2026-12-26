// Shows what is in a file of Pages, Numbers or Keynote, to find out what the numbers in it mean:
//
//   ./dev light node tools/iwa/show.ts <file or directory> --types          # how many objects there are of each type, with their fields
//   ./dev light node tools/iwa/show.ts <file> --id 1 [--depth 3]            # one object, with those that it refers to
//   ./dev light node tools/iwa/show.ts <file> --type 2001 [--most 5]        # all of one type
//   ./dev light node tools/iwa/show.ts <file> --files
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { IwaPackage } from '../../src/core/iwa/archive.ts';
import { Message, varint } from '../../src/core/iwa/message.ts';

const { values, positionals: [path = ''] } = parseArgs({ allowPositionals: true, options: {
  types: { type: 'boolean' }, files: { type: 'boolean' }, id: { type: 'string', multiple: true }, type: { type: 'string' }, depth: { type: 'string', default: '0' }, most: { type: 'string', default: '10' }, long: { type: 'string', default: '60' },
} });
const longest = Number(values.long);

const isText = (data: Uint8Array): boolean => { try { return data.length > 0 && !/[\0-\x03\x05-\x08\x0e-\x1f\x7f]/.test(new TextDecoder('utf-8', { fatal: true }).decode(data)); } catch { return false; } };
function isMessage(data: Uint8Array): boolean {
  for (let at = 0; at < data.length;) {
    const [key, from] = varint(data, at), kind = key & 7;
    if (from > data.length || key < 8 || key > 80000) return false;
    at = kind === 0 ? varint(data, from)[1] : kind === 1 ? from + 8 : kind === 5 ? from + 4 : kind === 2 ? varint(data, from).reduce((a, b) => a + b, 0) : Infinity;
    if (at > data.length) return false;
  }
  return data.length > 0;
}

const NAMED = new Set([401, 10000, 10001, 12009, 2001, 10024, 2021, 2022, 2023, 2024, 2025, 3015, 3016, 5020, 5022, 5024, 5026, 5028, 5030, 6003, 6004, 10010]); // styles: their name is enough, but where they are what was asked for

// Each field on a line of its own, but what is short together on one.
function show(file: IwaPackage, message: Message, depth: number, seen: ReadonlySet<number>): string[] {
  const lines: string[] = [], times = new Map<number, number>();
  for (const { field, kind, data } of message.raw()) {
    const time = (times.get(field) ?? 0) + 1;
    times.set(field, time);
    if (time > Number(values.most)) { if (time === Number(values.most) + 1) lines.push(`${field}: …`); continue; }
    lines.push(...valueOf(file, kind, data, depth, seen).map((line, i) => (i ? `  ${line}` : `${field}: ${line}`)));
  }
  return lines;
}
const together = (open: string, lines: readonly string[]): string[] => {
  const line = `${open}{ ${lines.join(', ')} }`;
  return line.length < 200 && !lines.some((each) => each.startsWith('  ')) ? [line] : [`${open}{`, ...lines];
};
function valueOf(file: IwaPackage, kind: number, data: Uint8Array, depth: number, seen: ReadonlySet<number>): string[] {
  const view = new DataView(data.buffer, data.byteOffset, data.length), short = (value: number): string => String(Number(value.toPrecision(7)));
  if (kind === 0) return [String(varint(data, 0)[0])];
  if (kind === 5) return [`${short(view.getFloat32(0, true))}f${view.getUint32(0, true) < 100000 && view.getUint32(0, true) ? ` (${view.getUint32(0, true)})` : ''}`];
  if (kind === 1) return [`${short(view.getFloat64(0, true))}d`];
  const inner = new Message(data), id = isMessage(data) && [...inner.fields].join() === '1' ? inner.number(1) : undefined, object = id === undefined ? undefined : file.objects.get(id);
  if (object && id !== undefined) {
    const [first, second] = [1, 2].map((field) => object.message.message(1)?.bytes(field)), name = [first, second].filter((each) => each?.length && isText(each)).map((each) => new TextDecoder().decode(each))[0], open = `-> ${id} (${object.type}${name ? ` ${name}` : ''}) `;
    return depth > 0 && !seen.has(id) && !NAMED.has(object.type) ? together(open, show(file, object.message, depth - 1, new Set([...seen, id]))) : [open];
  }
  if (!data.length) return ['{}'];
  if (isText(data) && !(isMessage(data) && data.length < 4)) return [`${JSON.stringify(new TextDecoder().decode(data).slice(0, longest))}${data.length > longest ? ` … ${data.length}` : ''}`];
  return isMessage(data) ? together('', show(file, inner, depth, seen)) : [`${data.length} bytes ${Buffer.from(data.subarray(0, 60)).toString('hex')}`];
}

const paths = (await stat(path)).isDirectory() ? (await readdir(path, { recursive: true })).filter((name) => /\.(?:pages|numbers|key)$/.test(name)).map((name) => join(path, name)) : [path], types = new Map<number, { count: number; files: Set<string>; fields: Map<number, number> }>();
for (const name of paths) {
  let file: IwaPackage;
  try { file = new IwaPackage(await readFile(name)); } catch (error) { console.log(`${name}: ${String(error)}`); continue; }
  if (values.files) console.log(`${name}: ${file.objects.size} objects; ${[...file.files].join(' ')}`);
  for (const { type, message } of file.objects.values()) {
    const known = types.get(type) ?? { count: 0, files: new Set(), fields: new Map() };
    types.set(type, known);
    known.count++;
    known.files.add(name);
    for (const field of message.fields) known.fields.set(field, (known.fields.get(field) ?? 0) + 1);
  }
  const wanted = [...(values.id ?? []).map(Number), ...(values.type ? [...file.ofType(Number(values.type))].slice(0, Number(values.most)).map(([id]) => id) : [])];
  for (const id of wanted) {
    const object = file.objects.get(id);
    console.log(`== ${id}: type ${object?.type}, in ${file.sourceOf(id)}`);
    if (object) for (const line of show(file, object.message, Number(values.depth), new Set([id]))) console.log(`  ${line}`);
  }
}
if (values.types) for (const [type, { count, files, fields }] of [...types].sort(([a], [b]) => a - b)) console.log(`${type}: ${count} in ${files.size}: ${[...fields].sort(([a], [b]) => a - b).map(([field, many]) => (many === count ? field : `${field}(${many})`)).join(' ')}`);
