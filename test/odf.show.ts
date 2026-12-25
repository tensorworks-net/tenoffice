// Shows what one OpenDocument file becomes when it is read, written and read again.
//   node test/odf.show.ts <file>                                                          what differs
//   node test/odf.show.ts <file> [--part content.xml] [--grep text] [--path body.blocks.3]    of the file written
import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { parseArgs } from 'node:util';
import type { Format, OfficeDocument } from '../src/core/document/document.ts';
import { readZip } from '../src/core/package/zip.ts';
import { differences } from './differences.ts';

const { values, positionals: [path = ''] } = parseArgs({ allowPositionals: true, options: { part: { type: 'string', default: 'content.xml' }, path: { type: 'string' }, grep: { type: 'string' }, around: { type: 'string', default: '300' }, before: { type: 'boolean' }, out: { type: 'string' } } });
const format = extname(path).slice(1), directory = /^f?od[tm]$|ott/.test(format) ? 'word/odt' : /s$/.test(format) ? 'sheets/ods' : 'slides/odp';
const own = ((await import(`../src/${directory}/index.ts`)) as Record<string, Format<OfficeDocument>>)[format]!, data = new Uint8Array(readFileSync(path)), document = await own.read!(data), written = await own.write!(document);
if (values.out) writeFileSync(values.out, written);
if (values.path) {
  const get = (from: unknown): unknown => values.path!.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], from);
  console.log(JSON.stringify(get(document), null, 1)?.slice(0, 5000), '\n≠\n', JSON.stringify(get(await own.read!(written)), null, 1)?.slice(0, 5000));
}
const textOf = (file: Uint8Array): string => (file[0] === 0x50 ? new TextDecoder().decode(readZip(file).get(values.part)?.read() ?? new Uint8Array()) : new TextDecoder().decode(file));
if (values.grep) {
  for (const [name, text] of [['before', textOf(data)], ['after', textOf(written)]] as const) {
    console.log(`--- ${name}`);
    [...text.matchAll(new RegExp(values.grep, 'g'))].slice(0, 6).forEach(({ index }) => console.log(`${text.slice(Math.max(0, index - 40), index + Number(values.around))}\n`));
  }
}
if (!values.path && !values.grep) for (const [, text] of [...differences(document, await own.read!(written))].slice(0, 40)) console.log(text);
