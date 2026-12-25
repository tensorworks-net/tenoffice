// Scratch: what became of a file. Not to be kept.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as formats from '../src/word/docx/index.ts';
import { Package } from '../src/core/package/opc.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const [, , wanted = '', pattern = 'image'] = process.argv;
const { path, format } = (await corpus()).find(({ format, path }) => format in formats && path.includes(wanted))!;
const file = formats[format as keyof typeof formats], data = readFileSync(join(LAB, 'corpus', path));
const first = await file.read!(data, { onWarning: (w) => console.log('W', w) }), written = await file.write!(first), second = await file.read!(written, { onWarning: (w) => console.log('W2', w) });
console.log(path, '\nmedia', Object.keys(first.media), '→', Object.keys(second.media), 'kept', Object.keys((first.kept as { parts?: object } | undefined)?.parts ?? {}));
for (const [name, bytes] of [['old', data], ['new', written]] as const) {
  const p = await Package.read(bytes);
  console.log(name, p.names.join(' '));
  for (const part of p.names) if (/\.(xml|rels)$/.test(part)) {
    const text = new TextDecoder().decode(p.data(part));
    for (const match of text.matchAll(new RegExp(pattern, 'g'))) console.log(name, part, '…' + text.slice(Math.max(0, match.index - 130), match.index + 130).replace(/\s+/g, ' ') + '…');
  }
}
