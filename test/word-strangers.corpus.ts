// What strangers do to Word documents of the corpus that are shared: `./dev node test/word-strangers.corpus.ts [part of a path]
// [--every 10] [--times 30] [--each] [--seed 1] [--largest 200] [--formats docx,odt] [--last <file>]`. Each time some
// things in a file are exchanged for others, see strange.ts; with those that src/word/edit/fits.ts lets through, everything has
// to be laid out, written and put right without an error. With --each every property that any of the files has gets all that is
// extreme for it, three times. Says what went wrong, how often, and an example. The file `--last` has what is being tried,
// for when it never ends.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll, type Op } from '../src/core/document/op.ts';
import { Editor } from '../src/core/edit/index.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { editDocument, repair } from '../src/word/edit/index.ts';
import { read, WORD_FORMATS, type WordFormat } from '../src/word/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice } from './dice.ts';
import { extremeOps, Places, strangeOp } from './strange.ts';
import { troubleWith } from './word-bear.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  every: { type: 'string', default: '10' }, times: { type: 'string', default: '30' }, each: { type: 'boolean' }, seed: { type: 'string', default: '1' }, largest: { type: 'string', default: '200' }, formats: { type: 'string' }, last: { type: 'string' },
} });
const formats = values.formats?.split(',') as WordFormat[] | undefined, fonts = fixedFonts();
const files = (await corpus()).filter(({ format, path, size }) => (WORD_FORMATS as readonly string[]).includes(format) && path.includes(wanted) && size < Number(values.largest) * 1000)
  .filter((_, i) => i % Number(values.every) === 0);
const counts = { files: 0, 'not read': 0, 'troubled before': 0, tried: 0, taken: 0, trouble: 0 }, problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};

const TOGETHER = 16;                       // changes that are tried at once, and one by one only if something goes wrong
const tried = new Map<string, number>();
function* eachOnce(places: Places): Generator<Op> {
  let place = '', count = 0;
  for (const op of extremeOps(places)) {
    if (place !== (place = op.path.join('/'))) {
      const kind = op.path.filter((key) => typeof key === 'string').slice(-2).join('/');
      tried.set(kind, count = (tried.get(kind) ?? 0) + 1);
    }
    if (count <= 3) yield op;
  }
}

let isStopped = false;
process.on('SIGTERM', () => { isStopped = true; });

for (const { path, sha256 } of files) {
  await new Promise(setImmediate);
  if (isStopped) break;
  let document: WordDocument;
  try {
    document = await read(new Uint8Array(readFileSync(join(LAB, 'corpus', path))));
    document = applyAll(document, repair(document));
  } catch { counts['not read']++; continue; }
  counts.files++;
  if (await troubleWith(document, fonts, formats)) { counts['troubled before']++; continue; }
  const roll = dice(Number(values.seed) * 1e6 + Number.parseInt(sha256.slice(0, 6), 16)), places = new Places(document);
  // What a shared document becomes with these changes, and those that got through.
  const shared = (ops: readonly Op[]): { document: WordDocument; taken: readonly Op[] } => {
    const honest = editDocument(document, { client: 1 }), taken: Op[] = [];
    for (const [i, op] of ops.entries()) {
      const stranger = new Editor<WordDocument>(document, { client: i + 2 });
      try { stranger.apply([op]); } catch { continue; }
      if (!honest.merge(stranger.changes()).length) taken.push(op);
    }
    return { document: honest.document, taken };
  };
  const said = (ops: readonly Op[]): string => `${path}\n    ${ops.map((op) => JSON.stringify(op).slice(0, 500)).join('\n    ')}`;
  const attempt = async (ops: readonly Op[]): Promise<{ trouble?: string | undefined; taken: readonly Op[] }> => {
    await new Promise(setImmediate); // for the signal to stop
    if (values.last) writeFileSync(values.last, said(ops));
    const { document, taken } = shared(ops);
    return { trouble: taken.length ? await troubleWith(document, fonts, formats) : undefined, taken };
  };
  const all = values.each ? [...eachOnce(places)] : Array.from({ length: Number(values.times) }, () => strangeOp(places, roll));
  for (let from = 0; from < all.length && !isStopped; from += TOGETHER) {
    const ops = all.slice(from, from + TOGETHER), { trouble, taken } = await attempt(ops);
    counts.tried += ops.length;
    counts.taken += taken.length;
    if (!trouble) continue;
    let alone = 0;
    for (const op of taken) {
      const { trouble } = await attempt([op]);
      if (trouble) (alone++, note(trouble.replace(/\d{3,}/g, '#'), said([op])));
    }
    if (!alone) note(trouble.replace(/\d{3,}/g, '#'), said(taken));
    counts.trouble += Math.max(alone, 1);
  }
}
console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 80)) console.log(`${count} × ${problem}\n    ${example}`);
