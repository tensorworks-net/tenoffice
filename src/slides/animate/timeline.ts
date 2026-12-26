// When the parts of a slide's animations play. The tree of p:timing is one of SMIL: containers whose children play side by
// side or one after the other, each with its own beginning, length, repetition and pace. What a person sees of it are steps:
// what plays by itself, then one step for every click; and for some shapes steps of their own, when they are clicked.
import { entryOf } from '../../core/entries.ts';
import type { TimeCondition, TimeNode, TimeTarget, Timing } from '../model.ts';
import { remember } from '../resolve/remember.ts';

// How far a sequence is: `seconds` after the click that began `step`. 0 is what plays before the first click.
export interface Progress {
  readonly step: number;
  readonly seconds: number;
  readonly before?: readonly number[];     // seconds since each step before began. Without: as if every click had come as soon as it could
}
// How far a show of the slide is.
export interface Moment extends Progress {
  readonly triggered?: Readonly<Record<string, Progress>>; // by the shape that was clicked, from step 1 on. Behind its last step it begins again
  readonly seed?: number;                  // for what is left to chance: with another one it comes out otherwise
}

export interface Step {
  readonly seconds: number;                // until all has come to rest
  readonly endless?: boolean;              // something in it goes on for ever
  readonly shapes: readonly string[];      // that it moves, shows or hides
}
export interface Sequence {
  readonly trigger?: string;               // the shape to click; absent for the slide's own
  readonly steps: readonly Step[];         // the first is what plays without a click
}

// What a behavior does at a moment: how far it is in its change, 0 to 1.
export interface Act {
  readonly node: TimeNode;
  readonly target?: TimeTarget;            // its own, or a letter or word of it
  readonly among?: readonly TimeTarget[];  // all letters or words of it that take their turns, those too that wait for theirs
  readonly share: number;
  readonly since: number;                  // seconds since it began, however long it is over
  readonly playing: string;                // names this playing of its step among all others, for what is left to chance
}
// Into which pieces the text of a target goes.
export type Pieces = (target: TimeTarget, by: 'element' | 'word' | 'letter') => readonly TimeTarget[];

interface Entry {
  readonly node: TimeNode;
  readonly begin: number;                  // seconds after the click
}
interface Plan {
  readonly trigger?: string;
  readonly steps: readonly (readonly Entry[])[];
}

const isContainer = ({ type }: TimeNode): boolean => type === 'parallel' || type === 'sequence' || type === 'exclusive';
const isMedia = ({ type }: TimeNode): boolean => type === 'audio' || type === 'video'; // they play when a command says so
const targetsOf = (node: TimeNode): readonly TimeTarget[] => [...(node.target ? [node.target] : []), ...(node.children ?? []).flatMap(targetsOf)];
const whole: Pieces = (target) => [target];

// ---- lengths ----

// Seconds after the beginning of what it is in: Infinity for what waits for something else.
const beginOf = remember(({ start }: TimeNode): number => {
  if (!start?.length) return 0;
  const delays = start.flatMap(({ delay = 0, event }) => (delay === 'indefinite' || event === 'onClick' || event === 'onNext' || event === 'onPrev' ? [] : [delay]));
  return delays.length ? Math.min(...delays) : Infinity;
});

// Once through, at its own pace.
const simpleLength = remember((node: TimeNode, pieces: Pieces): number => {
  if (typeof node.duration === 'number') return node.duration;
  if (!isContainer(node)) return Infinity;
  let end = 0;
  for (const child of node.children ?? []) {
    if (isMedia(child)) continue;
    const begin = beginOf(child);
    if (begin === Infinity) continue;
    end = node.type === 'sequence' ? end + begin + lengthOf(child, pieces) : Math.max(end, begin + lengthOf(child, pieces));
  }
  return end;
});

const delayOf = ({ iterate }: TimeNode, simple: number): number => (!iterate ? 0 : typeof iterate.delay === 'number' ? iterate.delay : iterate.delay.share * simple);
const piecesOf = remember((node: TimeNode, pieces: Pieces): readonly TimeTarget[] => {
  const target = node.iterate && targetsOf(node)[0], found = target ? pieces(target, node.iterate!.by) : [];
  return node.iterate?.backwards ? found.toReversed() : found;
});

// With its repetitions, for one letter where it goes letter by letter.
const lengthOfOne = remember((node: TimeNode, pieces: Pieces): number => {
  const simple = simpleLength(node, pieces), { repeat = 1, repeatDuration, autoReverse, speed = 1, end } = node;
  let length = simple ? simple * (autoReverse ? 2 : 1) * (repeat === 'indefinite' ? Infinity : repeat) : 0;
  if (repeatDuration !== undefined) length = repeatDuration === 'indefinite' ? Infinity : node.repeat === undefined ? repeatDuration : Math.min(length, repeatDuration);
  length /= Math.abs(speed) || 1;
  for (const { delay, event } of end ?? []) if (typeof delay === 'number' && !event) length = Math.min(length, delay);
  return length;
});
const lengthOf = (node: TimeNode, pieces: Pieces): number =>
  lengthOfOne(node, pieces) + (node.iterate ? Math.max(0, piecesOf(node, pieces).length - 1) * delayOf(node, simpleLength(node, pieces)) : 0);

// What is set for good does not make a step last.
const restOf = (node: TimeNode, pieces: Pieces): number => {
  if (isMedia(node) || (!isContainer(node) && typeof node.duration !== 'number')) return 0;
  if (!isContainer(node) || node.repeat === 'indefinite' || node.repeatDuration === 'indefinite') return lengthOf(node, pieces);
  const inner = Math.max(0, ...(node.children ?? []).map((child) => { const begin = beginOf(child); return begin === Infinity ? 0 : begin + restOf(child, pieces); }));
  const length = lengthOf(node, pieces);
  return length === Infinity && inner !== Infinity ? inner : length;
};

// ---- steps ----

const plansOf = (timing: Timing | undefined): readonly Plan[] => (timing?.root ? plan(timing.root) : []);
const plan = remember((root: TimeNode): readonly Plan[] => {
  const children = isContainer(root) && root.nodeType !== 'mainSeq' ? root.children ?? [] : [root], alone: Entry[] = [], result: Plan[] = [];
  let main: readonly (readonly Entry[])[] = [[]];
  for (const node of children) {
    const trigger = node.start?.map(triggerOf).find((one) => one !== undefined);
    if (trigger !== undefined) result.push({ trigger, steps: stepsIn(node, true) });
    else if (node.type === 'sequence') main = stepsIn(node, false);
    else if (!isMedia(node)) alone.push({ node, begin: beginOf(node) });
  }
  return [{ steps: [[...alone.filter(({ begin }) => begin !== Infinity), ...main[0]!], ...main.slice(1)] }, ...result];
});

// What begins it: a click on a shape, by its id, or a bookmark in what it plays.
export const bookmarkOf = (shape: string, name: string): string => `${shape} ${name}`;
function triggerOf({ event, target }: TimeCondition): string | undefined {
  if (target?.shape === undefined) return undefined;
  return target.bookmark !== undefined ? bookmarkOf(target.shape, target.bookmark) : event === 'onClick' ? target.shape : undefined;
}

// A child that waits for ever waits for a click, unless it begins with the sequence.
function stepsIn(sequence: TimeNode, triggered: boolean): Entry[][] {
  const steps: Entry[][] = triggered ? [[], []] : [[]];
  let end = 0;
  for (const node of sequence.children ?? []) {
    const itself = node.start?.some(({ event, node: other }) => event === 'onBegin' && other === sequence.id && other !== undefined);
    const begin = itself ? 0 : beginOf(node);
    if (begin === Infinity && !(triggered && steps.length === 2 && !steps[1]!.length)) { steps.push([]); end = 0; } // the click on the shape is the first one
    const entry = { node, begin: end + (begin === Infinity ? 0 : begin) }, length = lengthOf(node, whole);
    steps.at(-1)!.push(entry);
    end = entry.begin + (length === Infinity ? 0 : length);
  }
  return steps;
}

// The slide's own steps, then those of shapes that play something when clicked. `pieces` tells how long letters take one by one.
const STILL: readonly Sequence[] = [{ steps: [{ seconds: 0, shapes: [] }] }];
export const sequencesOf = (timing: Timing | undefined, pieces: Pieces = whole): readonly Sequence[] => (timing?.root ? sequences(timing.root, pieces) : STILL);
const sequences = remember((root: TimeNode, pieces: Pieces): readonly Sequence[] => plan(root).map(({ trigger, steps }): Sequence => ({
  ...(trigger !== undefined && { trigger }),
  steps: steps.map((entries) => {
    const ends = entries.map(({ node, begin }) => begin + restOf(node, pieces)), seconds = Math.max(0, ...ends.filter(Number.isFinite));
    const shapes = [...new Set(entries.flatMap(({ node }) => targetsOf(node).flatMap(({ shape }) => shape ?? [])))];
    return { seconds, shapes, ...(ends.some((end) => end === Infinity) && { endless: true }) };
  }),
})));

// ---- playing ----

// How many of the first steps are over for good: what they have done stays the same however late it gets.
export function stepsOver(timing: Timing | undefined, { step }: Moment, pieces: Pieces = whole): number {
  const { steps } = sequencesOf(timing, pieces)[0]!, going = plansOf(timing)[0]?.steps.findIndex((entries, i) => steps[i]!.endless || entries.some(({ node }) => goesOn(node))) ?? -1;
  return Math.max(0, Math.min(step, steps.length - 1, going < 0 ? Infinity : going));
}
// Films play on, and what follows an effect may wait for the next click.
const goesOn = remember(({ type, followers, children }: TimeNode): boolean => type === 'command' || !!followers?.length || !!children?.some((child) => goesOn(child)));

// All behaviors that say something at a moment, in the order in which they are applied: those of the slide's own steps `from`
// one `to` before another and, unless it is given, those of the shapes that were clicked.
export function* actsAt(timing: Timing | undefined, moment: Moment, pieces: Pieces = whole, from = 0, to = Infinity): Generator<Act> {
  const lengths = sequencesOf(timing, pieces);
  for (const [index, { trigger, steps }] of plansOf(timing).entries()) {
    const now = trigger === undefined ? moment : to === Infinity ? entryOf(moment.triggered, trigger) : undefined;
    if (!now) continue;
    const at = (step: number): number => (trigger === undefined || step < 1 ? step : 1 + (step - 1) % (steps.length - 1)), last = trigger === undefined ? Math.min(now.step, steps.length - 1) : now.step;
    // Seconds since each step began. A click ends what is before it, however early it came.
    const since: number[] = [];
    since[last] = now.seconds;
    for (let step = last - 1; step >= 0; step--) since[step] = Math.max(since[step + 1]! + lengths[index]!.steps[at(step)]!.seconds, now.before?.[step] ?? 0);
    for (let step = trigger === undefined ? from : 0; step <= last && step < to; step++) {
      for (const { node, begin } of steps[at(step)]!) yield* play(node, since[step]! - begin, { pieces, next: since[step + 1] ?? -1, playing: `${moment.seed ?? 0} ${trigger ?? ''} ${step}` });
    }
  }
}

// Every behavior there is, whenever it plays, in order.
export function* behaviorsOf(timing: Timing | undefined): Generator<TimeNode> {
  for (const { steps } of plansOf(timing)) for (const entries of steps) for (const { node } of entries) yield* leaves(node);
}
function* leaves(node: TimeNode): Generator<TimeNode> {
  if (!isContainer(node)) yield node;
  for (const child of node.children ?? []) yield* leaves(child);
}

interface Run {
  readonly pieces: Pieces;
  readonly next: number;                   // seconds since the click after the one that began this; -1 before it
  readonly playing: string;
  readonly target?: TimeTarget;            // instead of the nodes' own, one of these
  readonly among?: readonly TimeTarget[];
  readonly over?: number;                  // seconds since what it is in ended, and time stood still
}

function* play(node: TimeNode, since: number, run: Run): Generator<Act> {
  if (since < 0) return;
  const { iterate } = node, parts = iterate && !run.target ? piecesOf(node, run.pieces) : [];
  if (parts.length > 1) {
    const delay = delayOf(node, simpleLength(node, run.pieces));
    for (const [i, target] of parts.entries()) yield* once(node, since - i * delay, { ...run, target, among: parts });
  } else {
    yield* once(node, since, run);
  }
  const length = lengthOf(node, run.pieces);
  for (const follower of node.followers ?? []) {
    const { follows, start } = follower, ending = follower.afterEffect || start?.some(({ event }) => event === 'end' || event === 'onEnd');
    const own = follows === 'nextClick' ? run.next : since - (ending ? length : 0);
    if (own >= 0) yield* once(follower, own, run);
  }
}

// A letter or word of what a node is for.
export const pieceOf = remember((piece: TimeTarget, whole: TimeTarget | undefined): TimeTarget => ({ ...whole, ...piece }));

function* once(node: TimeNode, since: number, run: Run): Generator<Act> {
  if (since < 0) return;
  const stopped = run.next >= 0 && node.end?.some(({ event }) => event === 'onNext' || event === 'onClick');
  const simple = simpleLength(node, run.pieces), active = lengthOfOne(node, run.pieces);
  const over = stopped || since >= active - 1e-6;
  // What has ended leaves its last state behind if it says so; containers do unless they say otherwise.
  if (over && (isContainer(node) ? node.fill === 'remove' : node.fill !== 'hold' && node.fill !== 'freeze')) return;
  const at = ownTime(node, over ? active : since, simple);
  if (!isContainer(node)) {
    const target = run.target ? pieceOf(run.target, node.target) : node.target;
    yield { node, share: simple && simple !== Infinity ? at / simple : 1, since: since + (run.over ?? 0), playing: run.playing, ...(target && { target }), ...(run.among && { among: run.among }) };
    return;
  }
  const inner = over && since > active ? { ...run, over: (run.over ?? 0) + since - active } : run;
  let end = 0;
  for (const child of node.children ?? []) {
    const begin = beginOf(child);
    if (begin === Infinity || isMedia(child)) continue;
    yield* play(child, at - (node.type === 'sequence' ? end : 0) - begin, inner);
    if (node.type === 'sequence') end += begin + lengthOf(child, run.pieces);
  }
}

// Seconds on the way through a node once, bent by its pace, after some of its time with all repetitions.
function ownTime(node: TimeNode, since: number, simple: number): number {
  const { autoReverse, accelerate = 0, decelerate = 0, bounce = 0, speed = 1, timeFilter } = node;
  if (!simple || since === Infinity) return simple;
  if (simple === Infinity) return since;
  const at = since * (Math.abs(speed) || 1), lap = simple * (autoReverse ? 2 : 1);
  let own = at % lap;
  if (own < 1e-9 && at > 1e-9) own = lap;  // the end of a lap, not the beginning of the next: that is where it stays
  if (own > simple) own = lap - own;
  let share = own / simple;
  if (speed < 0) share = 1 - share;
  if (accelerate || decelerate) share = eased(share, accelerate, decelerate);
  if (timeFilter) share = filtered(share, timeFilter);
  if (bounce > 0) share = sprung(share, bounce);
  return share * simple;
}

// Speeding up over the first part of the time and slowing down over the last: SMIL's formula.
export function eased(share: number, accelerate: number, decelerate: number): number {
  const a = Math.min(1, accelerate), d = Math.min(1 - a, decelerate), top = 1 / (1 - a / 2 - d / 2);
  if (share < a) return (top * share * share) / (2 * a);
  if (share <= 1 - d) return top * (share - a / 2);
  const left = 1 - share;
  return 1 - (top * left * left) / (2 * d);
}

// There sooner, then past the end and back like a weight on a spring that comes to rest: more than 1 where it is past it.
// It arrives as fast as it goes on. How often and how far PowerPoint has it swing is written nowhere; this is by eye.
const SWINGS = 3, DAMPING = 4, SOONEST = 0.2;
export function sprung(share: number, bounce: number): number {
  const there = Math.max(SOONEST, 1 - bounce), since = (share - there) / (1 - there), turn = SWINGS * Math.PI;
  return since <= 0 ? share / there : 1 + ((1 - there) / (there * turn)) * Math.exp(-DAMPING * since) * Math.sin(turn * since);
}

// '0,0; .5,1; 1,0': pairs of a time and what it counts as.
function filtered(share: number, filter: string): number {
  const points = filter.split(';').map((pair) => pair.split(',').map(Number)).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const after = points.findIndex(([x]) => x! >= share);
  if (after < 0) return points.at(-1)?.[1] ?? share;
  const [x2, y2] = points[after] as [number, number], [x1, y1] = (points[after - 1] ?? [0, 0]) as [number, number];
  return x2 > x1 ? y1 + ((y2 - y1) * (share - x1)) / (x2 - x1) : y2;
}
