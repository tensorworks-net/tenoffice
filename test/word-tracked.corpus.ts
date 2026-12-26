// Whether tracked changes come to what they should in real documents. Does commands at random with tracking on, and after each
// of them: accepting all is the same as the command done without tracking where all before it was accepted, and rejecting all
// is what it was before the command. Counted by command is what does not hold: see `misrecorded`, which knows what cannot.
// Every command starts from the document with nothing recorded in it; with --on each goes on from where the last one ended,
// and what is accepted is compared only where the selection is not beside something deleted.
//
//   ./dev node test/word-tracked.corpus.ts [part of a path] [--files 300] [--steps 10] [--seed 1] [--only bold,drop] [--show 2]
//     [--largest 200] [--formats docx,doc,odt] [--on]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll, get } from '../src/core/document/op.ts';
import { mapSelection, piecesIn, textsIn, type TextSelection } from '../src/core/text/edit/index.ts';
import { textLength, type RichText } from '../src/core/text/text.ts';
import { acceptRevisions, rejectRevisions, repair, tracked } from '../src/word/edit/index.ts';
import { APART, COMMANDS, misrecorded } from '../src/word/edit/fuzzing.ts';
import { read } from '../src/word/index.ts';
import type { TableRow, WordDocument } from '../src/word/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice, pick } from './dice.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  files: { type: 'string', default: '300' }, steps: { type: 'string', default: '10' }, seed: { type: 'string', default: '1' }, only: { type: 'string', default: '' },
  show: { type: 'string', default: '2' }, largest: { type: 'string', default: '200' }, formats: { type: 'string', default: 'docx,doc,odt' }, on: { type: 'boolean' },
} });
const names = values.only ? values.only.split(',') : Object.keys(COMMANDS), who = { author: 'A', date: '2024-01-01T00:00:00Z' };
const HOME: TextSelection = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } };

// ---- all of them ----

type Outcome = 'done' | 'not recorded' | 'accepted' | 'rejected' | 'fails';
const table = new Map<string, Partial<Record<Outcome, number>>>(), examples = new Map<string, string[]>();
const count = (name: string, outcome: Outcome, example?: string): void => {
  const row = table.get(name) ?? {};
  row[outcome] = (row[outcome] ?? 0) + 1;
  table.set(name, row);
  if (example === undefined) return;
  const key = `${name}: ${outcome}`, known = examples.get(key) ?? [];
  if (known.length < Number(values.show)) examples.set(key, [...known, example]);
};
const settle = (document: WordDocument, how: typeof acceptRevisions): { readonly document: WordDocument; readonly move: (selection: TextSelection) => TextSelection } => {
  const { ops } = how(document, HOME);
  return { document: applyAll(document, ops), move: (selection) => mapSelection(selection, ops, document) };
};

// Beside text that is marked as deleted, or in a row that is, commands go by what is still seen there.
const isClear = (document: WordDocument, { anchor, focus }: TextSelection): boolean => [anchor, focus].every(({ path, offset }) =>
  path.every((key, i) => key !== 'cells' || !(get(document, path.slice(0, i)) as TableRow).props.deleted) && [...piecesIn(get(document, path) as RichText, offset - 1, offset + 1)].every(({ props }) => !props.deleted));

const formats = values.formats.split(','), all = (await corpus()).filter(({ format, path, size }) => formats.includes(format) && size < Number(values.largest) * 1000)
  .sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1)), every = Math.max(1, Math.floor(all.length / Number(values.files)));
let isStopped = false, files = 0;
process.on('SIGTERM', () => { isStopped = true; });
for (const [index, { path }] of all.filter((_, i) => i % every === 0).slice(0, Number(values.files)).entries()) {
  if (!path.includes(wanted)) continue;      // here, for the dice go by the place among all
  await new Promise(setImmediate);         // for the signal to stop
  if (isStopped) break;
  let document: WordDocument, selection = HOME;
  try { document = await read(readFileSync(join(LAB, 'corpus', path))); } catch { continue; }
  if ([...textsIn(document)].reduce((sum, { text }) => sum + textLength(text), 0) > 200_000) continue;
  document = applyAll(document, repair(document));
  files++;
  if (!values.on) ({ document } = settle(document, acceptRevisions));
  const roll = dice(Number(values.seed) * 100_003 + index);
  let accepted = settle(document, acceptRevisions), rejected = settle(document, rejectRevisions).document;
  for (let step = 0; step < Number(values.steps); step++) {
    ({ selection } = COMMANDS['anywhere']!(document, selection, roll));
    const name = pick(roll, names), again = roll(1e9), example = `${path}, seed ${values.seed}, step ${step}, at ${JSON.stringify([selection.anchor, selection.focus])}`;
    try {
      const edit = COMMANDS[name]!(document, selection, dice(again));
      if (!edit.ops.length) continue;
      count(name, 'done');
      const recorded = tracked(document, selection, edit, who);
      if (recorded === edit) count(name, 'not recorded');
      const after = applyAll(document, recorded.ops), nowAccepted = settle(after, acceptRevisions), nowRejected = settle(after, rejectRevisions).document;
      if (recorded !== edit) {
        const place = accepted.move(selection), meant = isClear(document, selection) && [place.anchor, place.focus].every(({ path }) => get(accepted.document, path)) ? applyAll(accepted.document, COMMANDS[name]!(accepted.document, place, dice(again)).ops) : undefined;
        const wrong = meant ? misrecorded(name, selection, { before: document, was: rejected, meant, accepted: nowAccepted.document, rejected: nowRejected }) : [];
        for (const what of wrong) count(name, what.startsWith('accepted') ? 'accepted' : 'rejected', `${example}\n      ${what}`);
      }
      if (!values.on) continue;
      [document, accepted, rejected] = [after, nowAccepted, nowRejected];
      ({ selection } = recorded);
    } catch (error) {
      count(name, 'fails', `${example}\n      ${String((error as Error).stack).split('\n').slice(0, 5).map((line) => line.trim().replace(/\(?file:.*repo\//, '')).join(' ')}`);
      break;
    }
  }
}
const columns: readonly Outcome[] = ['done', 'not recorded', 'accepted', 'rejected', 'fails'];
console.log(`${files} documents${isStopped ? ', stopped before the end' : ''}`);
console.log(`${''.padEnd(16)}${columns.map((name) => name.padStart(16)).join('')}`);
for (const [name, row] of [...table].sort(([a], [b]) => (a < b ? -1 : 1))) console.log(`${name.padEnd(16)}${columns.map((column) => String(row[column] ?? '').padStart(16)).join('')}`);
console.log(`Not looked at after rejecting: ${Object.entries(APART).map(([name, why]) => `${name} (${why})`).join(', ')}`);
for (const [what, some] of examples) console.log(`${what}\n    ${some.join('\n    ')}`);
