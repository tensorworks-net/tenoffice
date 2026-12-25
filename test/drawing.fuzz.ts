// Paints and hits the drawings of slides from the corpus, with numbers that no sensible file has put in at random: they
// have to give a scene in which everything has a place, soon and without an error.
//
//   ./dev long node test/drawing.fuzz.ts [how many slides] [first seed] [rounds for each]
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Drawing } from '../src/core/drawing/model.ts';
import { paintDrawings } from '../src/core/drawing/paint/drawing.ts';
import { hitTest, selectionHandles } from '../src/core/drawing/paint/hit.ts';
import { readSlides, type PlainSlide } from '../tools/drawing/slides.ts';
import { dice, pick, type Dice } from './dice.ts';

const [count = 100, first = 1, rounds = 20] = process.argv.slice(2).map(Number);
const SLOW = 1500; // milliseconds
const NUMBERS = [0, -0, 1, -1, 0.5, -0.5, 1e-9, 90, -90, 360, 1000, -1000, 1e6, -1e6, 1e9, -1e9, 1e15];

// A copy in which one number of `often` is another, and one object of ten times as many is gone from its list.
function spoiled<T>(value: T, roll: Dice, often: number): T {
  if (typeof value === 'number') return (roll(often) ? value : pick(roll, NUMBERS)) as T;
  if (Array.isArray(value)) return value.filter((member) => typeof member !== 'object' || Array.isArray(member) || value.length < 3 || roll(often * 10) > 0).map((member) => spoiled(member, roll, often)) as T;
  if (typeof value !== 'object' || value === null || value instanceof Uint8Array) return value;
  return Object.fromEntries(Object.entries(value).map(([name, member]) => [name, spoiled(member, roll, often)])) as T;
}

// Where in a scene a number is none.
function lost(value: unknown, path = ''): string | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? undefined : path;
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return undefined;
  for (const [name, member] of Object.entries(value)) {
    const found = lost(member, `${path}/${/^\d+$/.test(name) ? '*' : name}`);
    if (found !== undefined) return found;
  }
  return undefined;
}

const problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};

function tryOut(drawings: readonly Drawing[], { environment, width, height }: PlainSlide, example: string): void {
  const start = performance.now();
  try {
    const none = lost(paintDrawings(drawings, environment));
    if (none !== undefined) note(`no number at ${none.replace(/^(?:\/\*\/items)+/, '…')}`, example);
    hitTest(drawings, width / 2, height / 2, environment);
    for (const drawing of drawings) if (drawing.frame && lost(selectionHandles(drawing, drawing.frame, environment))) note('no number in the handles', example);
  } catch (error) {
    const { message, stack = '' } = error as Error;
    note(`${message.slice(0, 100)} ${/\/src\/[^)\n]*/.exec(stack)?.[0] ?? ''}`, example);
  }
  const took = performance.now() - start;
  if (took > SLOW) note('slow', `${example}: ${Math.round(took)} ms`);
}

const root = join(homedir(), 'tenoffice/corpus');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.p[po][tm]x$/i.test(name)).sort();
let painted = 0;
for (let seed = first; seed < first + count; seed++) {
  const roll = dice(seed), name = pick(roll, files);
  let slides: readonly PlainSlide[];
  try {
    slides = await readSlides(new Uint8Array(readFileSync(join(root, name))));
  } catch {
    continue; // not for here: damaged files
  }
  const slide = slides.length ? pick(roll, slides) : undefined;
  if (!slide?.drawings.length || slide.drawings.length > 200) continue;
  for (let round = 0; round < rounds; round++, painted++) tryOut(spoiled(slide.drawings, roll, pick(roll, [3, 10, 30, 100])), slide, `seed ${seed}, round ${round}: ${name}`);
}
console.log(`${painted} slides painted`);
for (const [problem, { count: times, example }] of [...problems].sort((a, b) => b[1].count - a[1].count)) console.log(`${times} × ${problem}\n    ${example}`);
process.exitCode = problems.size ? 1 : 0;
