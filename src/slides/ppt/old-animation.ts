// How shapes come in, as PowerPoint 95 to 2000 say it (AnimationInfoAtom, MS-PPT 2.8.2): each shape has an effect, its
// turn, and how its text is taken apart. From this comes the tree that later versions make of it.
import type { Drawing } from '../../core/drawing/model.ts';
import { findRecord, records } from '../../core/ole/records.ts';
import { isParagraph } from '../../core/text/text.ts';
import type { Build, TimeNode, TimeTarget, Timing } from '../model.ts';
import type { Client } from './client.ts';
import { T } from './names.ts';
import type { Objects, Sound } from './objects.ts';
import type { PageShapes } from './shapes.ts';
import { readIndexedColor } from './text-style.ts';

interface Old {
  readonly shape: Drawing;
  readonly order: number;
  readonly automatic: boolean;
  readonly delay: number;
  readonly backwards: boolean;
  readonly background: boolean;
  readonly build: number;
  readonly effect: number;
  readonly direction: number;
  readonly after: number;                  // what becomes of it: 1 another color, 2 gone with the next click, 3 gone
  readonly color: number;
  readonly pieces: number;                 // 1 word by word, 2 letter by letter
  readonly sound?: Sound | undefined;
}

const NONE = 0, BY_LEVEL = 2, DEEPEST = 6, SHORTEST = 24; // the oldest records end before `pieces`

export const readOldRecord = (client: Client | undefined): Uint8Array | undefined => client?.animation && findRecord(records(client.animation), T.AnimationInfoAtom)?.data;

export function readOldAnimations(page: PageShapes, objects: Objects): Timing | undefined {
  const found = page.shapes.flatMap((shape): Old[] => {
    const data = readOldRecord(page.clients.get(shape.id));
    if (!data || data.length < SHORTEST || data[20] === NONE || data[20]! > 10) return [];
    const view = new DataView(data.buffer, data.byteOffset), flags = view.getUint16(4, true);
    return [{
      shape, order: view.getInt16(16, true), automatic: (flags & 4) !== 0, delay: Math.max(0, view.getInt32(12, true)) / 1000, backwards: (flags & 1) !== 0,
      background: (flags & 0x4000) !== 0, build: data[20]!, effect: data[21]!, direction: data[22]!, after: data[23]!, color: view.getUint32(0, true), pieces: data[24] ?? 0,
      sound: flags & 0x10 ? objects.sounds.get(view.getUint32(8, true)) : undefined,
    }];
  });
  if (!found.length) return undefined;
  const tree = new Tree(), builds: Build[] = [];
  for (const old of found.sort((a, b) => a.order - b.order)) {
    const shape = old.shape.id, stages = stagesOf(old);
    if (stages[0]?.length) {
      const level = old.build - BY_LEVEL + 1;
      builds.push({ type: 'text', shape, group: 0, by: 'p', ...(level > 1 && { level }), ...(old.background && { background: true }), ...(old.backwards && { backwards: true }), ...(old.automatic && { after: old.delay }) });
      if (old.background) tree.add({ ...old, pieces: 0 }, { shape, background: true }, old.automatic);
    } else if (textOf(old.shape).length) builds.push({ type: 'text', shape, group: 0, ...(old.background && { background: true }) });
    for (const [i, stage] of stages.entries()) {
      stage.forEach((target, k) => tree.add(old, { shape, ...target }, old.automatic || (i === 0 && old.background), k > 0));
    }
    if (!stages.length) tree.add(old, { shape }, old.automatic);
  }
  return { root: tree.finish(), ...(builds.length > 0 && { builds }) };
}

const textOf = (shape: Drawing): readonly number[] =>
  (shape.type === 'shape' ? shape.text?.blocks ?? [] : []).flatMap((block) => (isParagraph(block) ? [block.content.length ? block.props.level ?? 0 : -1] : []));

// Which paragraphs come together: one down to a level, with those below that. Empty ones have nothing to show. No stages:
// the shape comes in with all of its text.
function stagesOf({ shape, build, backwards }: Old): TimeTarget[][] {
  const levels = textOf(shape);
  if (build < BY_LEVEL || build > DEEPEST || !levels.some((level) => level >= 0)) return [];
  const deepest = build - BY_LEVEL, stages: TimeTarget[][] = [];
  for (const [i, level] of levels.entries()) {
    if (level < 0) continue;
    const target = { paragraphs: [i, i] as const };
    if (level <= deepest || !stages.length) stages.push([target]);
    else stages.at(-1)!.push(target);
  }
  return backwards ? stages.reverse() : stages;
}

// ---- the tree ----

const FOREVER = 'indefinite', MOMENT = 0.001;

class Tree {
  readonly #clicks: { readonly groups: { delay: number; readonly effects: TimeNode[] }[]; readonly byItself: boolean }[] = [];
  #length = 0;                             // of what the last group plays

  // An effect that comes with a click, after the one before, or together with it.
  add(old: Old, target: TimeTarget, automatic: boolean, together = false): void {
    const effect = effectOf(old, target), duration = lengthOf(effect), click = this.#clicks.at(-1), group = click?.groups.at(-1);
    if (together && group) {
      group.effects.push({ ...effect, nodeType: 'withEffect' });
      this.#length = Math.max(this.#length, duration);
      return;
    }
    if (!automatic) this.#clicks.push({ byItself: false, groups: [{ delay: 0, effects: [{ ...effect, nodeType: 'clickEffect' }] }] });
    else {
      const after: TimeNode = { ...effect, nodeType: 'afterEffect', start: [{ delay: old.delay }] };
      if (click) click.groups.push({ delay: group!.delay + this.#length, effects: [after] });
      else this.#clicks.push({ byItself: true, groups: [{ delay: 0, effects: [after] }] });
    }
    this.#length = duration + (automatic ? old.delay : 0);
  }

  finish(): TimeNode {
    const parallel = (children: readonly TimeNode[], node: Partial<TimeNode>): TimeNode => ({ type: 'parallel', fill: 'hold', ...node, children });
    const clicks = this.#clicks.map(({ groups, byItself }) => parallel(
      groups.map(({ delay, effects }) => parallel(effects, { start: [{ delay }] })),
      { start: [{ delay: FOREVER }, ...(byItself ? [{ event: 'onBegin', delay: 0, node: '2' }] : [])] },
    ));
    const root: TimeNode = {
      type: 'parallel', duration: FOREVER, restart: 'never', nodeType: 'tmRoot',
      children: [{
        type: 'sequence', duration: FOREVER, nodeType: 'mainSeq', concurrent: true, extra: '<p:seq nextAc="seek"/>',
        previous: [{ event: 'onPrev', delay: 0, target: { slide: true } }], next: [{ event: 'onNext', delay: 0, target: { slide: true } }], children: clicks,
      }],
    };
    let last = 0;
    const numbered = (node: TimeNode): TimeNode => {
      const id = String(++last), children = node.children?.map(numbered), followers = node.followers?.map(numbered);
      return { ...node, id, ...(children && { children }), ...(followers && { followers }) };
    };
    return numbered(root);
  }
}

const lengthOf = (effect: TimeNode): number => Math.max(0, ...(effect.children ?? []).map(({ duration, start }) => (typeof duration === 'number' ? duration : 0) + (typeof start?.[0]?.delay === 'number' ? start[0].delay : 0)));

function effectOf(old: Old, target: TimeTarget): TimeNode {
  const { id, subtype = 0, length = 0.5, parts = [] } = (EFFECTS[old.effect] ?? EFFECTS[0]!)(old.direction);
  const set = (value: string, more: Partial<TimeNode>): TimeNode => ({ type: 'set', duration: MOMENT, fill: 'hold', target, attribute: ['style.visibility'], to: value, ...more });
  const followers: TimeNode[] = [
    ...(old.sound ? [{ type: 'audio', follows: 'sameClick', target: { sound: old.sound }, extra: '<p:audio><p:cMediaNode><p:cTn display="0"/></p:cMediaNode></p:audio>' } satisfies TimeNode] : []),
    ...(old.after === 1 ? [{
      type: 'color', duration: MOMENT, fill: 'hold', follows: 'nextClick', afterEffect: true, target, attribute: ['ppt_c'],
      to: { color: readIndexedColor(old.color) ?? { rgb: '808080' } }, colorSpace: 'rgb', direction: 'clockwise',
    } satisfies TimeNode] : []),
    ...(old.after === 2 || old.after === 3 ? [set('hidden', { follows: old.after === 2 ? 'nextClick' : 'sameClick', afterEffect: true })] : []),
  ];
  return {
    type: 'parallel', fill: 'hold', preset: { class: 'entr', id, subtype }, group: 0, start: [{ delay: 0 }],
    ...(old.pieces && target.background === undefined && { iterate: { by: old.pieces === 1 ? 'word' : 'letter', delay: { share: 0.1 } } }),
    children: [set('visible', { start: [{ delay: 0 }] }), ...parts.map((part): TimeNode => ({ duration: length, target, ...part }))],
    ...(followers.length > 0 && { followers }),
  };
}

// ---- the effects ----

interface Effect { readonly id: number; readonly subtype?: number; readonly length?: number; readonly parts?: readonly (Partial<TimeNode> & { readonly type: TimeNode['type'] })[] }

const show = (effect: string) => ({ type: 'effect', transition: 'in', effect }) as const;
// From a place or size to the shape's own.
const move = (attribute: string, from: string, to = `#${attribute}`) => ({
  type: 'animate', additive: 'base', attribute: [attribute], steps: 'linear', valueType: 'number', fill: 'hold', keyframes: [{ at: 0, value: from }, { at: 1, value: to }],
} as const);
const formula = (attribute: string, text: string) => ({
  type: 'animate', additive: 'base', attribute: [attribute], steps: 'linear', valueType: 'number', keyframes: [{ at: 0, value: 0, formula: text }, { at: 1, value: 1 }],
} as const);
const one = (list: readonly string[], direction: number): string => list[direction] ?? list[0]!;
const number = (list: readonly number[], direction: number): number => list[direction] ?? list[0]!;

const [LEFT, UP, RIGHT, DOWN] = [8, 1, 2, 4];
const OUTSIDE: Readonly<Record<number, readonly ReturnType<typeof move>[]>> = {
  [LEFT]: [move('ppt_x', '0-#ppt_w/2'), move('ppt_y', '#ppt_y')], [RIGHT]: [move('ppt_x', '1+#ppt_w/2'), move('ppt_y', '#ppt_y')],
  [UP]: [move('ppt_x', '#ppt_x'), move('ppt_y', '0-#ppt_h/2')], [DOWN]: [move('ppt_x', '#ppt_x'), move('ppt_y', '1+#ppt_h/2')],
  [LEFT + UP]: [move('ppt_x', '0-#ppt_w/2'), move('ppt_y', '0-#ppt_h/2')], [RIGHT + UP]: [move('ppt_x', '1+#ppt_w/2'), move('ppt_y', '0-#ppt_h/2')],
  [LEFT + DOWN]: [move('ppt_x', '0-#ppt_w/2'), move('ppt_y', '1+#ppt_h/2')], [RIGHT + DOWN]: [move('ppt_x', '1+#ppt_w/2'), move('ppt_y', '1+#ppt_h/2')],
};
const PEEK: Readonly<Record<number, Effect['parts']>> = {
  [LEFT]: [move('ppt_x', '#ppt_x-#ppt_w*1.125000'), show('wipe(right)')], [DOWN]: [move('ppt_y', '#ppt_y+#ppt_h*1.125000'), show('wipe(up)')],
  [RIGHT]: [move('ppt_x', '#ppt_x+#ppt_w*1.125000'), show('wipe(left)')], [UP]: [move('ppt_y', '#ppt_y-#ppt_h*1.125000'), show('wipe(down)')],
};
const grow = (width: string, height: string) => [move('ppt_w', width), move('ppt_h', height)];

// From the numbers 16 on, what is called flying is growing, stretching and turning.
const GROWING: readonly Effect[] = [
  { id: 23, subtype: 16, parts: grow('0', '0') }, { id: 23, subtype: 272, parts: grow('2/3*#ppt_w', '2/3*#ppt_h') },
  { id: 23, subtype: 32, parts: grow('4*#ppt_w', '4*#ppt_h') }, { id: 23, subtype: 288, parts: grow('4/3*#ppt_w', '4/3*#ppt_h') },
  { id: 23, subtype: 528, parts: [...grow('0', '0'), move('ppt_x', '0.5'), move('ppt_y', '0.5')] },
  { id: 23, subtype: 36, parts: [...grow('4*#ppt_w', '4*#ppt_h'), move('ppt_x', '0.5'), move('ppt_y', '1+#ppt_h/2')] },
  { id: 17, subtype: 10, parts: grow('0', '#ppt_h') },
  { id: 17, subtype: LEFT, parts: [move('ppt_x', '#ppt_x-#ppt_w/2'), move('ppt_y', '#ppt_y'), ...grow('0', '#ppt_h')] },
  { id: 17, subtype: UP, parts: [move('ppt_x', '#ppt_x'), move('ppt_y', '#ppt_y-#ppt_h/2'), ...grow('#ppt_w', '0')] },
  { id: 17, subtype: RIGHT, parts: [move('ppt_x', '#ppt_x+#ppt_w/2'), move('ppt_y', '#ppt_y'), ...grow('0', '#ppt_h')] },
  { id: 17, subtype: DOWN, parts: [move('ppt_x', '#ppt_x'), move('ppt_y', '#ppt_y+#ppt_h/2'), ...grow('#ppt_w', '0')] },
  { id: 19, subtype: 10, length: 5, parts: [formula('ppt_w', '#ppt_w*sin(2.5*pi*$)'), move('ppt_h', '#ppt_h')] },
  {
    id: 15, length: 1, parts: [
      ...grow('0', '0'), formula('ppt_x', '#ppt_x+(cos(-2*pi*(1-$))*-#ppt_x-sin(-2*pi*(1-$))*(1-#ppt_y))*(1-$)'),
      formula('ppt_y', '#ppt_y+(sin(-2*pi*(1-$))*-#ppt_x+cos(-2*pi*(1-$))*(1-#ppt_y))*(1-$)'),
    ],
  },
];

const fly = (direction: number): Effect => {
  const from = number([LEFT, UP, RIGHT, DOWN, LEFT + UP, RIGHT + UP, LEFT + DOWN, RIGHT + DOWN], direction);
  if (direction >= 16) return GROWING[direction - 16] ?? GROWING[0]!;
  if (direction >= 12) { const side = number([LEFT, UP, RIGHT, DOWN], direction - 12); return { id: 7, subtype: side, length: 5, parts: OUTSIDE[side]! }; }
  if (direction >= 8) { const side = number([LEFT, DOWN, RIGHT, UP], direction - 8); return { id: 12, subtype: side, parts: PEEK[side]! }; }
  return { id: 2, subtype: from, parts: OUTSIDE[from]! };
};
const wipe = (direction: number): Effect =>
  ({ id: 22, subtype: number([RIGHT, DOWN, LEFT, UP], direction), parts: [show(`wipe(${one(['right', 'down', 'left', 'up'], direction)})`)] });
const plain = (id: number, name: string, subtype = 0) => (): Effect => ({ id, subtype, length: name === 'fade' ? 0.5 : 2, parts: [show(name)] });
const oneOf = (id: number, name: string, options: readonly string[], subtypes: readonly number[]) => (direction: number): Effect =>
  ({ id, subtype: number(subtypes, direction), parts: [show(`${name}(${one(options, direction)})`)] });

// By the number of the effect. Those that only go from one slide to the next come out as the nearest that shapes have.
const EFFECTS: Readonly<Record<number, (direction: number) => Effect>> = {
  0: () => ({ id: 1 }),
  1: () => ({ id: 24, parts: [show('randombar(horizontal)')] }),
  2: oneOf(3, 'blinds', ['vertical', 'horizontal'], [5, 10]),
  3: oneOf(5, 'checkerboard', ['across', 'down'], [10, 5]),
  4: (direction) => { const from = number([RIGHT, DOWN, LEFT, UP, RIGHT + DOWN, LEFT + DOWN, RIGHT + UP, LEFT + UP], direction); return { id: 2, subtype: from, parts: OUTSIDE[from]! }; },
  5: () => ({ id: 9, parts: [show('dissolve')] }),
  6: plain(10, 'fade'),
  7: wipe,
  8: oneOf(14, 'randombar', ['horizontal', 'vertical'], [10, 5]),
  9: (direction) => oneOf(18, 'strips', ['upLeft', 'upRight', 'downLeft', 'downRight'], [9, 3, 12, 6])(direction - 4),
  10: wipe,
  11: oneOf(4, 'box', ['out', 'in'], [32, 16]),
  12: fly,
  13: oneOf(16, 'barn', ['outHorizontal', 'inHorizontal', 'outVertical', 'inVertical'], [42, 26, 37, 21]),
  14: (direction) => {
    const length = [0.5, 1, 2][direction] ?? 0.5;
    return { id: 11, length, parts: [{ type: 'set', duration: MOMENT, fill: 'hold', attribute: ['style.visibility'], to: 'hidden', start: [{ delay: length }] }] };
  },
  17: plain(8, 'diamond(out)', 32), 18: plain(13, 'plus(out)', 32), 19: plain(20, 'wedge'),
  26: (direction) => { const spokes = [1, 2, 3, 4, 8].includes(direction) ? direction : 1; return { id: 21, subtype: spokes, length: 2, parts: [show(`wheel(${spokes})`)] }; },
  27: plain(6, 'circle(out)', 32),
};

// The other way: the old numbers of what later versions have, as PowerPoint writes them. What moves shapes comes before
// what moves slides and looks the same; for fading, which only slides had, there is none.
const UP_TO = (count: number): number[] => Array.from({ length: count }, (_, i) => i);
const KNOWN: readonly (readonly [effect: number, directions: readonly number[]])[] = [
  [0, [0]], [12, UP_TO(16 + GROWING.length)], [10, UP_TO(4)], [2, UP_TO(2)], [3, UP_TO(2)], [5, [0]], [8, UP_TO(2)], [9, [4, 5, 6, 7]], [11, UP_TO(2)], [13, UP_TO(4)], [14, [0]],
  [1, [0]], [17, [0]], [18, [0]], [19, [0]], [26, [1, 2, 3, 4, 8]], [27, [0]],
];
const nameOf = (id: number, subtype = 0): string => `${id}.${subtype}`;
const OLD_NUMBERS: ReadonlyMap<string, readonly [effect: number, direction: number]> = new Map(KNOWN.flatMap(([effect, directions]) => directions.map((direction) => {
  const { id, subtype } = EFFECTS[effect]!(direction);
  return [nameOf(id, subtype), [effect, direction]] as const;
})));

// Without a number of its own an effect becomes one of just being there.
export const oldNumberOf = ({ id, subtype }: NonNullable<TimeNode['preset']>): readonly [effect: number, direction: number] => OLD_NUMBERS.get(nameOf(id, subtype)) ?? [0, 0];
