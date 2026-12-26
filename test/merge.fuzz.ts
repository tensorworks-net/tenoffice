// Merges pairs of shapes at random, each of the five ways, and checks what must hold whatever the shapes are:
//   ./dev small node test/merge.fuzz.ts [pairs] [first seed]
//
// The shapes are Office's own, of any size, turned and mirrored, often with sides or corners in the same place, and outlines
// on a coarse grid. Places at random must be in what comes out exactly when the rule says so; areas must add up; merging again
// with one of the two must change nothing; and curves must stay few.
import { mergeOutlines, type Merging } from '../src/core/drawing/edit/merge/outlines.ts';
import { areaOf, lengthOf, randomOutline } from '../src/core/drawing/edit/merge/testing.ts';
import { distanceTo, flatten, isInside, subpaths, type Point } from '../src/core/drawing/geometry/path.ts';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import { PRESET_SHAPES } from '../src/core/drawing/geometry/preset-shapes.ts';
import { resolveGeometry } from '../src/core/drawing/geometry/shape.ts';
import { frameMatrix, transformPath } from '../src/core/drawing/geometry/transform.ts';
import type { PathData } from '../src/core/paint/scene.ts';
import { dice, pick, type Dice } from './dice.ts';

const pairs = Number(process.argv[2] ?? 1000), first = Number(process.argv[3] ?? 1), PLACES = 24;
const presets = await loadPresets(), names = Object.keys(PRESET_SHAPES);

type Area = readonly PathData[];
function randomArea(roll: Dice): { readonly name: string; readonly area: Area } {
  if (!roll(5)) return { name: 'outline', area: [randomOutline(() => roll(2 ** 30) / 2 ** 30)] };
  const name = pick(roll, names), size = (): number => (roll(3) ? 10 * (1 + roll(12)) : 1 + roll(12000) / 100), at = (): number => (roll(3) ? 10 * roll(9) : roll(9000) / 100);
  const frame = { x: at(), y: at(), width: size(), height: size(), rotation: pick(roll, [0, 0, 0, 90, 180, 45, roll(36000) / 100]), flipH: !roll(4), flipV: !roll(4) };
  const { paths } = resolveGeometry({ preset: name }, frame.width, frame.height, presets), filled = paths.filter(({ fill }) => fill !== 'none');
  return { name: `${name} ${JSON.stringify(frame)}`, area: filled.map(({ path }) => transformPath(path, frameMatrix(frame))) };
}

const RULES: Readonly<Record<Exclude<Merging, 'fragment'>, (a: boolean, b: boolean) => boolean>> = {
  union: (a, b) => a || b, intersect: (a, b) => a && b, subtract: (a, b) => a && !b, combine: (a, b) => a !== b,
};
const within = (area: Area, point: Point): boolean => area.some((path) => isInside(flatten(path, 0.01), point));
const segmentsIn = (area: Area): number => area.flatMap((path) => subpaths(path)).reduce((sum, { segments }) => sum + segments.length, 0);
const isNumeric = (area: Area): boolean => area.every((path) => path.every(([, ...values]) => values.every(Number.isFinite)));

let checked = 0, overlapping = 0, places = 0, slowest = 0, slow = '';
const failures = new Map<string, string[]>();
const fail = (what: string, where: string): void => { failures.set(what, [...failures.get(what) ?? [], where]); };
const started = performance.now();

for (let seed = first; seed < first + pairs; seed++) {
  const roll = dice(seed), one = randomArea(roll), other = randomArea(roll), a = one.area, b = other.area, where = `${seed}: ${one.name} & ${other.name}`, before = performance.now();
  const merge = (how: Merging, ...areas: Area[]): PathData[] => mergeOutlines(areas, how) ?? (fail('refused', where), []);
  try {
    const made = { union: merge('union', a, b), intersect: merge('intersect', a, b), subtract: merge('subtract', a, b), combine: merge('combine', a, b) }, pieces = merge('fragment', a, b);
    const took = performance.now() - before;
    if (took > slowest) [slowest, slow] = [took, where];
    if (![...Object.values(made), pieces].every(isNumeric)) fail('not a number', where);

    const only = merge('union', a), wholeA = areaOf(only), wholeB = areaOf(merge('union', b)), both = areaOf(made.intersect), room = 0.01 * lengthOf([...a, ...b]) + 0.1;
    const near = (value: number, wanted: number, what: string): void => { if (Math.abs(value - wanted) > room) fail(what, `${where}: ${value.toFixed(2)}, not ${wanted.toFixed(2)}`); };
    near(areaOf(made.union) + both, wholeA + wholeB, 'union and intersection are not both');
    near(areaOf(made.subtract) + both, wholeA, 'the rest and the intersection are not the first');
    near(areaOf(made.combine) + both, areaOf(made.union), 'what is in one only');
    near(areaOf(pieces), areaOf(made.union), 'the fragments are not the union');
    if (pieces.some((piece) => areaOf([piece]) <= 0)) fail('an empty fragment', where);

    // Again with one of the two.
    near(areaOf(merge('union', made.union, b)), areaOf(made.union), 'the union grows');
    near(areaOf(merge('intersect', made.union, a)), wholeA, 'the first is not all in the union');
    near(areaOf(merge('intersect', made.subtract, b)), 0, 'something of the second is left');
    near(areaOf(merge('subtract', a, a)), 0, 'a shape less itself');
    near(areaOf(merge('union', b, a)), areaOf(made.union), 'the order counts');

    // Places, but for those on an edge.
    const lines = [...a, ...b].flatMap((path) => flatten(path, 0.01)), box = lines.flatMap(({ points }) => points), xs = box.map(([x]) => x), ys = box.map(([, y]) => y);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    for (let i = 0; i < PLACES; i++) {
      const point: Point = [left + ((right - left) * roll(1e6)) / 1e6, top + ((bottom - top) * roll(1e6)) / 1e6];
      if (distanceTo(lines, point) < 0.05) continue;
      places++;
      const inA = within(a, point), inB = within(b, point);
      for (const [how, rule] of Object.entries(RULES)) if (within(made[how as keyof typeof made], point) !== rule(inA, inB)) fail(`a place in the ${how}`, `${where} at ${point.map((value) => value.toFixed(3)).join()}`);
      if (pieces.filter((piece) => within([piece], point)).length !== (inA || inB ? 1 : 0)) fail('a place in the fragments', `${where} at ${point.join()}`);
    }

    // Two outlines cross in a few places, and each time two curves become four.
    const old = segmentsIn(a) + segmentsIn(b);
    if (segmentsIn(made.union) > 4 * old + 60) fail('many segments', `${where}: ${segmentsIn(made.union)} from ${old}`);
    checked++;
    if (both > 1) overlapping++;
  } catch (error) { fail(String(error).slice(0, 80), where); }
}

console.log(`${checked} of ${pairs} pairs, of which ${overlapping} overlap, ${places} places, ${((performance.now() - started) / pairs).toFixed(1)} ms each with all checks; the slowest took ${slowest.toFixed(0)} ms: ${slow}`);
for (const [what, some] of failures) console.log(`\n${what}: ${some.length}\n  ${some.slice(0, 6).join('\n  ')}`);
if (failures.size) process.exitCode = 1;
