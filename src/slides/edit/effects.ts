// The animations to choose from, as PowerPoint writes them: each a preset of its class, by number, with what it does to
// the properties of the shape. Times are seconds.
import type { Color } from '../../core/color.ts';
import type { TimeNode, TimeTarget } from '../model.ts';

export type EffectClass = 'entrance' | 'exit' | 'emphasis' | 'path' | 'media';
export const CLASSES: Readonly<Record<EffectClass, string>> = { entrance: 'entr', exit: 'exit', emphasis: 'emph', path: 'path', media: 'mediacall' };

export interface EffectOptions {
  readonly direction?: string;             // one of those that the effect has; default its first
  readonly duration?: number;
  readonly color?: Color;                  // emphasis by color
  readonly path?: string;                  // 'custom' motion: 'M 0 0 L 0.25 0 E', in fractions of the slide
  readonly by?: number;                    // 'spin': degrees; 'growShrink': 1.5 is half as large again
}

interface Making {
  readonly target: TimeTarget;
  readonly duration: number;
  readonly out: boolean;
  readonly options: EffectOptions;
  readonly way: Way | undefined;
}
interface Way {
  readonly subtype: number;
  readonly filter?: string;                // for effects by a filter: what goes in its brackets
  readonly from?: readonly [x: string, y: string]; // for those that come from somewhere
}

export interface Effect {
  readonly id: number;                     // the number of the preset
  readonly name: string;
  readonly duration: number;
  readonly ways?: Readonly<Record<string, Way>>;
  readonly nodes: (making: Making) => TimeNode[];
}

// ---- what they are made of ----

const VISIBLE = ['style.visibility'];
const animate = (attribute: string, from: string | number, to: string | number, { target, duration }: Pick<Making, 'target' | 'duration'>): TimeNode => ({
  type: 'animate', steps: 'linear', valueType: 'number', duration, fill: 'hold', target, attribute: [attribute],
  keyframes: [{ at: 0, value: from }, { at: 1, value: to }],
});
const filter = (name: string) => ({ target, duration, out, way }: Making): TimeNode =>
  ({ type: 'effect', transition: out ? 'out' : 'in', effect: way?.filter ? `${name}(${way.filter})` : name, duration, target });

// What comes in is there from the start, what goes out is gone at the end.
const seen = ({ target, out, duration }: Making): TimeNode => ({
  type: 'set', duration: 0.001, fill: 'hold', start: [{ delay: out ? Math.max(0, duration - 0.001) : 0 }], target, attribute: VISIBLE, to: out ? 'hidden' : 'visible',
});
const passing = (...parts: readonly ((making: Making) => TimeNode)[]) => (making: Making): TimeNode[] => {
  const nodes = parts.map((part) => part(making));
  return making.out ? [...nodes, seen(making)] : [seen(making), ...nodes];
};
// A property between a value elsewhere and its own.
const between = (attribute: string, elsewhere: string | number, own = `#${attribute}`) => (making: Making): TimeNode =>
  (making.out ? animate(attribute, own, elsewhere, making) : animate(attribute, elsewhere, own, making));
const flying = (index: 0 | 1, attribute: string) => (making: Making): TimeNode => between(attribute, making.way!.from![index])(making);

const byFilter = (id: number, name: string, filterName: string, duration: number, ways?: Effect['ways']): Effect => ({ id, name, duration, ...(ways && { ways }), nodes: passing(filter(filterName)) });

const LINES = { horizontal: { subtype: 10, filter: 'horizontal' }, vertical: { subtype: 5, filter: 'vertical' } } as const;
const IN_OUT = { in: { subtype: 16, filter: 'in' }, out: { subtype: 32, filter: 'out' } } as const;
const SIDES: Effect['ways'] = {
  bottom: { subtype: 4, from: ['#ppt_x', '1+#ppt_h/2'] }, left: { subtype: 8, from: ['0-#ppt_w/2', '#ppt_y'] }, right: { subtype: 2, from: ['1+#ppt_w/2', '#ppt_y'] }, top: { subtype: 1, from: ['#ppt_x', '0-#ppt_h/2'] },
  bottomLeft: { subtype: 12, from: ['0-#ppt_w/2', '1+#ppt_h/2'] }, bottomRight: { subtype: 6, from: ['1+#ppt_w/2', '1+#ppt_h/2'] },
  topLeft: { subtype: 9, from: ['0-#ppt_w/2', '0-#ppt_h/2'] }, topRight: { subtype: 3, from: ['1+#ppt_w/2', '0-#ppt_h/2'] },
};

// ---- coming in and going out ----

const PASSING = {
  appear: { id: 1, name: 'Appear', duration: 0.001, nodes: ({ target, out }) => [{ type: 'set', duration: 0.001, fill: 'hold', start: [{ delay: 0 }], target, attribute: VISIBLE, to: out ? 'hidden' : 'visible' }] },
  fly: { id: 2, name: 'Fly In', duration: 0.5, ways: SIDES, nodes: passing(flying(0, 'ppt_x'), flying(1, 'ppt_y')) },
  blinds: byFilter(3, 'Blinds', 'blinds', 0.5, LINES),
  box: byFilter(4, 'Box', 'box', 0.5, IN_OUT),
  checkerboard: byFilter(5, 'Checkerboard', 'checkerboard', 0.5, { across: { subtype: 10, filter: 'across' }, down: { subtype: 5, filter: 'down' } }),
  circle: byFilter(6, 'Circle', 'circle', 2, IN_OUT),
  diamond: byFilter(8, 'Diamond', 'diamond', 2, IN_OUT),
  dissolve: byFilter(9, 'Dissolve', 'dissolve', 0.5),
  fade: byFilter(10, 'Fade', 'fade', 0.5),
  plus: byFilter(13, 'Plus', 'plus', 2, IN_OUT),
  randomBars: byFilter(14, 'Random Bars', 'randombar', 0.5, LINES),
  split: byFilter(16, 'Split', 'barn', 0.5, {
    verticalIn: { subtype: 21, filter: 'inVertical' }, verticalOut: { subtype: 37, filter: 'outVertical' }, horizontalIn: { subtype: 26, filter: 'inHorizontal' }, horizontalOut: { subtype: 42, filter: 'outHorizontal' },
  }),
  strips: byFilter(18, 'Strips', 'strips', 0.5, {
    leftDown: { subtype: 12, filter: 'downLeft' }, leftUp: { subtype: 9, filter: 'upLeft' }, rightDown: { subtype: 6, filter: 'downRight' }, rightUp: { subtype: 3, filter: 'upRight' },
  }),
  wedge: byFilter(20, 'Wedge', 'wedge', 2),
  wheel: byFilter(21, 'Wheel', 'wheel', 2, Object.fromEntries([1, 2, 3, 4, 8].map((spokes) => [String(spokes), { subtype: spokes, filter: String(spokes) }]))),
  wipe: byFilter(22, 'Wipe', 'wipe', 0.5, { bottom: { subtype: 4, filter: 'down' }, left: { subtype: 8, filter: 'left' }, right: { subtype: 2, filter: 'right' }, top: { subtype: 1, filter: 'up' } }),
  zoom: { id: 53, name: 'Zoom', duration: 0.5, ways: { in: { subtype: 16 } }, nodes: passing(between('ppt_w', 0), between('ppt_h', 0), filter('fade')) },
  growTurn: { id: 31, name: 'Grow & Turn', duration: 1, nodes: passing(between('ppt_w', 0), between('ppt_h', 0), (making) => (making.out ? animate('style.rotation', 0, 90, making) : animate('style.rotation', 90, 0, making)), filter('fade')) },
  float: { id: 42, name: 'Float In', duration: 1, nodes: passing(filter('fade'), between('ppt_x', '#ppt_x'), between('ppt_y', '#ppt_y+.1')) },
} satisfies Record<string, Effect>;

// ---- while it is there ----

const colored = (attribute: string, ...also: readonly (readonly [string, string])[]) => ({ target, duration, options }: Making): TimeNode[] => [
  { type: 'color', colorSpace: 'rgb', duration, fill: 'hold', target, attribute: [attribute], to: { color: options.color ?? { theme: 'accent2' } } },
  ...also.map(([name, to]): TimeNode => ({ type: 'set', duration, fill: 'hold', target, attribute: [name], to })),
];

const EMPHASIS = {
  fillColor: { id: 1, name: 'Fill Color', duration: 2, ways: { all: { subtype: 2 } }, nodes: colored('fillcolor', ['fill.type', 'solid'], ['fill.on', 'true']) },
  fontColor: { id: 3, name: 'Font Color', duration: 2, ways: { all: { subtype: 2 } }, nodes: colored('style.color') },
  growShrink: {
    id: 6, name: 'Grow/Shrink', duration: 2,
    nodes: ({ target, duration, options: { by = 1.5 } }) => [{ type: 'scale', duration, fill: 'hold', target, by: { x: by, y: by } }],
  },
  lineColor: { id: 7, name: 'Line Color', duration: 2, ways: { all: { subtype: 2 } }, nodes: colored('stroke.color', ['stroke.on', 'true']) },
  spin: { id: 8, name: 'Spin', duration: 2, nodes: ({ target, duration, options: { by = 360 } }) => [{ type: 'rotate', duration, fill: 'hold', target, attribute: ['r'], by }] },
  pulse: {
    id: 26, name: 'Pulse', duration: 0.5,
    nodes: ({ target, duration }) => [
      { type: 'effect', transition: 'out', effect: 'fade', duration, timeFilter: '0, 0; .2, .5; .8, .5; 1, 0', target },
      { type: 'scale', duration: duration / 2, autoReverse: true, fill: 'hold', target, by: { x: 1.05, y: 1.05 } },
    ],
  },
  teeter: {
    id: 32, name: 'Teeter', duration: 1,
    nodes: ({ target, duration }) => [2, -4, 4, -4, 2].map((by, i): TimeNode => ({ type: 'rotate', duration: duration / 5, fill: 'hold', start: [{ delay: (duration * i) / 5 }], target, attribute: ['r'], by })),
  },
} satisfies Record<string, Effect>;

// ---- on its way ----

const along = (path: string) => ({ target, duration, options }: Making): TimeNode[] =>
  [{ type: 'motion', path: options.path ?? path, origin: 'layout', duration, accelerate: 0.5, decelerate: 0.5, fill: 'hold', target, attribute: ['ppt_x', 'ppt_y'] }];
const PATH = {
  custom: { id: 0, name: 'Custom Path', duration: 2, nodes: along('M 0 0 L 0.25 0 E') },
  circle: { id: 1, name: 'Circle', duration: 2, nodes: along('M 0 0 C 0.069 0 0.125 0.056 0.125 0.125 C 0.125 0.194 0.069 0.25 0 0.25 C -0.069 0.25 -0.125 0.194 -0.125 0.125 C -0.125 0.056 -0.069 0 0 0 Z') },
  left: { id: 35, name: 'Left', duration: 2, nodes: along('M 0 0 L -0.25 0 E') },
  down: { id: 42, name: 'Down', duration: 2, nodes: along('M 0 0 L 0 0.25 E') },
  right: { id: 63, name: 'Right', duration: 2, nodes: along('M 0 0 L 0.25 0 E') },
  up: { id: 64, name: 'Up', duration: 2, nodes: along('M 0 0 L 0 -0.25 E') },
} satisfies Record<string, Effect>;

// ---- videos and sounds ----

const calling = (text: string) => ({ target }: Making): TimeNode[] => [{ type: 'command', command: { type: 'call', text }, duration: 0.001, fill: 'hold', target }];
const MEDIA = {
  play: { id: 1, name: 'Play', duration: 0.001, nodes: calling('playFrom(0.0)') },
  pause: { id: 2, name: 'Pause', duration: 0.001, nodes: calling('togglePause') },
  stop: { id: 3, name: 'Stop', duration: 0.001, nodes: calling('stop') },
} satisfies Record<string, Effect>;

export const EFFECTS: Readonly<Record<EffectClass, Readonly<Record<string, Effect>>>> = { entrance: PASSING, exit: PASSING, emphasis: EMPHASIS, path: PATH, media: MEDIA };

// The parts of an effect on something, and the number of its variant.
export function makeEffect(effectClass: EffectClass, name: string, target: TimeTarget, options: EffectOptions): { readonly nodes: readonly TimeNode[]; readonly preset: NonNullable<TimeNode['preset']> } {
  const effect = EFFECTS[effectClass][name];
  if (!effect) throw new RangeError(`There is no ${effectClass} effect ${name}`);
  const { ways = {}, duration } = effect, way = ways[options.direction ?? ''] ?? Object.values(ways)[0];
  return {
    nodes: effect.nodes({ target, duration: options.duration ?? duration, out: effectClass === 'exit', options, way }),
    preset: { class: CLASSES[effectClass], id: effect.id, subtype: way?.subtype ?? 0 },
  };
}

// Which of them an effect in a file is, if it is one of these.
export function effectOf({ preset }: TimeNode): { readonly effectClass: EffectClass; readonly name?: string; readonly direction?: string } | undefined {
  const effectClass = (Object.keys(CLASSES) as EffectClass[]).find((key) => CLASSES[key] === preset?.class);
  if (!preset || !effectClass) return undefined;
  const [name, effect] = Object.entries(EFFECTS[effectClass]).find(([, { id }]) => id === preset.id) ?? [];
  const direction = Object.entries(effect?.ways ?? {}).find(([, { subtype }]) => subtype === preset.subtype)?.[0];
  return { effectClass, ...(name && { name }), ...(direction && { direction }) };
}
