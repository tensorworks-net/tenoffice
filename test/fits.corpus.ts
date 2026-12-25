// Whether all that is in the presentations of the corpus fits, as src/slides/edit/fits.ts has it, and all drawings of
// texts and workbooks: `./dev node test/fits.corpus.ts [part of a path] [--every 1]`. What does not fit would be refused if
// somebody put it into a document that is shared. Says for each place what is there, and in which file.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fitsAt } from '../src/core/document/schema.ts';
import { drawing } from '../src/core/drawing/edit/fits/index.ts';
import { isParagraph, isRichText } from '../src/core/text/text.ts';
import { fits } from '../src/slides/edit/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument } from '../tools/documents.ts';

const { values: { every }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' } } });
type Fits = (place: readonly string[], value: unknown) => boolean;
type Found = readonly [place: string, value: unknown];

function* parts(value: unknown): Generator<readonly [place: readonly string[], value: unknown]> {
  if (isRichText(value)) for (const block of value.blocks) {
    if (!isParagraph(block)) { yield [['*'], block]; continue; }
    for (const [key, one] of Object.entries(block.props)) yield [['paragraph', key], one];
    for (const { props, embed } of [...block.content, { props: block.mark ?? {}, embed: undefined }]) {
      for (const [key, one] of Object.entries(props)) yield [['props', key], one];
      if (embed) yield [['*'], embed];
    }
  } else if (Array.isArray(value)) for (const one of value) yield [['*'], one];
  else if (typeof value === 'object' && value !== null && !(value instanceof Uint8Array)) for (const [key, one] of Object.entries(value)) yield [[key], one];
}
// The innermost that do not fit.
function* misfits(check: Fits, place: readonly string[], value: unknown): Generator<Found> {
  if (check(place, value)) return;
  let isInside = false;
  for (const [key, one] of parts(value)) for (const found of misfits(check, [...place, ...key], one)) { isInside = true; yield found; }
  if (!isInside) yield [place.join('/').replace(/^(layouts|masters|themes|tableStyles|media|commentAuthors)\/[^/]*/, '$1/?'), value];
}
function* drawingsIn(value: unknown, depth = 0): Generator<unknown> {
  if (typeof value !== 'object' || value === null || value instanceof Uint8Array || depth > 200) return;
  if ('drawing' in value && typeof value.drawing === 'object') { yield value.drawing; return; }
  for (const one of Object.values(value)) yield* drawingsIn(one, depth + 1);
}

const counts = { files: 0, 'not read': 0, 'do not fit': 0 }, places = new Map<string, { count: number; example: string }>();
let stopped = false;
process.on('SIGTERM', () => { stopped = true; });
for (const { path } of (await corpus()).filter(({ path }, i) => path.includes(wanted) && i % Number(every) === 0)) {
  await new Promise(setImmediate);
  if (stopped) break;
  let found: Found[];
  try {
    const { app, document } = await openDocument(new Uint8Array(readFileSync(join(LAB, 'corpus', path))), path);
    found = app === 'slides' ? [...misfits(fits, [], document)] : [...drawingsIn(document)].flatMap((one) => [...misfits((place, value) => fitsAt(drawing, place, value), [], one)]);
  } catch { counts['not read']++; continue; }
  counts.files++;
  if (found.length) counts['do not fit']++;
  for (const [place, value] of found) {
    const known = places.get(place);
    if (known) known.count++;
    else places.set(place, { count: 1, example: `${JSON.stringify(value)?.slice(0, 240)}  ${path}` });
  }
}
console.log(counts);
for (const [place, { count, example }] of [...places].sort((a, b) => b[1].count - a[1].count).slice(0, 80)) console.log(`${count} × ${place}\n    ${example}`);
