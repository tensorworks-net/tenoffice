// What strangers do to presentations of the corpus that are shared: `./dev node test/strangers.corpus.ts [part of a path]
// [--every 10] [--times 30] [--seed 1] [--largest 300] [--formats pptx,ppt,odp] [--out file] [--last file]`. Each time one thing somewhere in a file is exchanged for another,
// see strange.ts; if src/slides/edit/fits.ts lets it through, everything has to be painted, played, put right and written
// without an error. Says what went wrong, how often, and an example. `--random` for presentations made at random instead.
// `--each` tries what is extreme at every kind of place instead, one after the other.
// `--out` names a file for the report, `--last` one for what is being tried, for when that never ends.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { Editor } from '../src/core/edit/index.ts';
import { editPresentation } from '../src/slides/edit/index.ts';
import { randomEdit, randomPresentation, seedIds } from '../src/slides/edit/testing.ts';
import type { Presentation } from '../src/slides/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument } from '../tools/documents.ts';
import { dice, type Dice } from './dice.ts';
import { FORMATS, troubleWith } from './slides-bear.ts';
import { extremeOps, Places, strangeOp } from './strange.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  every: { type: 'string', default: '10' }, times: { type: 'string', default: '30' }, seed: { type: 'string', default: '1' }, largest: { type: 'string', default: '300' }, formats: { type: 'string', default: 'pptx,ppt,odp' }, random: { type: 'boolean' }, last: { type: 'string', default: '' }, out: { type: 'string', default: '' }, each: { type: 'boolean' },
} });
const counts = { files: 0, 'not read': 0, 'troubled before': 0, refused: 0, 'nobody would take': 0, taken: 0, trouble: 0 }, fonts = fixedFonts(), first = Number(values.seed);
const formats = values.formats.split(',').filter((one): one is keyof typeof FORMATS => Object.hasOwn(FORMATS, one));
const problems = new Map<string, { count: number; example: string }>();
let stopped = false;
process.on('SIGTERM', () => { stopped = true; });

async function* sources(): AsyncGenerator<{ readonly name: string; readonly roll: Dice; readonly start: () => Promise<Presentation> }> {
  if (values.random) for (let seed = first; !stopped && seed < first + 1e6; seed++) {
    const roll = dice(seed);
    yield { name: `--random --seed ${seed}`, roll, start: async () => {
      const editor = editPresentation(randomPresentation(roll), { client: 1 });
      for (let i = 0; i < 20; i++) { const made = randomEdit(editor.document, roll); if (made) editor.apply(made.edit.ops); }
      return editor.document;
    } };
  }
  const files = (await corpus()).filter(({ app, path, size }) => app === 'slides' && path.includes(wanted) && size < Number(values.largest) * 1000).filter((_, i) => i % Number(values.every) === 0);
  for (const { path, sha256 } of files) yield { name: path, roll: dice(first * 1e6 + Number.parseInt(sha256.slice(0, 6), 16)), start: async () => (await openDocument(new Uint8Array(readFileSync(join(LAB, 'corpus', path))), path)).document as Presentation };
}

for await (const { name, roll, start } of sources()) {
  await new Promise(setImmediate);
  if (stopped) break;
  const restore = seedIds(roll);
  try {
    let document: Presentation;
    try { document = editPresentation(await start(), { client: 1 }).document; } catch { counts['not read']++; continue; }
    counts.files++;
    if (await troubleWith(document, fonts, 3, 20_000, formats)) { counts['troubled before']++; continue; }
    const places = new Places(document);
    for (const op of values.each ? extremeOps(places) : Array.from({ length: Number(values.times) }, () => strangeOp(places, roll))) {
      await new Promise(setImmediate);
      if (stopped) break;
      const stranger = new Editor<Presentation>(document, { client: 2 }), honest = editPresentation(document, { client: 1 }), said = `${name}\n    ${JSON.stringify(op).slice(0, 500)}`;
      try { stranger.apply([op]); } catch { counts['nobody would take']++; continue; }
      if (honest.merge(stranger.changes()).length) { counts.refused++; continue; }
      counts.taken++;
      if (values.last) writeFileSync(values.last, `${name}\n${JSON.stringify(op).slice(0, 5000)}`);
      const trouble = await troubleWith(honest.document, fonts, 3, 4000, formats);
      if (!trouble) continue;
      counts.trouble++;
      const kind = trouble.replace(/^(merged|repaired): /, '').replace(/\d{3,}/g, '#'), known = problems.get(kind);
      if (known) known.count++; else problems.set(kind, { count: 1, example: said });
    }
  } finally { restore(); }
}
const report = [JSON.stringify(counts, null, 1), ...[...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 60).map(([problem, { count, example }]) => `${count} × ${problem}\n    ${example}`)].join('\n');
if (values.out) writeFileSync(values.out, `${report}\n`);
console.log(report);
