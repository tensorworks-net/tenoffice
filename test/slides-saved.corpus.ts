// Whether other programs still open what has been edited here. Takes real presentations, does ten commands at random to each,
// saves them as .pptx, .ppt and .odp, has them checked by the schemas and by the rules that PowerPoint and LibreOffice go by
// (pptx.validate.py, pptx.rules.py, strict/ppt.ts, odf.validate.py), and has LibreOffice open them and say what it finds in them.
// The same is done with the files saved without a change: only what is worse in the edited one comes from editing. The rules
// of PowerPoint are never to be broken.
//
//   ./dev node test/slides-saved.corpus.ts [part of a path] [--files 200] [--steps 10] [--seed 1] [--as pptx,ppt,odp] [--formats …]
//     [--only a part of a path, to repeat what a run did with that file] [--folder a folder instead of the corpus] [--show 3] [--keep (the files something was wrong with)] [--largest 700]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { constants, homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll } from '../src/core/document/op.ts';
import { withEditedCharts } from '../src/core/drawing/object-charts.ts';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import { DocumentError } from '../src/core/error.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { isParagraph, type RichText } from '../src/core/text/text.ts';
import { repair } from '../src/slides/edit/index.ts';
import { randomEdit, seedIds } from '../src/slides/edit/testing.ts';
import { read, write, type PresentationFormat } from '../src/slides/files.ts';
import type { Presentation } from '../src/slides/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice } from './dice.ts';
import { filesIn } from './folder.ts';
import { strictFile } from './strict/ppt.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  files: { type: 'string', default: '200' }, steps: { type: 'string', default: '10' }, seed: { type: 'string', default: '1' }, as: { type: 'string', default: 'pptx,ppt,odp' },
  formats: { type: 'string', default: 'pptx,ppt,odp' }, folder: { type: 'string' }, only: { type: 'string', default: '' }, show: { type: 'string', default: '3' }, keep: { type: 'boolean' }, largest: { type: 'string', default: '700' },
} });
const KINDS = ['plain', 'edited'] as const, environment = { fonts: fixedFonts(), presets: await loadPresets() }, ways = values.as.split(',') as PresentationFormat[];

// ---- the files, hundreds of megabytes of them ----

const TMP = join(LAB, 'tmp'), OURS = /^slides-saved-(\d+)-/, failed = new Set<string>();
const isRunning = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
mkdirSync(TMP, { recursive: true });
for (const old of readdirSync(TMP)) if (OURS.test(old) && !isRunning(Number(OURS.exec(old)![1]))) rmSync(join(TMP, old), { recursive: true, force: true }); // of a run that was killed
const work = mkdtempSync(join(TMP, `slides-saved-${process.pid}-`)), kept = work.replace('saved-', 'saved-kept-'), at = (format: string, kind: string, ...file: string[]): string => join(work, `${format}-${kind}`, ...file);
// None stays but, with --keep, those that something was wrong with. As soon as a format is done, and however the run ends.
function tidy(format = ''): void {
  if (!existsSync(work)) return;
  for (const directory of readdirSync(work).filter((name) => name.startsWith(format))) {
    for (const file of readdirSync(join(work, directory))) if (!values.keep || !failed.has(file.slice(0, 12))) rmSync(join(work, directory, file), { recursive: true, force: true });
  }
  if (format) return;
  if (values.keep && failed.size) renameSync(work, kept);
  else rmSync(work, { recursive: true, force: true });
}
process.on('exit', () => { tidy(); });
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.once(signal, () => { process.exit(128 + constants.signals[signal]); });

// Not waited for by standing still, or a signal would not be heard. It ends with this.
const run = (command: string, options: readonly string[]): Promise<{ readonly stdout: string; readonly stderr: string }> => new Promise((resolve, reject) => {
  const child = spawn(command, options, { stdio: ['ignore', 'pipe', 'pipe'] }), said = { stdout: '', stderr: '' }, stop = (): void => { child.kill(); };
  process.once('exit', stop);
  for (const stream of ['stdout', 'stderr'] as const) child[stream].setEncoding('utf8').on('data', (text: string) => { said[stream] += text; });
  child.on('error', reject).on('close', () => { process.off('exit', stop); resolve(said); });
});
const hasOffice = !spawnSync('soffice', ['--version']).error;
if (!hasOffice) console.log('LibreOffice is not here: nothing is said about what it makes of them.');

const problems = new Map<string, { count: number; readonly examples: string[] }>();
const note = (problem: string, example: string, id?: string): void => {
  if (id !== undefined) failed.add(id);
  const known = problems.get(problem) ?? { count: 0, examples: [] };
  known.count++;
  if (known.examples.length < Number(values.show)) known.examples.push(example.slice(0, 700));
  problems.set(problem, known);
};
const failure = (error: unknown): string => String((error as Error).stack?.split('\n').slice(0, 4).map((line) => line.trim().replace(/\(?file:.*repo\//, '')).join(' ') ?? error).slice(0, 400);

// ---- what is on the slides ----

// The words of each slide, in no order: programs have their shapes in other groups, and formulas in letters of their own.
function wordsOf({ slides }: Presentation): ReadonlyMap<string, number>[] {
  const said = ({ blocks }: RichText): string => blocks.filter(isParagraph).map(({ content }) => content.map(({ text }) => text ?? ' ').join('')).join(' ');
  const all = (given: Drawing): string[] => {
    const drawing = withEditedCharts(given);
    switch (drawing.type) {
      case 'shape': return drawing.text ? [said(drawing.text)] : [];
      case 'group': return drawing.children.flatMap(all);
      case 'table': return drawing.table.rows.flatMap(({ cells }) => cells.filter(({ merged }) => !merged).map(({ text }) => said(text)));
      default: return [];
    }
  };
  return slides.map(({ shapes }) => {
    const words = new Map<string, number>();
    for (const word of shapes.flatMap(all).join(' ').normalize('NFKC').split(/[^\p{L}\p{N}]+/u)) if (word) words.set(word, (words.get(word) ?? 0) + 1);
    return words;
  });
}
// What is missing on each slide, or how many slides there are if that is another number.
const missing = (expected: readonly ReadonlyMap<string, number>[], is: readonly ReadonlyMap<string, number>[]): string[] => (expected.length !== is.length ? [`${expected.length} slides, and there are ${is.length}`]
  : expected.flatMap((words, i) => [...words].filter(([word, count]) => (is[i]!.get(word) ?? 0) < count).map(([word]) => `${i + 1}: ${word}`)));

// ---- all of them ----

interface Saved { readonly path: string; readonly done: string; readonly words: Readonly<Record<(typeof KINDS)[number], readonly ReadonlyMap<string, number>[]>> }
const saved = new Map<string, Saved>(), counts: Record<string, number> = { files: 0, refused: 0, commands: 0 }, formats = values.formats.split(',');
const all = (values.folder ? filesIn(values.folder) : (await corpus()).filter(({ password, flags, size }) => password === undefined && !flags.includes('encrypted') && size < Number(values.largest) * 1000))
  .filter(({ path, format }) => formats.includes(format) && path.includes(wanted)).sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
const every = Math.max(1, all.length / Number(values.files));
for (const format of ways) for (const kind of KINDS) mkdirSync(at(format, kind), { recursive: true });
for (let index = 0; Math.floor(index * every) < all.length; index++) {
  const { path, sha256 } = all[Math.floor(index * every)]!, id = sha256.slice(0, 12), roll = dice(Number(values.seed) * 100_003 + index), done: string[] = [];
  if (!path.includes(values.only)) continue;
  const restore = seedIds(roll);
  try {
    const document = await read(new Uint8Array(readFileSync(join(values.folder ?? join(LAB, 'corpus'), path))), { name: path }), plain = applyAll(document, repair(document));
    let edited = plain;
    for (let tries = 0; done.length < Number(values.steps) && tries < Number(values.steps) * 4; tries++) {
      const made = randomEdit(edited, roll, environment);
      if (!made?.edit.ops.length) continue;
      edited = applyAll(edited, made.edit.ops);
      done.push(made.detail ? `${made.name}.${made.detail}` : made.name);
    }
    counts['files']!++;
    counts['commands']! += done.length;
    saved.set(id, { path, done: done.join(' '), words: { plain: wordsOf(plain), edited: wordsOf(edited) } });
    for (const format of ways) {
      const bad: string[][] = [];
      for (const [kind, one] of [['plain', plain], ['edited', edited]] as const) {
        const data = await write(one, format);
        writeFileSync(at(format, kind, `${id}.${format}`), data);
        if (format === 'ppt') bad.push(strictFile(data).map(({ rule }) => rule));
      }
      for (const rule of new Set(bad[1])) if (!bad[0]!.includes(rule)) note(`ppt: ${rule}`, `${path}: ${done.join(' ')}`, id);
    }
  } catch (error) {
    if (error instanceof DocumentError) { counts['refused']!++; continue; } // whether it opens is for others to check
    note(failure(error), `${path}: ${done.join(' ')}`, id);
  } finally { restore(); }
}

// How often each thing is said, `12 × what is wrong`, and where first.
const said = async (script: string, directory: string): Promise<Map<string, { readonly count: number; readonly example: string }>> => {
  const { stdout, stderr } = await run(join(homedir(), 'tenoffice/venv/bin/python'), ['-I', script, directory, ...(script.includes('odf') ? ['--worst', '80'] : [])]);
  if (!stdout) note(`${script} says nothing`, stderr.slice(-600));
  return new Map([...stdout.matchAll(/^ *(\d+) × (.*?)(?: {3}(\S.*)|\n {4}(.*))?$/gm)].map(([, count, what, beside, below]) => [what!, { count: Number(count), example: beside ?? below ?? '' }]));
};
const SCRIPTS: Readonly<Partial<Record<PresentationFormat, readonly string[]>>> = { pptx: ['test/pptx.validate.py', 'test/pptx.rules.py'], odp: ['test/odf.validate.py'] };
for (const format of ways) {
  for (const script of SCRIPTS[format] ?? []) {
    const [plain, edited] = [await said(script, at(format, 'plain')), await said(script, at(format, 'edited'))];
    for (const [problem, { count, example }] of edited) {
      const before = plain.get(problem)?.count ?? 0, file = saved.get(example.slice(0, 12));
      if (count > before || script.endsWith('rules.py')) note(`${format}: ${problem}${before ? ` (${before} without editing, now ${count})` : ''}`, `${count} files, as ${example} ${file?.path}: ${file?.done}`, example.slice(0, 12));
    }
  }
  if (!hasOffice) continue;
  for (const kind of KINDS) process.stderr.write((await run(process.execPath, ['test/xls.convert.ts', format, 'fodp', '--directory', at(format, kind)])).stderr);
  const open = async (kind: string, id: string): Promise<ReturnType<typeof wordsOf> | undefined> => {
    const file = join(work, `${format}-${kind}-fodp`, `${id}.fodp`);
    return existsSync(file) ? wordsOf(await read(new Uint8Array(readFileSync(file)), { name: file })) : undefined;
  };
  const seen: Record<string, number> = { 'opened by LibreOffice': 0, 'with all words': 0, 'as unedited': 0, 'with fewer': 0 };
  for (const [id, { path, words, done }] of saved) {
    try {
      const [plain, edited] = [await open('plain', id), await open('edited', id)];
      if (!edited) {
        note(`${format}: LibreOffice does not open it${plain ? '' : ', nor without editing'}`, `${id} ${path}: ${done}`, id);
        continue;
      }
      seen['opened by LibreOffice']!++;
      const lost = missing(words.edited, edited), before = new Set((plain ? missing(words.plain, plain) : []).map((one) => one.replace(/^\d+: /, ''))), newly = lost.filter((one) => !before.has(one.replace(/^\d+: /, '')));
      seen[!lost.length ? 'with all words' : !newly.length ? 'as unedited' : 'with fewer']!++;
      if (newly.length) note(`${format}: words are missing in LibreOffice`, `${id} ${path}: ${done}\n      ${newly.slice(0, 12).join(', ')}`, id);
    } catch (error) { note(`${format}, what LibreOffice made of it: ${failure(error)}`, path, id); }
  }
  console.log(format, seen);
  tidy(format);
}
console.log(counts);
for (const [problem, { count, examples }] of [...problems].sort((a, b) => b[1].count - a[1].count)) console.log(`${count} × ${problem}\n    ${examples.join('\n    ')}`);
if (values.keep && failed.size) console.log(`the ${failed.size} files that something is wrong with are in ${kept}`);
