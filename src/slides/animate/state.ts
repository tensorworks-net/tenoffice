// What a slide's animations have made of its shapes at a moment, as data: where each has been moved to, how much of it
// can be seen, in which colors. scene.ts paints it.
import type { Color } from '../../core/color.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import type { PathData } from '../../core/paint/scene.ts';
import type { Presentation, TimeNode, TimeTarget, TimeValue, Timing } from '../model.ts';
import { Memory, remember } from '../resolve/remember.ts';
import { chance } from './chance.ts';
import { aspectOf, MASKS, wheel, without, type Mask } from './masks.ts';
import { parseFormula } from './formula.ts';
import { alongMotion } from './motion.ts';
import { actsAt, behaviorsOf, pieceOf, stepsOver, type Act, type Moment, type Pieces } from './timeline.ts';

export interface Look {
  readonly visible: boolean;
  readonly opacity: number;
  readonly x: number;                      // moved by, in points
  readonly y: number;
  readonly scaleX: number;                 // about its middle, along its own sides; negative: turned over
  readonly scaleY: number;
  readonly rotation: number;               // degrees clockwise, on top of its own
  readonly shear?: number;                 // -1: it leans over to the right by 45 degrees, as what stops at once
  readonly masks: readonly PathData[];     // what can be seen of it, in a unit square that stands for the box of what is painted
  readonly slide?: readonly [x: number, y: number]; // moved inside its box by shares of it: what leaves it is cut off
  readonly fill?: ColorShift;
  readonly line?: ColorShift;
  readonly text?: ColorShift;
  readonly font?: FontShift;
}
// A color on the way from what it was.
export interface ColorShift {
  readonly from?: Color;                   // absent: the thing's own
  readonly to?: Color;
  readonly by?: readonly [number, number, number]; // instead of `to`: added to red, green and blue, or hue, saturation and lightness
  readonly space?: 'rgb' | 'hsl';
  readonly direction?: 'clockwise' | 'counterclockwise';
  readonly share: number;
}
export interface FontShift {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly family?: string;
}

export interface ShapeState extends Look {
  readonly background?: Look;              // the shape without its text
  readonly paragraphs?: Readonly<Record<number, Look>>;
  readonly letters?: readonly { readonly from: number; readonly to: number; readonly look: Look }[]; // by offsets in the shape's text
  readonly parts?: Readonly<Record<string, Look>>; // of diagrams by the point, of charts by 'series', 'category' or 'series,category', each a number
}
export interface SlideState {
  readonly shapes: Readonly<Record<string, ShapeState>>; // those that are not as they lie on the slide
  readonly media: Readonly<Record<string, MediaState>>;  // films and sounds that have been played
}
export interface MediaState {
  readonly playing: boolean;
  readonly at: number;                     // seconds into it
  readonly since?: number;                 // seconds that it has been playing without a stop
  readonly length?: number;                // of all of it, if the file says so
}

// Middle and size of a thing in points: what formulas such as '#ppt_h/2' ask for.
export interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface StateOptions {
  readonly boxOf: (target: TimeTarget) => Box | undefined;
  readonly pieces?: Pieces;
}

export const AT_REST: Look = { visible: true, opacity: 1, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, masks: [] };
// Whether a thing looks as if nothing had been done to it.
export const isAtRest = ({ visible, opacity, x, y, scaleX, scaleY, rotation, shear = 0, masks, slide, fill, line, text }: Look): boolean => visible && opacity === 1 && !masks.length && !slide && !fill && !line && !text
  && [x, y, scaleX - 1, scaleY - 1, rotation % 360, shear].every((amount) => Math.abs(amount) < 1e-6);

type Draft = { -readonly [K in keyof Look]: Look[K] } & { path?: readonly [number, number]; center?: { x?: number; y?: number } };

// Everything's look while it is being worked out, by keyOf.
interface Stage {
  readonly looks: Map<string, { readonly target: TimeTarget; readonly look: Draft }>;
  // Where letters or words take their turns each has a look of its own, within that of the whole, which is the key here.
  readonly turns: Map<string, { readonly among: readonly TimeTarget[]; readonly keys: ReadonlySet<string> }>;
}

export function stateAt(presentation: Presentation, timing: Timing | undefined, moment: Moment, options: StateOptions): SlideState {
  const { pieces } = options, over = stepsOver(timing, moment, pieces);
  const play = (stage: Stage, from: number, to?: number): readonly Act[] => playOn(stage, actsAt(timing, moment, pieces, from, to), presentation, options);
  const afterwards = (): Stage => { const stage = stageFor(timing); play(stage, 0, over); return stage; };
  // What is over is worked out once, however many frames there are after it.
  const stage = timing && over ? copied(stagesOver.get([options, timing, over, presentation, moment.seed], afterwards)) : stageFor(timing);
  const commands = play(stage, over), media: Record<string, MediaState> = {}, shapes: Record<string, ShapeDraft> = {};
  for (const [whole, { keys }] of stage.turns) { const all = stage.looks.get(whole); if (all && !isThere(stage, keys)) all.look.visible = false; }
  // The click on a film may have come before one on the slide.
  for (const { node, target, since } of commands.toSorted((a, b) => b.since - a.since)) { const shape = target!.shape!; setEntry(media, shape, played(entryOf(media, shape), node, since)); }
  for (const { target, look: { path, center: _, ...look } } of stage.looks.values()) {
    const done: Look = path ? { ...look, x: look.x + path[0], y: look.y + path[1] } : look;
    place(entryOf(shapes, target.shape!) ?? setEntry(shapes, target.shape!, { ...AT_REST }), target, done);
  }
  return { shapes, media };
}

const stagesOver = new Memory<Stage>();
const copied = ({ looks, turns }: Stage): Stage => ({ looks: new Map(Array.from(looks, ([key, { target, look }]) => [key, { target, look: { ...look } }])), turns: new Map(turns) });

function stageFor(timing: Timing | undefined): Stage {
  const stage: Stage = { looks: new Map(), turns: new Map() };
  for (const target of enteringOf(timing)) for (const one of eachOf(target)) lookOf(stage, one).visible = false;
  return stage;
}

function lookOf({ looks }: Stage, target: TimeTarget): Draft {
  const key = keyOf(target);
  let found = looks.get(key);
  if (!found) looks.set(key, found = { target, look: { ...AT_REST } });
  return found.look;
}
const isThere = ({ looks }: Stage, keys: ReadonlySet<string>): boolean => [...keys].some((key) => looks.get(key)?.look.visible);

// Those that wait for their turn are there or not as the whole was.
function takeTurns(stage: Stage, whole: TimeTarget, among: readonly TimeTarget[]): void {
  for (const one of eachOf(whole)) {
    const before = stage.turns.get(keyOf(one));
    if (before?.among === among) continue;
    const look = lookOf(stage, one), wasThere = before ? isThere(stage, before.keys) : look.visible, { targets, keys } = turnsOf(among, whole);
    for (const key of before?.keys ?? []) if (!keys.has(key)) stage.looks.delete(key);
    for (const piece of targets) if (!stage.looks.has(keyOf(piece))) lookOf(stage, piece).visible = wasThere;
    stage.turns.set(keyOf(one), { among, keys });
    look.visible = true;
  }
}

// Gives back what is to happen to films and sounds, which depends on all that has.
function playOn(stage: Stage, acts: Iterable<Act>, presentation: Presentation, { boxOf }: StateOptions): readonly Act[] {
  const commands: Act[] = [];
  for (const act of acts) {
    const { target, node, among } = act;
    if (target?.shape === undefined) continue;
    if (among && node.target) takeTurns(stage, node.target, among);
    if (node.type === 'command') { commands.push(act); continue; }
    for (const one of eachOf(target)) {
      // Shown or hidden as a whole again.
      if (node.type === 'set' && node.attribute?.includes('style.visibility')) {
        for (const key of stage.turns.get(keyOf(one))?.keys ?? []) stage.looks.delete(key);
        stage.turns.delete(keyOf(one));
      }
      apply(act, lookOf(stage, one), boxOf(one) ?? NO_BOX, presentation);
    }
  }
  return commands;
}
const NO_BOX: Box = { x: 0, y: 0, width: 0, height: 0 };

// ---- targets ----

export const partKey = ({ part }: TimeTarget): string | undefined =>
  (part && ('diagram' in part ? (part.step === 'bg' ? 'bg' : part.diagram) : 'shape' in part ? part.shape : [part.series ?? '', part.category ?? ''].filter((of) => of !== '').join(',') || part.step || 'all'));
const keyOf = remember((target: TimeTarget): string => [target.shape, target.background && 'background', target.paragraphs, target.characters?.join('–'), partKey(target)].join('|'));

// Paragraphs are looked at one by one.
const eachOf = remember((target: TimeTarget): readonly TimeTarget[] => {
  if (!target.paragraphs || target.characters) return [target];
  const [first, last] = target.paragraphs, count = Math.min(1000, Math.max(0, last - first) + 1);
  return Array.from({ length: count }, (_, i) => ({ ...target, paragraphs: [first + i, first + i] as const }));
});

// All letters or words of a target that take their turns.
const turnsOf = remember((among: readonly TimeTarget[], whole: TimeTarget) => {
  const targets = among.map((piece) => pieceOf(piece, whole));
  return { targets, keys: new Set(targets.map((piece) => keyOf(piece))) };
});

type ShapeDraft = { -readonly [K in keyof Look]: Look[K] } & { background?: Look; paragraphs?: Record<number, Look>; letters?: { from: number; to: number; look: Look }[]; parts?: Record<string, Look> };

function place(state: ShapeDraft, target: TimeTarget, look: Look): void {
  const part = partKey(target);
  if (part !== undefined) setEntry(state.parts ??= {}, part, look);
  else if (target.characters) (state.letters ??= []).push({ from: target.characters[0], to: target.characters[1], look });
  else if (target.paragraphs) (state.paragraphs ??= {})[target.paragraphs[0]] = look;
  else if (target.background) state.background = look;
  else Object.assign(state, look);
}

// What is not there until it is shown: whatever is made visible before anything hides it.
const enteringOf = (timing: Timing | undefined): readonly TimeTarget[] => (timing ? entering(timing) : []);
const entering = remember((timing: Timing): readonly TimeTarget[] => {
  const first = new Map<string, TimeTarget | undefined>();
  for (const { type, attribute, target, to } of behaviorsOf(timing)) {
    if (type !== 'set' || !target || !attribute?.includes('style.visibility')) continue;
    const key = keyOf(target);
    if (!first.has(key)) first.set(key, to === 'visible' ? target : undefined);
  }
  return [...first.values()].filter((target) => target !== undefined);
});

// ---- what behaviors do ----

function apply(act: Act, look: Draft, box: Box, presentation: Presentation): void {
  const { node, share } = act;
  switch (node.type) {
    case 'set': return node.to === undefined ? undefined : setAll(act, node.to, look, box, presentation);
    case 'animate': {
      const value = keyframed(act, look, box, presentation);
      return value === undefined ? undefined : setAll(act, value, look, box, presentation);
    }
    case 'motion': {
      const { path, from, to, by } = node, along = path === undefined ? undefined : alongMotion(path, share);
      const [x, y] = along ?? between(pointOf(from) ?? [0, 0], pointOf(to) ?? pointOf(by) ?? [0, 0], share);
      look.path = [x * presentation.width, y * presentation.height];
      return;
    }
    case 'rotate': {
      const { from, to, by } = node;
      if (typeof by === 'number') look.rotation += (typeof from === 'number' ? from : 0) + by * share;
      else if (typeof to === 'number') look.rotation = (typeof from === 'number' ? from : 0) * (1 - share) + to * share;
      return;
    }
    case 'scale': {
      // `to` is a size whatever it was before, `by` so many times what it was
      const { from, to, by } = node, now = [look.scaleX, look.scaleY] as const, end = pointOf(to), [x, y] = between(pointOf(from) ?? (end ? now : [1, 1]), end ?? pointOf(by) ?? [1, 1], share);
      [look.scaleX, look.scaleY] = end ? [x, y] : [now[0] * x, now[1] * y];
      return;
    }
    case 'color': {
      const { from, to, by, colorSpace, direction } = node, start = colorOf(from), end = colorOf(to);
      if (!end && !(typeof by === 'object' && 'channels' in by)) return;
      shiftColor(node.attribute, look, {
        share, ...(start && { from: start }), ...(end && { to: end }), ...(typeof by === 'object' && 'channels' in by && { by: by.channels }),
        ...(colorSpace && { space: colorSpace }), ...(direction && { direction }),
      });
      return;
    }
    case 'effect': return filterBy(node, share, look, aspectOf(box));
    default:
  }
}

const between = (from: readonly [number, number], to: readonly [number, number], share: number): [number, number] => [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
const pointOf = (value: TimeValue | undefined): readonly [number, number] | undefined => (typeof value === 'object' && 'x' in value ? [value.x, value.y] : undefined);
const colorOf = (value: TimeValue | undefined): Color | undefined => (typeof value === 'object' && 'color' in value ? value.color
  : typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? { rgb: value.slice(1).toUpperCase() } : undefined);

const COLORED: Readonly<Record<string, readonly ('fill' | 'line' | 'text')[]>> = {
  fillcolor: ['fill'], 'fill.color': ['fill'], 'stroke.color': ['line'], 'style.color': ['text'], ppt_c: ['text', 'fill', 'line'],
};
function shiftColor(attributes: readonly string[] | undefined, look: Draft, shift: ColorShift): void {
  for (const attribute of attributes ?? []) for (const kind of entryOf(COLORED, attribute.toLowerCase()) ?? []) look[kind] = shift;
}

// ---- values of attributes ----

// The attributes that are numbers: the thing as it is now, and what is made of a new one. Places and sizes are shares of the slide.
type Base = Readonly<Record<'x' | 'y' | 'width' | 'height', number>>;
const NUMBERS: Readonly<Record<string, { readonly get: (look: Draft, base: Base) => number; readonly set: (look: Draft, value: number, base: Base, slide: Presentation) => void }>> = {
  ppt_x: { get: (look, base) => look.center?.x ?? base.x, set: (look, value, base, { width }) => { look.center = { ...look.center, x: value }; look.x = (value - base.x) * width; } },
  ppt_y: { get: (look, base) => look.center?.y ?? base.y, set: (look, value, base, { height }) => { look.center = { ...look.center, y: value }; look.y = (value - base.y) * height; } },
  ppt_w: { get: ({ scaleX }, base) => scaleX * base.width, set: (look, value, base) => { look.scaleX = base.width ? value / base.width : 1; } },
  ppt_h: { get: ({ scaleY }, base) => scaleY * base.height, set: (look, value, base) => { look.scaleY = base.height ? value / base.height : 1; } },
  ppt_r: { get: ({ rotation }) => rotation, set: (look, value) => { look.rotation = value; } },
  scalex: { get: ({ scaleX }) => scaleX, set: (look, value) => { look.scaleX = value; } },
  scaley: { get: ({ scaleY }) => scaleY, set: (look, value) => { look.scaleY = value; } },
  xshear: { get: ({ shear = 0 }) => shear, set: (look, value) => { look.shear = value; } },
  'style.opacity': { get: ({ opacity }) => opacity, set: (look, value) => { look.opacity = Math.min(1, Math.max(0, value)); } },
  'style.fontsize': { get: ({ scaleY }) => scaleY, set: (look, value) => { look.scaleX = look.scaleY = value; } }, // a share of its own
};
const ALIASES: Readonly<Record<string, string>> = { r: 'ppt_r', 'style.rotation': 'ppt_r' };
const numberFor = (attribute: string) => entryOf(NUMBERS, entryOf(ALIASES, attribute.toLowerCase()) ?? attribute.toLowerCase());

const WORDS: Readonly<Record<string, (look: Draft, value: string) => void>> = {
  'style.visibility': (look, value) => { look.visible = value !== 'hidden'; },
  'style.fontweight': (look, value) => { look.font = { ...look.font, bold: value === 'bold' }; },
  'style.fontstyle': (look, value) => { look.font = { ...look.font, italic: value === 'italic' }; },
  'style.textdecorationunderline': (look, value) => { look.font = { ...look.font, underline: value === 'true' || value === '1' }; },
  'style.fontfamily': (look, value) => { look.font = { ...look.font, family: value }; },
};

function setAll(act: Act, value: TimeValue, look: Draft, box: Box, presentation: Presentation): void {
  const { node } = act, color = colorOf(value);
  if (color) return shiftColor(node.attribute, look, { to: color, share: 1 });
  for (const attribute of node.attribute ?? []) {
    const word = entryOf(WORDS, attribute.toLowerCase()), number = numberFor(attribute);
    if (word) word(look, String(value));
    if (!number || typeof value === 'object') continue;
    const amount = typeof value === 'string' ? evaluate(value, act, look, box, presentation) : Number(value);
    if (amount !== undefined && Number.isFinite(amount)) number.set(look, amount, baseOf(box, presentation), presentation);
  }
}

const baseOf = ({ x, y, width, height }: Box, slide: Presentation): Base => ({ x: (x + width / 2) / slide.width, y: (y + height / 2) / slide.height, width: width / slide.width, height: height / slide.height });

function evaluate(text: string, { node, target, playing }: Act, look: Draft, box: Box, presentation: Presentation, $ = 0, keyframe = 0): number | undefined {
  const base = baseOf(box, presentation), rest: Draft = { ...AT_REST };
  let known = true, drawn = 0;
  const value = parseFormula(text)?.((name) => {
    if (name === '$') return $;
    if (name === 'rand') return chance(playing, target ? keyOf(target) : '', node.attribute?.join() ?? '', keyframe, drawn++);
    const own = name.startsWith('#'), number = numberFor(own ? name.slice(1) : name);
    if (!number) known = false;
    return number?.get(own ? rest : look, base) ?? 0;
  });
  return known ? value : undefined;
}

// The value of an `animate` on its way.
function keyframed(act: Act, look: Draft, box: Box, presentation: Presentation): TimeValue | undefined {
  const { node, share } = act;
  if (share > 1) {                         // past its end, as far as it was before it
    const [end, before] = [1, 2 - share].map((share) => keyframed({ ...act, share }, look, box, presentation));
    return typeof end === 'number' && typeof before === 'number' ? 2 * end - before : end;
  }
  const { from, to, by, steps = 'linear' } = node, attribute = node.attribute?.[0] ?? '';
  const now = (): number => numberFor(attribute)?.get(look, baseOf(box, presentation)) ?? 0;
  const amount = (value: TimeValue | undefined, keyframe = 0): number | undefined => (typeof value === 'number' ? value : typeof value === 'string' ? evaluate(value, act, look, box, presentation, 0, keyframe) : undefined);
  let frames = node.keyframes ?? [];
  if (!frames.length) {
    const start = from ?? now(), offset = amount(by);
    const end = to ?? (offset === undefined ? undefined : (amount(start) ?? 0) + offset);
    if (end === undefined) return undefined;
    frames = [{ at: 0, value: start }, { at: 1, value: end }];
  }
  let index = frames.findLastIndex(({ at }) => at !== 'indefinite' && at <= share + 1e-9);
  if (index < 0) return undefined;
  if (index === frames.length - 1 && index > 0 && frames[index - 1]!.formula && !frames[index]!.formula) index--; // the formula holds up to the end
  const { at, value, formula } = frames[index]!, next = frames[index + 1], a = amount(value, index), b = next && amount(next.value, index + 1);
  const until = next && next.at !== 'indefinite' ? next.at : 1, start = at === 'indefinite' ? 0 : at;
  const smooth = steps !== 'discrete' && a !== undefined && b !== undefined && until > start;
  const own = smooth ? a + ((b - a) * (share - start)) / (until - start) : a;
  if (formula !== undefined) return evaluate(formula, act, look, box, presentation, own ?? 0) ?? own ?? value;
  return own ?? value;
}

// ---- filters ----

const FILTERS: Readonly<Record<string, Mask>> = {
  'blinds(horizontal)': MASKS.blindsHorizontal, 'blinds(vertical)': MASKS.blindsVertical, 'box(in)': MASKS.boxIn, 'box(out)': MASKS.boxOut,
  'checkerboard(across)': MASKS.checkerAcross, 'checkerboard(down)': MASKS.checkerDown, 'circle(in)': MASKS.circleIn, 'circle(out)': MASKS.circleOut,
  'diamond(in)': MASKS.diamondIn, 'diamond(out)': MASKS.diamondOut, 'plus(in)': MASKS.plusIn, 'plus(out)': MASKS.plusOut, dissolve: MASKS.dissolve, wedge: MASKS.wedge,
  'barn(inVertical)': MASKS.barnInVertical, 'barn(inHorizontal)': MASKS.barnInHorizontal, 'barn(outVertical)': MASKS.barnOutVertical, 'barn(outHorizontal)': MASKS.barnOutHorizontal,
  'randombar(horizontal)': MASKS.barsHorizontal, 'randombar(vertical)': MASKS.barsVertical,
  'strips(downLeft)': MASKS.stripsLeftDown, 'strips(upLeft)': MASKS.stripsLeftUp, 'strips(downRight)': MASKS.stripsRightDown, 'strips(upRight)': MASKS.stripsRightUp,
  'wipe(left)': MASKS.fromLeft, 'wipe(right)': MASKS.fromRight, 'wipe(up)': MASKS.fromTop, 'wipe(down)': MASKS.fromBottom,
};
const BY_NAME = new Map(Object.entries(FILTERS).flatMap(([name, mask]) => [[name.toLowerCase(), mask], [name.toLowerCase().replace(/\(.*/, ''), mask]] as const).reverse());
const SLIDES: Readonly<Record<string, readonly [number, number]>> = { fromtop: [0, -1], frombottom: [0, 1], fromleft: [-1, 0], fromright: [1, 0] };

// 'wipe(left);fade': the first one known.
function filterBy({ effect = '', transition = 'in', settings }: TimeNode, share: number, look: Draft, aspect: number): void {
  const there = transition === 'out' ? 1 - share : share;
  for (const name of effect.toLowerCase().replaceAll('randombars', 'randombar').split(';').map((part) => part.trim())) {
    const [, kind = name, option = ''] = /^(\w+)\s*\(\s*([^)]*?)\s*\)$/.exec(name) ?? [];
    if (kind === 'fade') { look.opacity *= there; return; }
    if (kind === 'image') { look.opacity *= Number(/opacity:\s*([\d.]+)/.exec(settings ?? '')?.[1] ?? 1) || 0; return; }
    if (kind === 'slide') { const [x, y] = entryOf(SLIDES, option) ?? [0, 1]; look.slide = [x * (1 - there), y * (1 - there)]; return; }
    const mask = kind === 'wheel' ? wheel(Number(option) || 1) : BY_NAME.get(name.replaceAll(' ', '')) ?? BY_NAME.get(kind);
    if (!mask) continue;
    look.masks = [...look.masks, transition === 'out' ? without(mask(share, aspect)) : mask(share, aspect)];
    return;
  }
}

// ---- films and sounds ----

function played(before: MediaState = { playing: false, at: 0 }, { command, duration }: TimeNode, since: number): MediaState {
  const [, name, from = ''] = /^(\w+)\(?([\d.]*)/.exec(command?.text ?? '') ?? [], length = name === 'playFrom' && typeof duration === 'number' && duration > 0.1 ? duration : before.length;
  const play = (at: number): MediaState => ({ playing: true, at: at + since, since, ...(length !== undefined && { length }) }), stand = (at: number): MediaState => ({ playing: false, at, ...(before.length !== undefined && { length: before.length }) });
  switch (name) {
    case 'playFrom': return play(Number(from) || 0);
    case 'play': case 'resume': return before.playing ? before : play(before.at);
    case 'pause': return before.playing ? stand(Math.max(0, before.at - since)) : before; // it stood still from then on
    case 'togglePause': return !before.playing ? play(before.at) : before.at - since >= (length ?? Infinity) ? play(0) : stand(Math.max(0, before.at - since)); // over already: once more
    case 'stop': return stand(0);
    default: return before;
  }
}
