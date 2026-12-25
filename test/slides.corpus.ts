// Paints everything in the presentations of the corpus: `./dev node test/slides.corpus.ts [part of a path] [--every 10]`.
// Slides, layouts, masters and notes pages, then every slide's show, step by step, with its passage from the slide before; and
// it clicks here and there. Says what crashed, what took long and what came out as no number. Interrupted, it says what it has so far.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { get } from '../src/core/document/op.ts';
import { DocumentError } from '../src/core/error.ts';
import type { Scene } from '../src/core/paint/scene.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import type { TimeNode } from '../src/slides/model.ts';
import * as formats from '../src/slides/pptx/index.ts';
import { paintPassage, paintSlideAt, slideAt, stepsOf } from '../src/slides/animate/index.ts';
import {
  caretAt, hitTest, lineEdges, loadPainters, moveLine, offsetAt, paintLayout, paintMaster, paintNotes, paintSlide, sizeOfSheet, type PlacedPosition, type SlideEnvironment,
} from '../src/slides/layout/index.ts';
import { sheetOf, type Sheet } from '../src/slides/resolve/index.ts';
import { corpus } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { LAB } from '../tools/corpus/source.ts';

// In milliseconds. Many share the server, and what the clock says there is mostly waiting for them.
const processorTime = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

const { values: { every }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' } } });
const documents = (await corpus()).filter(({ format, path, copies = [] }) => format in formats && [path, ...copies].some((name) => name.includes(wanted))).filter((_, i) => i % Number(every) === 0);
const fonts = labFonts();

const counts = { files: 0, refused: 0, slides: 0, shown: 0, steps: 0, frames: 0, hits: 0 };
const problems = new Map<string, { count: number; example: string }>();
const slow: [milliseconds: number, what: string][] = [];
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};

// Runs it, and says how it went.
function attempt<T>(what: string, limit: number, run: () => T): T | undefined {
  const start = processorTime();
  try {
    return run();
  } catch (error) {
    note(String((error as Error).stack?.split('\n').slice(0, 4).join(' ')), what);
    return undefined;
  } finally {
    const time = processorTime() - start;
    if (time > limit) slow.push([time, what]);
  }
}

function isSound(scene: Scene): boolean {
  return !/(?<!\w)(null|NaN|Infinity)(?!\w)/.test(JSON.stringify(scene, (key, value: unknown) => (key === 'text' || key === 'source' || key === 'image' || key === 'link' || key === 'tag' ? undefined : value)));
}
const painted = (what: string, limit: number, run: () => Scene): void => {
  const scene = attempt(what, limit, run);
  if (scene && !isSound(scene)) note('something is no number', what);
};

let stopped = false;
process.on('SIGTERM', () => { stopped = true; });
for (const { path, format } of documents) {
  await new Promise(setImmediate);
  if (stopped) break;
  counts.files++;
  let presentation;
  try {
    presentation = await formats[format as keyof typeof formats].read!(readFileSync(join(LAB, 'corpus', path)));
  } catch (error) {
    if (!(error instanceof DocumentError)) note(String(error), path);
    counts.refused++;
    continue;
  }
  const all = presentation, environment: SlideEnvironment = { fonts, ...await loadPainters(all) };
  for (const id of Object.keys(all.masters)) painted(`${path} master ${id}`, 1000, () => paintMaster(all, id, environment));
  for (const id of Object.keys(all.layouts)) painted(`${path} layout ${id}`, 1000, () => paintLayout(all, id, environment));
  for (const [index, slide] of all.slides.entries()) {
    if (stopped) break;
    const what = `${path} slide ${index + 1}`;
    counts.slides++;
    painted(what, 1000, () => paintSlide(all, slide, environment));
    if (slide.notes) painted(`${what} notes`, 1000, () => paintNotes(all, slide, environment));
    attempt(`${what} clicks`, 500, () => {
      const sheet = sheetOf(all, slide), { width, height } = sizeOfSheet(sheet);
      for (let i = 0; i < 25; i++) {
        const hit = hitTest(sheet, ((i % 5) + 0.5) * width / 5, (Math.floor(i / 5) + 0.5) * height / 5, environment);
        if (!hit) continue;
        counts.hits++;
        const there = get(all, hit.path) as Drawing | undefined; // of a diagram one of the shapes that show it is hit
        if (there !== hit.drawing && there?.type !== 'diagram') note('a path that leads elsewhere', what);
        if (hit.text && !returns(sheet, hit.text, environment)) note('a click on a caret that leads elsewhere', `${what} ${JSON.stringify(hit.text)}`);
        if (hit.text && !moves(sheet, hit.text, environment)) note('a caret that is nowhere, or lines without end', `${what} ${JSON.stringify(hit.text)}`);
      }
    });
    if (slide.transition) painted(`${what} ${slide.transition.type}`, 500, () => paintPassage(all, all.slides[index - 1], slide, 0.3, environment));
    if (!slide.timing?.root) continue;
    counts.shown++;
    for (const { trigger, steps } of attempt(`${what} steps`, 100, () => stepsOf(all, slide)) ?? []) {
      for (const [step, { seconds }] of steps.entries()) {
        counts.steps++;
        for (const at of [0, seconds * 0.3, seconds * 0.8, seconds]) {
          counts.frames++;
          const moment = trigger === undefined ? [step, at] as const : [0, 0] as const, triggered = trigger === undefined ? undefined : { [trigger]: { step, seconds: at } };
          painted(`${what} step ${step} of ${trigger ?? 'the slide'} at ${at}`, 300, () => paintSlideAt(all, slide, ...moment, environment, triggered));
          if (step === steps.length - 1 && at === seconds) attempt(what, 300, () => {
            const { shapes } = slideAt(all, slide, ...moment, environment, triggered), coming = trigger === undefined ? onlyComing(slide.timing!.root!) : [];
            for (const { id } of slide.shapes) if (coming.includes(id) && shapes[id]?.visible === false) note('something that enters is not there in the end', `${what} shape ${id}`);
          });
        }
      }
    }
  }
}

// The shapes that effects make enter and nothing else happens to.
function onlyComing(root: TimeNode): string[] {
  const kinds = new Map<string, Set<string>>();
  const visit = (node: TimeNode, kind: string | undefined = node.preset?.class): void => {
    const shape = node.target?.shape;
    if (shape !== undefined) kinds.set(shape, (kinds.get(shape) ?? new Set()).add(kind ?? 'none'));
    for (const child of node.children ?? []) visit(child, child.preset?.class ?? kind);
    for (const follower of node.followers ?? []) visit(follower, 'after'); // hidden by the next click, say
  };
  visit(root);
  return [...kinds].filter(([, found]) => found.size === 1 && found.has('entr')).map(([shape]) => shape);
}

// Whether a click in the middle of a caret leads to where it stands. Beside letters of two sizes it may be the other side of the place.
function returns(sheet: Sheet, place: PlacedPosition, environment: SlideEnvironment): boolean {
  const middle = (at: PlacedPosition | undefined) => { const caret = at && caretAt(sheet, at, environment); return caret && [(caret.from[0] + caret.to[0]) / 2, (caret.from[1] + caret.to[1]) / 2] as const; };
  const here = middle(place), found = here && offsetAt(sheet, place.path, ...here, environment), there = middle(found);
  return !!here && !!there && (found!.offset === place.offset || Math.hypot(there[0] - here[0], there[1] - here[1]) < 1);
}

// Whether the caret is somewhere at a place in a text, and gets from there to the first and the last line.
function moves(sheet: Sheet, place: PlacedPosition, environment: SlideEnvironment): boolean {
  if (!caretAt(sheet, place, environment) || !lineEdges(sheet, place, environment)) return false;
  for (const direction of [1, -1] as const) {
    let at: ReturnType<typeof moveLine> = { ...place, x: 0 };
    for (let i = 0; at; at = moveLine(sheet, at, direction, environment, at.x)) if (i++ > 1000) return false;
  }
  return true;
}

console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 40)) console.log(`${count} × ${problem}\n    ${example}`);
console.log('slowest:');
for (const [time, what] of slow.sort((a, b) => b[0] - a[0]).slice(0, 30)) console.log(`  ${Math.round(time)} ms  ${what}`);
