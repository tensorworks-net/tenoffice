// Edits every Word document in the corpus at random: `./dev node test/word-editing.corpus.ts [part of a path] [--every <n>]
// [--steps <n>] [--seed <n>]`. Says what is wrong with them before (src/word/edit/check.ts), which commands fail, leave a
// document that is none, are not undone or take long, and whether tracked changes come to the same when they are accepted.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll } from '../src/core/document/op.ts';
import { equal } from '../src/core/equal.ts';
import type { TextSelection } from '../src/core/text/edit/index.ts';
import { textLength } from '../src/core/text/text.ts';
import { acceptRevisions, copy, editDocument, paste, repair, tracked, validate, writeFragment } from '../src/word/edit/index.ts';
import { readFragment } from '../src/word/edit/clipboard/read.ts';
import { COMMANDS } from '../src/word/edit/fuzzing.ts';
import { createDocument } from '../src/word/create.ts';
import type { WordDocument } from '../src/word/model.ts';
import { docx } from '../src/word/docx/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice, pick } from './dice.ts';

const { values: { every = '1', steps = '25', seed = '1' }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string' }, steps: { type: 'string' }, seed: { type: 'string' } } });
const documents = (await corpus()).filter(({ format, path }) => format === 'docx' && path.includes(wanted)).filter((_, index) => index % Number(every) === 0);

const counts = { files: 0, refused: 0, odd: 0, commands: 0, failed: 0, slow: 0 }, problems = new Map<string, { count: number; example: string }>();
const slowest = new Map<string, { time: number; path: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};
const timed = <T>(name: string, path: string, action: () => T): T => {
  const start = performance.now(), result = action(), time = performance.now() - start;
  if (time > (slowest.get(name)?.time ?? 0)) slowest.set(name, { time, path });
  if (time > 500) counts.slow++;
  return result;
};
const failure = (error: unknown): string => String((error as Error).stack?.split('\n').slice(0, 4).join(' ') ?? error);
process.on('SIGTERM', () => { report(); process.exit(1); });

const names = Object.keys(COMMANDS), who = { author: 'A', date: '2024-01-01T00:00:00Z' }, start: TextSelection = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } };

for (const [index, { path }] of documents.entries()) {
  await new Promise(setImmediate); // or no signal would ever get through
  counts.files++;
  let document: WordDocument;
  try { document = await docx.read!(readFileSync(join(LAB, 'corpus', path))); } catch { counts.refused++; continue; }
  const odd = timed('validate', path, () => validate(document));
  if (odd.length) counts.odd++;
  for (const message of new Set(odd.map(({ message }) => message))) note(`as read: ${message}`, path);
  try {
    document = applyAll(document, timed('repair', path, () => repair(document)));
    for (const { message } of validate(document)) note(`not mended: ${message}`, path);
    edit(document, path, index);
    carry(document, path);
  } catch (error) { counts.failed++; note(failure(error), path); }
}
report();

// Everything copied, through the clipboard, into a new document.
function carry(document: WordDocument, path: string): void {
  const all: TextSelection = { ...start, focus: { path: ['body'], offset: textLength(document.body) } }, part = timed('copy', path, () => copy(document, all));
  if (!part) return;
  const again = readFragment(writeFragment(part));
  if (!again) return note('a copy that cannot be read', path);
  const into = createDocument('x'), after = timed('paste', path, () => applyAll(into, paste(into, start, again, 'keepLook').ops));
  for (const { message } of validate(after)) note(`pasted: ${message}`, path);
}

function edit(document: WordDocument, path: string, index: number): void {
  const roll = dice(Number(seed) * 100_003 + index), editor = editDocument(document, { joinWithin: -1 });
  editor.selection = start;
  for (let step = 0; step < Number(steps); step++) {
    const name = step % 2 ? pick(roll, names) : 'anywhere', before = editor.document, selection = editor.selection!;
    counts.commands++;
    try {
      const done = timed(name, path, () => COMMANDS[name]!(before, selection, roll)), after = timed('apply', path, () => applyAll(before, done.ops));
      const wrong = timed('validate', path, () => validate(after));
      if (wrong.length) { counts.failed++; note(`${name} gives ${wrong[0]!.message}`, `${path}, step ${step}`); }
      const recorded = timed('track', path, () => tracked(before, selection, done, who)), kept = applyAll(before, recorded.ops);
      if (validate(kept).length) { counts.failed++; note(`${name}, tracked, gives ${validate(kept)[0]!.message}`, `${path}, step ${step}`); }
      timed('accept', path, () => acceptRevisions(kept, recorded.selection));
      timed('commit', path, () => editor.apply(done.ops, { selection: done.selection }));
    } catch (error) {
      counts.failed++;
      note(`${name}: ${failure(error)}`, `${path}, step ${step}`);
      break;
    }
  }
  while (editor.canUndo) editor.undo();
  if (!equal({ ...editor.document, media: document.media }, document)) { // files stay, for others may use them by now
    counts.failed++;
    note('not undone', path);
  }
}

function report(): void {
  console.log(counts);
  for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 40)) console.log(`${count} × ${problem}\n    ${example}`);
  for (const [name, { time, path }] of [...slowest].sort((a, b) => b[1].time - a[1].time).slice(0, 12)) console.log(`${Math.round(time)} ms ${name}: ${path}`);
}
