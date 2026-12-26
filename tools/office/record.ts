// Makes the files in test/office of what check.ps1 -Record has left: what Word, Excel and PowerPoint saw in the examples, and how
// they saved them. The tests hold our reading and writing against these, on computers without Office. Who used Office, and in
// which folder, is taken out.
//
//   node tools/office/record.ts <directory with word.jsonl, saved/ …> [--most 130 (KB, of a saved file that is kept)]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readZip, writeZip } from '../../src/core/package/zip.ts';

const { values, positionals: [from] } = parseArgs({ allowPositionals: true, options: { most: { type: 'string', default: '130' } } });
if (!from) throw new Error('node tools/office/record.ts <directory>');
const HERE = join(import.meta.dirname, '../../test/office'), PREFIX = 'made-', NOBODY = 'Somebody';
for (const name of ['seen', 'saved']) mkdirSync(join(HERE, name), { recursive: true });

// ---- what was seen ----

interface Seen { readonly name: string; readonly opened: boolean; readonly error?: string; readonly [key: string]: unknown }
// What changes from one time to the next, or says nothing.
const LEFT_OUT = new Set(['name', 'opened', 'seconds', 'caption', 'mode', 'examples', 'refreshed']);
for (const app of ['word', 'excel', 'powerpoint']) {
  const source = join(from, `${app}.jsonl`), target = join(HERE, 'seen', `${app}.json`);
  if (!existsSync(source)) continue;
  const all = (existsSync(target) ? JSON.parse(readFileSync(target, 'utf8')) : {}) as Record<string, Record<string, unknown>>;
  for (const line of readFileSync(source, 'utf8').replaceAll('\uFEFF', '').split('\n').filter((text) => text.trim())) {
    const seen = JSON.parse(line) as Seen, [, name, format] = new RegExp(`^${PREFIX}(.*)\\.(\\w+)$`).exec(seen.name) ?? [];
    if (!name || !format) continue;
    if (!seen.opened || seen.error) throw new Error(`${seen.name} was not opened: ${seen.error}`);
    (all[name] ??= {})[format] = Object.fromEntries(Object.entries(seen).filter(([key]) => !LEFT_OUT.has(key)));
  }
  // One line for each file, so that changes can be read.
  const lines = Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, formats]) =>
    `${JSON.stringify(name)}: {\n${Object.entries(formats).map(([format, seen]) => `  ${JSON.stringify(format)}: ${JSON.stringify(seen)}`).join(',\n')}\n}`);
  writeFileSync(target, `{\n${lines.join(',\n')}\n}\n`);
}

// ---- what was saved ----

const saved = join(from, 'saved'), files = existsSync(saved) ? readdirSync(saved).filter((name) => name.startsWith(PREFIX)) : [];
const decoder = new TextDecoder(), encoder = new TextEncoder();
const isPackage = (data: Uint8Array): boolean => data[0] === 0x50 && data[1] === 0x4b;
const NAMES = /<(?:cp:lastModifiedBy|dc:creator|meta:initial-creator)>([^<]+)</g;
// Who that is stands in every package, also of examples that have an author of their own; in an .xls there is another name, that
// of the program's user. And Excel writes down the folder.
const people = new Set<string>(), folders = new Set<string>();
for (const name of files) {
  const data = readFileSync(join(saved, name));
  if (isPackage(data)) {
    const parts = readZip(data), read = (part: string): string => { const entry = parts.get(part); return entry ? decoder.decode(entry.read()) : ''; };
    for (const [, person] of read('docProps/core.xml').matchAll(/<cp:lastModifiedBy>([^<]+)</g)) people.add(person!);
    for (const [, folder] of read('xl/workbook.xml').matchAll(/<x15ac:absPath url="([^"]+)"/g)) folders.add(folder!);
  } else {
    const at = data.indexOf(Uint8Array.of(0x5c, 0, 0x70, 0)); // WriteAccess: its length, whether the letters are wide, and they
    if (name.endsWith('.xls') && at > 0) people.add(data.toString(data[at + 6] ? 'utf16le' : 'latin1', at + 7, at + 7 + data.readUInt16LE(at + 4) * (data[at + 6] ? 2 : 1)));
  }
}
for (const nobody of [NOBODY, '']) people.delete(nobody);
const secrets = [...people, ...folders].sort((a, b) => b.length - a.length);

// Of the same length, for records say how long they are.
const instead = (secret: string): string => NOBODY.repeat(Math.ceil(secret.length / NOBODY.length)).slice(0, secret.length);
function replaceBytes(data: Uint8Array, before: Uint8Array, after: Uint8Array): void {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.length);
  for (let at = bytes.indexOf(before); at >= 0; at = bytes.indexOf(before, at + before.length)) bytes.set(after, at);
}
function withoutPeople(data: Uint8Array): Uint8Array {
  if (isPackage(data)) {
    return writeZip([...readZip(data)].map(([name, entry]) => {
      const bytes = entry.read().slice();
      if (/\.(?:xml|rels|rdf)$/.test(name)) {
        const text = decoder.decode(bytes).replaceAll(NAMES, (all, person: string) => (people.has(person) ? all.replace(person, NOBODY) : all))
          .replaceAll(/<mc:AlternateContent[^>]*><mc:Choice Requires="x15"><x15ac:absPath.*?<\/mc:AlternateContent>/gs, '');
        return { name, data: encoder.encode([...people].reduce((rest, person) => rest.replaceAll(person, NOBODY), text)) };
      }
      for (const secret of secrets) replaceBytes(bytes, Buffer.from(secret, 'utf16le'), Buffer.from(instead(secret), 'utf16le'));
      return { name, data: bytes };
    }));
  }
  const bytes = data.slice();
  for (const secret of secrets) for (const encoding of ['latin1', 'utf16le'] as const) replaceBytes(bytes, Buffer.from(secret, encoding), Buffer.from(instead(secret), encoding));
  return bytes;
}
// Nothing may be left of them, however it is written.
function check(name: string, data: Uint8Array): void {
  const all = isPackage(data) ? [...readZip(data)].map(([part, entry]) => [part, entry.read()] as const) : [['', data] as const];
  for (const [part, bytes] of all) for (const secret of secrets) for (const encoding of ['utf8', 'utf16le'] as const) {
    if (Buffer.from(bytes).toString('latin1').toLowerCase().includes(Buffer.from(secret, encoding).toString('latin1').toLowerCase())) throw new Error(`${name} ${part} still says who made it, or where`);
  }
}

let kept = 0;
for (const name of files) {
  const data = withoutPeople(new Uint8Array(readFileSync(join(saved, name))));
  if (data.length > Number(values.most) * 1024) continue;
  check(name, data);
  writeFileSync(join(HERE, 'saved', name.slice(PREFIX.length)), data);
  kept++;
}
console.log(`${kept} of ${files.length} saved files are small enough to be kept; names and folders taken out: ${secrets.length}`);
