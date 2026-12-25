// Two people edit PowerPoint files of the corpus at the same time, at random: `./dev node test/slides-together.corpus.ts [part
// of a path] [--every 10] [--rounds 5] [--seed 1] [--having chart,table,group,diagram] [--keep 12]`. Each round both make some
// changes, half of them to charts, tables, groups and SmartArt, and then get those of the other: both must have the same,
// which `repair` makes valid. In the end it is written and read, has to say the same, and has to look the same: the slides
// are painted from both and compared. Of those that differ most, and of some others, there are pictures in
// ~/tenoffice/tmp/slides-editing/together: as the file was, as it was edited, as it was read again.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { encodePng } from '../src/core/image/png.ts';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import { everyDrawing } from '../src/core/drawing/edit/index.ts';
import { applyAll } from '../src/core/document/op.ts';
import { Editor } from '../src/core/edit/index.ts';
import { equal } from '../src/core/equal.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { fits, repair, validate } from '../src/slides/edit/index.ts';
import { COMMAND_NAMES, randomEdit, seedIds } from '../src/slides/edit/testing.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import type { Presentation } from '../src/slides/model.ts';
import * as formats from '../src/slides/pptx/index.ts';
import { layOut, painted, picturesOf } from '../tools/compare/ours.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice, type Dice } from './dice.ts';
import { differences, general } from './slides-differ.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  every: { type: 'string', default: '10' }, rounds: { type: 'string', default: '5' }, seed: { type: 'string', default: '1' }, having: { type: 'string', default: 'chart,table,group,diagram' }, keep: { type: 'string', default: '12' },
} });
const documents = (await corpus()).filter(({ format, path, copies = [] }) => format in formats && [path, ...copies].some((name) => name.includes(wanted))).filter((_, i) => i % Number(values.every) === 0);
const environment = { fonts: fixedFonts(), presets: await loadPresets() }, having = new Set(values.having.split(','));
const OBJECTS = COMMAND_NAMES.filter((name) => /chart|diagram|group|table|row|column|cell/i.test(name)), MOST_SLIDES = 12, DPI = 48;

const target = join(homedir(), 'tenoffice/tmp/slides-editing/together');
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

const counts = { files: 0, 'without these': 0, 'not read': 0, commands: 0, crashes: 0, apart: 0, invalid: 0, 'written differently': 0, 'slides painted': 0, 'looking different': 0 };
const problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => { const known = problems.get(problem); if (known) known.count++; else problems.set(problem, { count: 1, example }); };

type Picture = ReturnType<typeof painted>;
interface Look { readonly name: string; readonly differs: number; readonly pictures: readonly (Picture | undefined)[] }
const looks: Look[] = [];

// Hidden slides have no page.
// SmartArt laid out from what it says: the drawing of it that a file holds is made for the fonts of Office, which are not here.
const anew = (drawing: Drawing): Drawing => (drawing.type === 'group' ? { ...drawing, children: drawing.children.map(anew) }
  : drawing.type === 'diagram' && drawing.drawn ? { ...drawing, drawn: { ...drawing.drawn, content: '' } } : drawing);
async function paint({ slides, ...rest }: Presentation, isAnew = false): Promise<Map<string, Picture>> {
  const document: Presentation = { ...rest, slides: slides.map(({ hidden: _, ...slide }) => (isAnew ? { ...slide, shapes: slide.shapes.map(anew) } : slide)) };
  const opened = { app: 'slides', format: 'pptx', document, warnings: [] } as Parameters<typeof layOut>[0], pages = await layOut(opened, MOST_SLIDES), images = await picturesOf(opened, pages);
  return new Map(pages.map((page, i) => [document.slides[i]!.id, painted(page, images, DPI)]));
}
// The share of the points that anybody would see to be others.
function share(a: Picture | undefined, b: Picture | undefined): number {
  if (!a || !b || a.width !== b.width || a.height !== b.height) return 1;
  let count = 0;
  for (let i = 0; i < a.data.length; i += 4) if (Math.max(Math.abs(a.data[i]! - b.data[i]!), Math.abs(a.data[i + 1]! - b.data[i + 1]!), Math.abs(a.data[i + 2]! - b.data[i + 2]!)) > 60) count++;
  return count / (a.data.length / 4);
}
function beside(pictures: readonly (Picture | undefined)[]): Uint8Array {
  const first = pictures.find((one) => one)!, gap = 6, width = pictures.length * (first.width + gap), height = Math.max(...pictures.map((one) => one?.height ?? 0)), data = new Uint8Array(width * height * 4).fill(136);
  for (const [i, one] of pictures.entries()) if (one) for (let y = 0; y < one.height; y++) data.set(one.data.subarray(y * one.width * 4, (y + 1) * one.width * 4).slice(0, first.width * 4), (y * width + i * (first.width + gap)) * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return encodePng({ width, height, data });
}

function edited(start: Presentation, roll: Dice, done: string[]): Presentation | undefined {
  const [a, b] = [1, 2].map((client) => new Editor<Presentation>(start, { client, fits })) as [Editor<Presentation>, Editor<Presentation>];
  const meet = (): void => { a.merge(b.changes(a.version)); b.merge(a.changes(b.version)); };
  for (let round = 0; round < Number(values.rounds); round++) {
    for (const [who, editor] of [a, b].entries()) for (let i = 1 + roll(5); i > 0; i--) {
      const made = randomEdit(editor.document, roll, environment, roll(2) ? OBJECTS : undefined);
      if (!made) continue;
      counts.commands++;
      done.push(`${who}:${made.name}`);
      editor.apply(made.edit.ops);
    }
    meet();
    done.push('|');
    if (!equal(a.document, b.document)) { counts.apart++; note(`apart: ${general([...differences(a.document, b.document)][0] ?? '')}`, done.join(' ')); return undefined; }
    a.apply(repair(a.document));
    meet();
    const [wrong] = validate(a.document);
    if (wrong) { counts.invalid++; note(`invalid: ${general(wrong)}`, done.slice(-20).join(' ')); return undefined; }
  }
  return a.document;
}

let stopped = false;
process.on('SIGTERM', () => { stopped = true; });
for (const { path, format, sha256 } of documents) {
  await new Promise(setImmediate);
  if (stopped) break;
  const file = formats[format as keyof typeof formats], data = readFileSync(join(LAB, 'corpus', path)), roll = dice(Number(values.seed) * 1e6 + Number.parseInt(sha256.slice(0, 6), 16)), done: string[] = [];
  let read: Presentation;
  try { read = await file.read!(data); } catch { counts['not read']++; continue; }
  if (!read.slides.some(({ shapes }) => [...everyDrawing(shapes)].some(({ type }) => having.has(type)))) { counts['without these']++; continue; }
  counts.files++;
  const restore = seedIds(roll);
  try {
    const start = applyAll(read, repair(read)), end = edited(start, roll, done);
    if (!end) continue;
    const again = await file.read!(await file.write!(end)), { slides, sections } = end, found = [...differences({ slides, sections }, { slides: again.slides, sections: again.sections })];
    if (process.env.SHOW) console.log(done.join(" "));
    if (found.length) counts['written differently']++;
    for (const [kind, one] of new Map(found.map((one) => [general(one), one]))) note(`written: ${kind}`, `${path} | ${one} | ${done.join(' ')}`);
    const [before, now, then] = [await paint(start), await paint(end, true), await paint(again, true)], names = [...then.values()];
    for (const [i, { id }] of end.slides.slice(0, MOST_SLIDES).entries()) {
      const differs = share(now.get(id), names[i]);
      counts['slides painted']++;
      if (differs > 0.002) { counts['looking different']++; note('looks different when read again', `${path} slide ${i + 1}: ${(differs * 100).toFixed(1)} %`); }
      looks.push({ name: `${basename(path)}-${i + 1}`, differs, pictures: [before.get(id), now.get(id), names[i]] });
    }
    // Only what may be shown is kept.
    looks.sort((one, two) => two.differs - one.differs);
    const keep = Number(values.keep);
    if (looks.length > 4 * keep) looks.splice(keep, looks.length - 2 * keep);
  } catch (error) {
    counts.crashes++;
    note(`crash: ${String((error as Error).stack?.split('\n').slice(0, 5).join(' ')).slice(0, 500)}`, `${path}: ${done.slice(-20).join(' ')}`);
  } finally { restore(); }
}

console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 60)) console.log(`${count} × ${problem}\n    ${example}`);
const shown = [...looks.slice(0, Number(values.keep)), ...looks.slice(Number(values.keep)).filter((_, i, rest) => i % Math.max(1, Math.floor(rest.length / Number(values.keep))) === 0)];
for (const [i, { name, differs, pictures }] of shown.entries()) if (pictures.some((one) => one)) {
  const to = join(target, `${String(i).padStart(2, '0')}.png`);
  writeFileSync(to, beside(pictures));
  console.log(`${to}  ${name}  ${(differs * 100).toFixed(2)} %`);
}
