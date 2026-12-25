// Compares every Word document in the corpus with itself after some random edits, now and then with the next one, and those with
// tracked changes as they were with as they are: `./dev node test/word-compare.corpus.ts [part of a path] [--every <n>] [--steps
// <n>] [--seed <n>]`. Rejecting everything has to give the first, and accepting it the second.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll } from '../src/core/document/op.ts';
import { equal } from '../src/core/equal.ts';
import { select, textsIn } from '../src/core/text/edit/index.ts';
import { essence } from '../src/word/edit/compare/testing.ts';
import { COMMANDS } from '../src/word/edit/fuzzing.ts';
import { embeds } from '../src/core/text/text.ts';
import { compareDocuments } from '../src/word/edit/compare/index.ts';
import { acceptRevisions, rejectRevisions, repair, revisionsIn, validate } from '../src/word/edit/index.ts';
import { docx } from '../src/word/docx/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice, pick } from './dice.ts';

const { values: { every = '1', steps = '20', seed = '1' }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string' }, steps: { type: 'string' }, seed: { type: 'string' } } });
const documents = (await corpus()).filter(({ format, path }) => format === 'docx' && path.includes(wanted)).filter((_, index) => index % Number(every) === 0);

const HOME = select(['body'], 0), who = { author: 'A' }, names = Object.keys(COMMANDS);
const counts = { files: 0, refused: 0, compared: 0, emptier: 0, failed: 0 }, problems = new Map<string, { count: number; example: string }>(), slowest: { time: number; what: string }[] = [];
const note = (problem: string, example: string): void => {
  counts.failed++;
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
  if (counts.failed <= 20) console.log(`${problem}: ${example}`);
};
const plain = (document: WordDocument): WordDocument => {
  const sound = applyAll(document, repair(document));
  return applyAll(sound, acceptRevisions(sound, HOME).ops);
};
// Two tables with nothing between them, as files may have it, get a paragraph there once another one between them goes.
const inARow = (document: WordDocument): boolean => [...textsIn(document)].some(({ text: { blocks } }) => blocks.some((block, i) => block.type === 'table' && blocks[i + 1]?.type === 'table'));
const isHeld = (document: WordDocument): boolean => [...textsIn(document)].some(({ text }) => [...embeds(text)].some(({ embed }) => /^(control|raw|bookmark)/.test(embed.type)));
const withoutEmpty = (value: unknown): string => JSON.stringify(value).replaceAll(/\{"type":"paragraph","props":\{[^{}]*\}(?:,"mark":\{[^{}]*\})?,"content":\[\]\},?/g, '');
process.on('SIGTERM', () => { report(); process.exit(1); });

let last: { readonly path: string; readonly document: WordDocument } | undefined;
for (const [index, { path }] of documents.entries()) {
  await new Promise(setImmediate); // or no signal would ever get through
  counts.files++;
  let document: WordDocument, old: WordDocument | undefined;
  try {
    const read = await docx.read!(readFileSync(join(LAB, 'corpus', path))), sound = applyAll(read, repair(read));
    document = plain(sound);
    if (revisionsIn(sound).length) old = applyAll(sound, rejectRevisions(sound, HOME).ops);
  } catch { counts.refused++; continue; }
  const roll = dice(Number(seed) * 100_003 + index);
  compare(document, document, `${path} and itself`, 0);
  if (old) compare(old, document, `${path}, as it was and as it is`);
  compare(document, edited(document, roll), `${path}, edited`);
  if (last && roll(3) === 0) compare(last.document, document, `${last.path} and ${path}`);
  last = { path, document };
}
report();

function edited(document: WordDocument, roll: ReturnType<typeof dice>): WordDocument {
  let selection = HOME;
  try {
    for (let step = 0; step < Number(steps); step++) {
      const { ops, selection: after } = COMMANDS[step % 2 ? pick(roll, names) : 'anywhere']!(document, selection, roll);
      [document, selection] = [applyAll(document, ops), after];
    }
  } catch { /* told by test/word-editing.corpus.ts */ }
  return plain(document);
}

function compare(first: WordDocument, second: WordDocument, what: string, most = Infinity): void {
  counts.compared++;
  try {
    const start = performance.now(), { document } = compareDocuments(first, second, who);
    slowest.push({ time: performance.now() - start, what });
    slowest.sort((a, b) => b.time - a.time).splice(12);
    for (const { message } of validate(document)) note(message, what);
    if (revisionsIn(document).length > most) note('changes, but there are none', what);
    if (inARow(first) || inARow(second)) return;
    if (!equal(essence(plain(document)), essence(second))) note('accepted, it is not the second', what);
    const rejected = essence(applyAll(document, rejectRevisions(document, HOME).ops));
    if (equal(rejected, essence(first))) return;
    // Controls, unknown XML and bookmarks of the second stay, and where one needs a paragraph an empty one stays with it.
    if (isHeld(second) && withoutEmpty(rejected) === withoutEmpty(essence(first))) counts.emptier++;
    else note('rejected, it is not the first', what);
  } catch (error) {
    note(String((error as Error).stack?.split('\n').slice(0, 4).join(' ') ?? error), what);
  }
}

function report(): void {
  console.log(counts);
  for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 40)) console.log(`${count} × ${problem}\n    ${example}`);
  for (const { time, what } of slowest) console.log(`${Math.round(time)} ms: ${what}`);
}
