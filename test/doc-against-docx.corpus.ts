// Compares what we read from a .doc with what we read from LibreOffice's conversion of it to .docx: `./dev node
// test/doc-against-docx.corpus.ts <directory of conversions> [part of a path] [--show] [--props]`. The conversions are
// named by the first twelve digits of the document's hash. Says how much of the text agrees, worst first.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { doc } from '../src/word/doc/index.ts';
import { docx } from '../src/word/docx/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
import { outline } from './word-outline.ts';

const { values: { show, props = false, most = '40' }, positionals: [conversions = '', wanted = ''] } = parseArgs({ allowPositionals: true, options: { show: { type: 'boolean' }, props: { type: 'boolean' }, most: { type: 'string' } } });

const lines = (document: WordDocument): string[] => outline(document, { props }).split('\n').filter((line) => line.trim());
// Without what the two say differently and mean the same: how headers are called, what a field is told about its format,
// links (a field in a .doc), and objects, which LibreOffice writes in a way that stays XML for us.
const words = (document: WordDocument): string[] => outline(document, { props: false })
  .replace(/^-- (header|footer)\d+$/gm, '').replace(/\\\* MERGEFORMAT/g, '').replace(/\[HYPERLINK [^:\]]*(:\/\/[^:\]]*)?: /g, '').replace(/<raw [^\n]*/g, '<object').replace(/<drawing object[^\n>]*>/g, '<object')
  .replace(/ -?\d+x-?\d+/g, '').match(/[\p{L}\p{N}]+|<\/?\w+/gu) ?? [];

// How many of the things in two lists are in both, whatever their order.
function shared(a: readonly string[], b: readonly string[]): number {
  const counts = new Map<string, number>();
  for (const item of a) counts.set(item, (counts.get(item) ?? 0) + 1);
  let both = 0;
  for (const item of b) {
    const left = counts.get(item) ?? 0;
    if (left) { both++; counts.set(item, left - 1); }
  }
  return both;
}

const found: { path: string; score: number; ours: number; theirs: number; missing: string; extra: string }[] = [];
let absent = 0, refused = 0;
for (const { path, format, sha256, password, copies = [] } of await corpus()) {
  if ((format !== 'doc' && format !== 'dot') || ![path, ...copies].some((name) => name.includes(wanted))) continue;
  const converted = join(conversions, `${sha256.slice(0, 12)}.docx`);
  if (!existsSync(converted)) { absent++; continue; }
  try {
    const ours = await doc.read!(readFileSync(join(LAB, 'corpus', path)), password === undefined ? {} : { password }), theirs = await docx.read!(readFileSync(converted), {});
    const [a, b] = [words(ours), words(theirs)], both = shared(a, b);
    const only = (own: readonly string[], other: readonly string[]): string => {
      const has = new Map<string, number>();
      for (const item of other) has.set(item, (has.get(item) ?? 0) + 1);
      return own.filter((item) => { const n = has.get(item) ?? 0; if (n) has.set(item, n - 1); return !n; }).slice(0, 14).join(' ');
    };
    found.push({ path, score: a.length + b.length ? 2 * both / (a.length + b.length) : 1, ours: a.length, theirs: b.length, missing: only(b, a), extra: only(a, b) });
    if (show) console.log(`==== ${path}\n---- ours\n${lines(ours).join('\n')}\n---- LibreOffice\n${lines(theirs).join('\n')}`);
  } catch (error) {
    if (!(error instanceof DocumentError)) console.log(path, String(error).slice(0, 200));
    refused++;
  }
}
found.sort((a, b) => a.score - b.score);
const share = (from: number): number => found.filter(({ score }) => score >= from).length;
console.log({ compared: found.length, absent, refused, same: share(1), nearly: share(0.98), most: share(0.9), bad: found.length - share(0.9) });
for (const { path, score, ours, theirs, missing, extra } of found.slice(0, Number(most))) if (score < 1) console.log(`${score.toFixed(3)} ours ${ours} theirs ${theirs} ${path}\n    missing: ${missing}\n    extra: ${extra}`);
