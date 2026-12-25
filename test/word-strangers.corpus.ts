// What strangers may do to the Word documents in the corpus: `./dev node test/word-strangers.corpus.ts [part of a path]
// [--every <n>] [--times <n>] [--seed <n>] [--last <file>]`. Whatever an editor lets through (src/word/edit/fits.ts) can be laid
// out and written. `last` gets what is being tried, for when it never ends.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll, type Op } from '../src/core/document/op.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { repair } from '../src/word/edit/index.ts';
import { fits } from '../src/word/edit/fits.ts';
import { read as open, WORD_FORMATS, type WordFormat } from '../src/word/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice } from './dice.ts';
import { damage, misfits, partsOf, use } from './word-damage.ts';

const { values: { every = '1', times = '20', seed = '1', last, formats }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { every: { type: 'string' }, times: { type: 'string' }, seed: { type: 'string' }, last: { type: 'string' }, formats: { type: 'string' } },
});
const files = (await corpus()).filter(({ format, path }) => (WORD_FORMATS as readonly string[]).includes(format) && path.includes(wanted)).filter((_, i) => i % Number(every) === 0), fonts = fixedFonts();
const counts = { files: 0, refused: 0, taken: 0, failed: 0 }, problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};
const report = (): void => {
  console.log(counts);
  for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 60)) console.log(`${count} × ${problem}\n    ${example}`);
};
process.on('SIGTERM', () => { report(); process.exit(1); });

for (const [index, { path }] of files.entries()) {
  const data = readFileSync(join(LAB, 'corpus', path));
  if (data.length > 200_000) continue;
  let document;
  try {
    const read = await open(data);
    document = applyAll(read, repair(read));
    await use(document, fonts, formats?.split(',') as WordFormat[] | undefined);
  } catch (error) { // that is for others to find
    if (!counts.files) console.log(`not even as it is: ${path}: ${(error as Error).stack?.slice(0, 600)}`);
    continue;
  }
  counts.files++;
  for (const misfit of misfits(document)) note(`a real document is refused at ${misfit.split(': ')[0]!}`, `${path} ${misfit}`);
  const roll = dice(Number(seed) * 100_003 + index), parts = partsOf(document);
  for (let i = 0; i < Number(times); i++) {
    const op = damage(document, roll, parts);
    let isTaken = false;
    try { isTaken = isLetThrough(op); } catch { /* it is no text */ }
    if (!isTaken) { counts.refused++; continue; }
    if (last) writeFileSync(last, `${path} ${JSON.stringify(op).slice(0, 3000)}`);
    let after;
    try { after = applyAll(document, [op]); } catch { counts.refused++; continue; }
    counts.taken++;
    try { await use(after, fonts, formats?.split(',') as WordFormat[] | undefined); } catch (error) {
      counts.failed++;
      const cause = (error as Error).cause as Error | undefined, where = cause?.stack?.split('\n').filter((line) => line.startsWith('    at ')).slice(0, 3).map((line) => line.replace(/^.*repo\//, '').replace(/\)$/, '')).join(' < ') ?? '';
      const problem = `${(error as Error).message.slice(0, 120)}  ${where}`;
      note(problem, `${path} ${JSON.stringify(op).slice(0, 400)}`);
    }
  }
}
report();

function isLetThrough(op: Op): boolean {
  const place = op.path.map((key) => (typeof key === 'number' ? '*' : key));
  if ('set' in op) return op.set !== null && plain(op.set) && fits(place, op.set);
  if ('insert' in op) return (op.insert ?? []).every((value) => plain(value) && fits([...place, '*'], value));
  if (!('delta' in op)) return false;
  return op.delta.every((item) => {
    if ('insert' in item && typeof item.insert === 'object' && !(plain(item.insert) && typeof item.insert.type === 'string' && item.insert.type !== 'paragraph' && fits([...place, '*'], item.insert))) return false;
    return (['props', 'paragraph'] as const).every((kind) => Object.entries((item as Record<string, object>)[kind] ?? {}).every(([key, value]) => plain(value) && fits([...place, kind, key], 'insert' in item ? value : value ?? undefined)));
  });
}
// As the core asks it (core/edit/check.ts).
function plain(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((inner) => inner !== undefined && plain(inner));
  return typeof value !== 'object' || value === null || value instanceof Uint8Array || Object.values(value).every(plain);
}
