// Whether what the commands of slides/edit do to a presentation is still there after saving: the counterpart of
// cells-kept.corpus.ts. Of each file one slide is taken, and one of our own beside it that has one of everything, so that every
// command finds something to do. Then one command at a time: what comes of it is saved, opened again, and its facts
// (slides-facts.ts) are compared with those before. What is lost without any command as well is not up to the command. Says by
// command what is gone or different, with the first files it happened in, and whether the format gave a warning.
//
//   ./dev node test/slides-kept.corpus.ts [part of a path] [--every 1] [--from 0] [--formats pptx,ppt,odp] [--as pptx,ppt,odp]
//     [--only insert,align] [--commands 12] [--seed 1] [--show 3] [--minutes 18]
//   --own: only our own slide, each command on it as often as --commands says. That is quick: ./dev node test/slides-kept.corpus.ts --own
//   --folder: the presentations in a folder instead of the corpus
//   --exact: each difference by itself, with its file and place, what was expected and what is there
//   --more: also of what is lost without a command, but became more by it
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import { applyAll } from '../src/core/document/op.ts';
import { DocumentError } from '../src/core/error.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { read, write } from '../src/slides/files.ts';
import { repair, removeSlides, selectSlides } from '../src/slides/edit/index.ts';
import { COMMAND_NAMES, oneOfEverything, randomEdit, seedIds } from '../src/slides/edit/testing.ts';
import type { PresentationFormat } from '../src/slides/files.ts';
import type { Presentation } from '../src/slides/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice } from './dice.ts';
import { differencesIn, factsOf, kindOf, type Difference } from './slides-facts.ts';

const { values, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true,
  options: {
    every: { type: 'string', default: '1' }, from: { type: 'string', default: '0' }, show: { type: 'string', default: '3' }, formats: { type: 'string', default: 'pptx,pptm,potx,ppsx,ppt,pps,odp' },
    as: { type: 'string', default: 'pptx,ppt,odp' }, only: { type: 'string', default: '' }, commands: { type: 'string' }, seed: { type: 'string', default: '1' }, minutes: { type: 'string', default: '18' },
    folder: { type: 'string', default: '' }, own: { type: 'boolean', default: false }, exact: { type: 'boolean', default: false }, more: { type: 'boolean', default: false },
  },
});
const environment = { fonts: fixedFonts(), presets: await loadPresets() };
const chosen = COMMAND_NAMES.filter((name) => !values.only || values.only.split(',').some((part) => (part.endsWith('.') ? name === part.slice(0, -1) : name.includes(part))));
const ways = values.as.split(',') as PresentationFormat[], end = performance.now() + Number(values.minutes) * 60_000;

// ---- what came of it ----

interface Count { count: number; readonly files: Set<string>; readonly example: string }
type Counts = Map<string, Count>;
const silent: Counts = new Map(), warned: Counts = new Map(), failed: Counts = new Map(), more: Counts = new Map(), before: Counts = new Map(), heard: Counts = new Map();
const tried = new Map<string, number>(), idle = new Map<string, number>(), lossless = new Map<string, number>();
const add = (to: Counts, what: string, file: string, example = ''): void => {
  const entry = to.get(what) ?? { count: 0, files: new Set<string>(), example };
  entry.count++;
  entry.files.add(file);
  to.set(what, entry);
};
const once = (to: Map<string, number>, key: string): void => void to.set(key, (to.get(key) ?? 0) + 1);
const brief = (value: unknown): string => (JSON.stringify(value) ?? 'nothing').slice(0, 200);
const shown = ({ place, expected, is }: Difference): string => `${place}: ${brief(expected)} → ${brief(is)}`;

// What a format says it cannot hold, by the part of a place that it is about.
const SAID: readonly (readonly [place: RegExp, said: RegExp])[] = [
  [/animations/, /animat|effect|media/i], [/transition/, /transition/i], [/comments/, /comment/i], [/chart/, /chart|series|axis|label/i], [/› (?:cells|rows|columns)/, /table|cell/i],
  [/sections/, /section/i], [/shows/, /show/i], [/depth|effects/, /effect|3-?D|shadow|glow|reflection|blur/i], [/plays/, /video|sound|media/i], [/says|shapes \(how|type/, /SmartArt|diagram|object|equation|ink/i], [/warp/, /WordArt|warp/i],
  [/fill|line|image/, /fill|gradient|pattern|picture|line/i], [/runs|bullet|start|first|tabs/, /text|font|letter|paragraph|bullet|equation/i], [/masters/, /layout|master|theme/i], [/notes/, /notes/i], [/link/i, /link/i],
];
const isSaid = (place: string, warnings: readonly string[]): string | undefined => {
  const about = SAID.find(([own]) => own.test(place))?.[1];
  return about && warnings.find((warning) => about.test(warning));
};

async function losses(document: Presentation, format: PresentationFormat): Promise<{ readonly found: readonly Difference[]; readonly warnings: readonly string[] }> {
  const isWhole = !format.endsWith('odp') && !format.endsWith('otp'), warnings: string[] = [], data = await write(document, format, { onWarning: ({ message }) => { warnings.push(message); } });
  return { found: [...differencesIn(factsOf(document, environment, isWhole), factsOf(await read(data, { name: `x.${format}` }), environment, isWhole))], warnings };
}
const countKinds = (found: readonly Difference[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const { place } of found) once(counts, kindOf(place));
  return counts;
};

let turn = 0, isStopped = false;
process.once('SIGTERM', () => { isStopped = true; });
async function check(start: Presentation, file: string, commands: number, seed: number): Promise<void> {
  const bases = new Map<PresentationFormat, { readonly lost: ReadonlyMap<string, number>; readonly heard: ReadonlySet<string> }>();
  for (const format of ways) {
    const { found, warnings } = await losses(start, format);
    bases.set(format, { lost: countKinds(found), heard: new Set(warnings) });
    for (const one of found) add(before, `${format}  ${kindOf(one.place)}`, file, shown(one));
  }
  for (let i = 0; i < commands && performance.now() < end && !isStopped; i++) {
    await setImmediate();                  // lets a signal in
    let name = chosen[turn++ % chosen.length]!;
    const roll = dice(seed * 1000 + i), restore = seedIds(roll);
    try {
      let document: Presentation | undefined;
      for (let attempt = 0; attempt < 6 && !document; attempt++) {
        const made = randomEdit(start, roll, environment, [name]);
        if (!made?.edit.ops.length) continue;
        document = applyAll(start, made.edit.ops);
        if (made.detail) name += `.${made.detail}`;
      }
      if (!document) { once(idle, name); continue; }
      once(tried, name);
      for (const format of ways) {
        const { found, warnings } = await losses(document, format), kinds = countKinds(found), { lost: base, heard: known } = bases.get(format)!;
        for (const warning of new Set(warnings)) add(heard, `${format}  ${warning.replace(/\d+/g, '#').slice(0, 160)}`, file, name);
        let isWhole = true;
        for (const one of found) {
          const kind = kindOf(one.place), had = base.get(kind) ?? 0;
          if (kinds.get(kind)! <= had) continue;
          if (had) { add(more, `${format}  ${name}: ${kind}`, file, shown(one)); continue; }
          isWhole = false;
          const warning = isSaid(one.place, warnings.filter((own) => !known.has(own)));
          if (values.exact) console.log(`${file}  ${format}  ${name}${warning ? `   (warned: ${warning.slice(0, 120)})` : ''}\n    ${shown(one)}`);
          add(warning ? warned : silent, `${format}  ${name}: ${kind}`, file, `${shown(one)}${warning ? `   (${warning.slice(0, 120)})` : ''}`);
        }
        if (isWhole) once(lossless, `${format} ${name}`);
      }
    } catch (error) {
      const { message, stack = '' } = error as Error;
      add(failed, `${name}: ${message.slice(0, 120)}`, file, stack.split('\n').slice(1, 6).join(' ').slice(0, 500));
    } finally { restore(); }
  }
}

// One slide of a file, that which has the most kinds of drawings, and ours after it.
function trimmed(document: Presentation): Presentation | undefined {
  const kinds = document.slides.map(({ shapes }) => new Set(shapes.map(({ type }) => type)).size), best = kinds.indexOf(Math.max(...kinds));
  if (best < 0) return undefined;
  const others = [...document.slides.keys()].filter((i) => i !== best), alone = others.length ? applyAll(document, removeSlides(document, selectSlides(...others)).ops) : document;
  const start = applyAll(alone, repair(alone));
  return oneOfEverything(start, environment);
}

// ---- running ----

const filesIn = (folder: string): Pick<Awaited<ReturnType<typeof corpus>>[number], 'path' | 'format' | 'sha256' | 'flags'>[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ parentPath, name }) => {
    const path = relative(folder, join(parentPath, name));
    return { path, format: extname(name).slice(1).toLowerCase(), sha256: createHash('sha256').update(path).digest('hex'), flags: [] };
  });

let files = 0, leftOut = 0;
if (values.own) {
  const restore = seedIds(dice(1)), start = oneOfEverything(undefined, environment);
  restore();
  for (let round = 0; round < Number(values.commands ?? 1); round++) await check(start, 'our own', chosen.length, Number(values.seed) + round);
  files++;
} else {
  const formats = values.formats.split(','), folder = values.folder || join(LAB, 'corpus'), documents = (values.folder ? filesIn(values.folder) : await corpus()).filter(({ path, format, flags }) => formats.includes(format) && path.includes(wanted) && !flags?.length).filter((_, i) => i % Number(values.every) === Number(values.from));
  for (const { path, format, sha256 } of documents) {
    if (isStopped || performance.now() > end) { console.log('It was stopped before the last file.'); break; }
    try {
      const document = await read(new Uint8Array(readFileSync(join(folder, path))), { name: path }), start = trimmed(document);
      if (!start) { leftOut++; continue; }
      files++;
      await check(start, path, Number(values.commands ?? 12), Number(values.seed) * 1e6 + Number.parseInt(sha256.slice(0, 6), 16));
    } catch (error) {
      if (error instanceof DocumentError) { leftOut++; continue; } // whether it opens is for others to check
      add(failed, `${format}: ${(error as Error).message.slice(0, 120)}`, path, ((error as Error).stack ?? '').split('\n').slice(1, 6).join(' ').slice(0, 500));
    }
  }
}

const list = (title: string, entries: Counts, most = 100): void => {
  if (!entries.size) return;
  console.log(`\n${title}`);
  for (const [what, { count, files: where, example }] of [...entries].sort(([, a], [, b]) => b.files.size - a.files.size || b.count - a.count).slice(0, most).sort(([a], [b]) => (a < b ? -1 : 1))) {
    console.log(`${values.own ? '' : `${String(where.size).padStart(5)} files, `}${count} × ${what}\n         ${example}${values.own ? '' : `\n         ${[...where].slice(0, Number(values.show)).join('\n         ')}`}`);
  }
};
const total = [...tried.values()].reduce((sum, count) => sum + count, 0);
console.log(`${files} files${leftOut ? `, ${leftOut} left out` : ''}, ${total} commands of ${tried.size} kinds. Everything was kept: ${ways.map((format) =>
  `${format} ${[...lossless].filter(([key]) => key.startsWith(`${format} `)).reduce((sum, [, count]) => sum + count, 0)}`).join(', ')}`);
if (idle.size) console.log(`Found nothing to do: ${[...idle].map(([name, count]) => `${name} ${count}`).join(', ')}`);
console.log(`Never tried: ${chosen.filter((name) => ![...tried.keys()].some((own) => own.split('.')[0] === name)).join(', ') || 'none'}`);
list('Gone or different, and nobody said so:', silent);
list('Gone or different, with a warning:', warned);
if (values.more) list('More of what is lost without a command too:', more);
list('Failed:', failed);
list('Different without any command:', before, 60);
list('All warnings:', heard, 40);
