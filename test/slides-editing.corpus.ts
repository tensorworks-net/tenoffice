// Edits the PowerPoint files in the corpus at random: `./dev node test/slides-editing.corpus.ts [part of a path] [--every 10]
// [--steps 30] [--seed 1] [--write]`. Each file is read, put right with `repair` if it needs it, edited, and has to be valid after
// every command and the same as in the beginning when all is undone. With --write the edited presentation also goes through
// a file and has to come back the same. Says what went wrong, how often, and an example; and what files are like before.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import { applyAll } from '../src/core/document/op.ts';
import { Editor } from '../src/core/edit/index.ts';
import { equal } from '../src/core/equal.ts';
import { DocumentError } from '../src/core/error.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { repair, validate } from '../src/slides/edit/index.ts';
import { randomEdit, seedIds } from '../src/slides/edit/testing.ts';
import type { Presentation } from '../src/slides/model.ts';
import * as formats from '../src/slides/pptx/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice } from './dice.ts';

const { values, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { every: { type: 'string', default: '1' }, steps: { type: 'string', default: '30' }, seed: { type: 'string', default: '1' }, write: { type: 'boolean', default: false } },
});
const documents = (await corpus()).filter(({ format, path, copies = [] }) => format in formats && [path, ...copies].some((name) => name.includes(wanted))).filter((_, i) => i % Number(values.every) === 0);
const environment = { fonts: fixedFonts(), presets: await loadPresets() };

const counts = { files: 0, refused: 0, validAtFirst: 0, commands: 0, crashes: 0, invalid: 0, notUndone: 0, notWritten: 0, slow: 0 };
const problems = new Map<string, { count: number; example: string }>(), slowest: { name: string; time: number; path: string }[] = [];
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};
const general = (message: string): string => message.replace(/\{[^}]*\}|\d+(?:\.\d+)?/g, '#').slice(0, 160);

// Where two presentations differ, but for what a file cannot keep apart: parts of the unit it measures in, nothing said
// and nothing in it, the names of parts, and what is kept of a file that was not there before it was written. Shapes, plots
// and axes may be called something else, if they are so wherever they are meant.
const isEmpty = (blocks: unknown): boolean => !Array.isArray(blocks) || JSON.stringify(blocks).replace('{"type":"paragraph","props":{},"content":[]}', '') === '[]';
const NAMES = /\/(?:id|shape|plot|axes|shapes|start|end)(?:\/\d+|\/shape)?$/, PLAIN_TABLE = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';
function* differences(a: unknown, b: unknown, path = '', names = new Map<unknown, unknown>()): Generator<string> {
  if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1 / 12700) return;
  if (Object.is(a, b) || /\/(?:extra|parts|theme|media|name|image|drawn|looks)$/.test(path) || (path.endsWith('/table/style') && (a ?? PLAIN_TABLE) === (b ?? PLAIN_TABLE))) return;
  if (typeof a === 'string' && typeof b === 'string' && NAMES.test(path)) {
    if (!names.has(a)) names.set(a, b);
    if (names.get(a) === b) return;
  }
  if (path.endsWith('/text/blocks') && isEmpty(a) && isEmpty(b)) return;
  const [one, two] = [a ?? {}, b ?? {}];
  if (typeof one !== 'object' || typeof two !== 'object') { yield `${path}: ${JSON.stringify(a)?.slice(0, 80)} → ${JSON.stringify(b)?.slice(0, 80)}`; return; }
  for (const key of new Set([...Object.keys(one), ...Object.keys(two)])) {
    if (key === 'shapes' && 'content' in one) continue; // the pictures of diagrams are made anew
    // What a slide or a chart calls its parts is its own business.
    yield* differences((one as Record<string, unknown>)[key], (two as Record<string, unknown>)[key], `${path}/${key}`, key === 'chart' || /^\/slides$/.test(path) ? new Map() : names);
  }
}

let stopped = false;
process.on('SIGTERM', () => { stopped = true; });
for (const { path, format, sha256 } of documents) {
  await new Promise(setImmediate);
  if (stopped) break;
  counts.files++;
  let read: Presentation;
  const file = formats[format as keyof typeof formats];
  try { read = await file.read!(readFileSync(join(LAB, 'corpus', path))); } catch (error) {
    if (!(error instanceof DocumentError)) throw error;
    counts.refused++;
    continue;
  }
  const faults = [...validate(read)], roll = dice(Number(values.seed) * 1e6 + Number.parseInt(sha256.slice(0, 6), 16)), restore = seedIds(roll), done: string[] = [];
  if (!faults.length) counts.validAtFirst++;
  for (const fault of new Set(faults.map(general))) note(`as read: ${fault}`, path);
  const where = (): string => `${path}: ${done.slice(-12).join(' ')}`;
  try {
    const start = applyAll(read, repair(read)), left = [...validate(start)];
    for (const fault of new Set(left.map(general))) note(`repaired: ${fault}`, path);
    const editor = new Editor<Presentation>(start, { client: 1 }), known = new Set(left);
    for (let step = 0; step < Number(values.steps); step++) {
      const before = performance.now(), made = randomEdit(editor.document, roll, environment), time = performance.now() - before;
      if (!made) continue;
      counts.commands++;
      done.push(made.name);
      if (time > 300) { counts.slow++; slowest.push({ name: made.name, time, path }); }
      editor.apply(made.edit.ops);
      const wrong = [...validate(editor.document)].filter((fault) => !known.has(fault));
      if (wrong.length) { counts.invalid++; note(`after ${made.name}: ${general(wrong[0]!)}`, `${where()} | ${wrong[0]}`); break; }
    }
    if (values.write) {
      const { slides, sections } = editor.document, again = await file.read!(await file.write!(editor.document)), found = [...differences({ slides, sections }, { slides: again.slides, sections: again.sections })];
      if (found.length) counts.notWritten++;
      for (const [kind, one] of new Map(found.map((one) => [general(one), one]))) note(`written: ${kind}`, `${where()} | ${one}`);
    }
    while (editor.canUndo) editor.undo();
    // Files stay when what brought them is undone.
    if (!equal({ ...editor.document, media: {} }, { ...start, media: {} })) { counts.notUndone++; note(`undone: ${general(differences(start, editor.document).next().value ?? '')}`, where()); }
  } catch (error) {
    counts.crashes++;
    note(`${done.at(-1)}, then: ${String((error as Error).stack?.split('\n').slice(0, 5).join(' '))}`, where());
  } finally { restore(); }
}

console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 60)) console.log(`${count} × ${problem}\n    ${example}`);
for (const { name, time, path } of slowest.sort((a, b) => b.time - a.time).slice(0, 10)) console.log(`${Math.round(time)} ms ${name} ${path}`);
