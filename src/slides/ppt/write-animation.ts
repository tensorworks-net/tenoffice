// The animations of a slide as the records that PowerPoint has had for them since 2002: the opposite of animation.ts.
// What PowerPoint 2000 and before have is in write-old-animation.ts.
import { resolveColor, type ColorContext } from '../../core/color.ts';
import type { Warning } from '../../core/document/document.ts';
import { bytes, concat, utf16, writeContainer, writeRecord } from '../../core/ole/records.ts';
import { readKept as elementsKept } from '../../core/package/kept.ts';
import { child, type XmlElement } from '../../core/package/xml.ts';
import type { Build, TimeCondition, TimeNode, TimeTarget, TimeValue, Timing } from '../model.ts';
import { animationHash, type OldRecord } from './animation-hash.ts';
import { SCHEME, T } from './names.ts';
import {
  ADDITIVE, BEHAVIORS, CHART_BUILDS, CHART_STEPS, CHILDREN, CLASSES, COMMANDS, DIAGRAM_BUILDS, EVENTS, FILLS, FOLLOWS, ITERATES, KIND, MODIFIER, NODE_TYPES, numberOf, OF, OF_BEHAVIOR,
  OF_NODE, OF_SHAPE, OF_SOUND, RESTARTS, STEPS, TARGET, TEXT_BUILDS, TM, VALUE_TYPES, WHEN, type Behavior,
} from './time-names.ts';

export interface AnimationContext {
  readonly shapes: ReadonlyMap<string, number>;                // the numbers of the shapes, by their ids
  readonly texts: ReadonlyMap<string, readonly number[]>;      // where the paragraphs of their texts end
  readonly colors: ColorContext;
  sound(media: string, name?: string): number;
  readonly old: readonly OldRecord[];                          // what is written for old versions
  readonly warn: (warning: Warning) => void;
}
interface Context extends AnimationContext { readonly nodes: ReadonlyMap<string, number> }

// A node is known by its place in the tree, counted from 1: the node, all in its children, all that follows from it.
function numbersOf(root: TimeNode): Map<string, number> {
  const numbers = new Map<string, number>();
  let last = 0;
  const visit = ({ id, children = [], followers = [] }: TimeNode): void => {
    last++;
    if (id !== undefined) numbers.set(id, last);
    for (const node of [...children, ...followers]) visit(node);
  };
  visit(root);
  return numbers;
}

// Goes with what later versions have added to the slide.
export function writeAnimations({ root, builds = [] }: Timing, given: AnimationContext): Uint8Array[] {
  const context: Context = { ...given, nodes: root ? numbersOf(root) : new Map() };
  return [
    writeRecord(T.HashCode, bytes('u4', animationHash(given.old))), ...(root ? [writeNode(root, context)] : []), writeContainer(T.BuildList, builds.flatMap((build) => writeBuild(build, context) ?? [])),
  ];
}

// The tree has no words for parts of SmartArt, for a single point of a chart, and for the lines of WordArt, which has no text
// for old versions. PowerPoint 2007 and later have the animations beside it as they are in their own files.
export function isBeyondTree({ root, builds = [] }: Timing, texts: AnimationContext['texts']): boolean {
  const isBeyond = ({ target: { shape = '', part, paragraphs, characters } = {}, children = [], followers = [] }: TimeNode): boolean =>
    (part !== undefined && ('diagram' in part || 'shape' in part || (part.series !== undefined && part.category !== undefined)))
    || ((paragraphs ?? characters) !== undefined && !texts.get(shape)?.length) || [...children, ...followers].some(isBeyond);
  return builds.some(({ type }) => type === 'graphic') || (root !== undefined && isBeyond(root));
}

// Animations can outlive the shapes that they were for. Then they end here, with all that has nothing left to do.
export function livingTiming({ root, builds, ...rest }: Timing, shapes: AnimationContext['shapes']): Timing | undefined {
  const tree = root && withoutGone(root, shapes), left = builds?.filter(({ shape }) => shapes.has(shape));
  return tree || left?.length ? { ...rest, ...(tree && { root: tree }), ...(left?.length && { builds: left }) } : undefined;
}

function withoutGone(node: TimeNode, shapes: AnimationContext['shapes']): TimeNode | undefined {
  const isGone = (target: TimeTarget | undefined): boolean => target?.shape !== undefined && !shapes.has(target.shape);
  if (isGone(node.target) || node.start?.some(({ target }) => isGone(target))) return undefined;
  const kept = (list: readonly TimeNode[]): readonly TimeNode[] => {
    const left = list.map((child) => withoutGone(child, shapes));
    return left.every((child, i) => child === list[i]) ? list : left.filter((child) => child !== undefined);
  };
  const { children, followers } = node, left = children && kept(children), after = followers && kept(followers);
  if (left === children && after === followers) return node;
  return left?.length || !children?.length ? { ...node, ...(left && { children: left }), ...(after && { followers: after }) } : undefined;
}

const EVER = -1;
const time = (value: number | 'indefinite' | undefined): number => (value === 'indefinite' ? EVER : Math.round((value ?? 0) * 1000));

// ---- nodes ----

const FILL = 1, RESTART = 2, TYPE = 8, DURATION = 16;

const isBehavior = (type: TimeNode['type']): type is Behavior => type in BEHAVIORS;

function writeNode(node: TimeNode, context: Context, type: number = TM.Tree): Uint8Array {
  const { type: does, duration, restart, fill, iterate, children = [], followers = [] } = node, media = does === 'audio' || does === 'video', kept = readKept(node);
  const kind = isBehavior(does) ? KIND.behavior : media ? KIND.media : does === 'sequence' ? KIND.sequence : KIND.parallel;
  const flags = (fill ? FILL : 0) | (restart ? RESTART : 0) | (kind ? TYPE : 0) | (duration === undefined ? 0 : DURATION);
  const atom = bytes('i4', 0, numberOf(RESTARTS, restart), kind, numberOf(FILLS, fill === 'freeze' ? 'hold' : fill), 0, 0, time(duration), flags);
  return writeContainer(type, [
    writeRecord(TM.Node, atom), writeContainer(TM.Properties, writeNodeProps(node, kept)), ...(isBehavior(does) ? [writeBehavior(does, node, kept, context)] : []),
    ...(media && node.target ? [writeTarget(node.target, context, does === 'video' ? TARGET.video : TARGET.audio)] : []), ...(iterate ? [writeIterate(iterate)] : []),
    ...(kind === KIND.sequence ? [writeRecord(TM.Sequence, bytes('u4', node.concurrent ? 1 : 0, kept.own['nextAc'] === 'seek' ? 1 : 0, kept.own['prevAc'] === 'skipTimed' ? 1 : 0, 0,
      (node.concurrent === undefined ? 0 : 1) | (kept.own['nextAc'] ? 2 : 0) | (kept.own['prevAc'] ? 4 : 0)))] : []),
    ...writeConditions(node, context), ...writeModifiers(node), ...followers.map((each) => writeNode(each, context, TM.Follower)), ...children.map((each) => writeNode(each, context)),
  ], 1);
}

// What the model has no property for, see `writeKept` in animation.ts.
interface Kept { readonly time: Readonly<Record<string, string>>; readonly own: Readonly<Record<string, string>>; readonly behavior: Readonly<Record<string, string>> }

function readKept({ extra }: TimeNode): Kept {
  const [element] = (extra && elementsKept(extra)) || [], behavior = child(element, 'p:cBhvr') ?? child(element, 'p:cMediaNode');
  return { time: child(behavior ?? element, 'p:cTn')?.attributes ?? {}, own: element?.attributes ?? {}, behavior: behavior?.attributes ?? {} };
}

function writeNodeProps({ nodeType, preset, group, follows, followers, afterEffect, timeFilter, media }: TimeNode, { time: timed }: Kept): Uint8Array[] {
  const type = numberOf(NODE_TYPES, nodeType), { volume, muted, slides, showWhenStopped, fullScreen } = media ?? {}, event = timed['evtFilter'];
  return [
    ...(timed['display'] === '0' ? [variant(OF_NODE.hidden, 1)] : []), ...(follows ? [variant(OF_NODE.follows, numberOf(FOLLOWS, follows))] : []), ...(type ? [variant(OF_NODE.nodeType, type)] : []),
    ...(preset ? [variant(OF_NODE.preset, preset.id), variant(OF_NODE.presetSubtype, preset.subtype ?? 0), variant(OF_NODE.presetClass, numberOf(CLASSES as readonly (string | undefined)[], preset.class))] : []),
    ...(afterEffect ? [variant(OF_NODE.afterEffect, true)] : []), ...(timed['nodePh'] === '1' ? [variant(OF_NODE.placeholder, true)] : []),
    ...(group === undefined ? [] : [variant(OF_NODE.group, group)]), ...(slides === undefined ? [] : [variant(OF_NODE.slides, slides)]), ...(timeFilter ? [variant(OF_NODE.timeFilter, timeFilter)] : []),
    ...(event ? [variant(OF_NODE.eventFilter, event)] : []), ...(showWhenStopped === false ? [variant(OF_NODE.hideWhenStopped, true)] : []), ...(volume === undefined ? [] : [variant(OF_NODE.volume, volume, FLOAT)]),
    ...(muted ? [variant(OF_NODE.muted, true)] : []), ...(fullScreen ? [variant(OF_NODE.fullScreen, true)] : []),
  ];
}

function writeModifiers({ repeat, repeatDuration, speed, accelerate, decelerate, autoReverse }: TimeNode): Uint8Array[] {
  const ENDLESS = 3.4028234663852886e38, float = (kind: number, value: number | 'indefinite' | undefined, scale = 1): Uint8Array[] =>
    (value === undefined ? [] : [writeRecord(TM.Modifier, concat([bytes('u4', kind), float32(value === 'indefinite' ? ENDLESS : value * scale)]))]);
  return [
    ...float(MODIFIER.repeat, repeat), ...float(MODIFIER.repeatDuration, repeatDuration, 1000), ...float(MODIFIER.speed, speed), ...float(MODIFIER.accelerate, accelerate),
    ...float(MODIFIER.decelerate, decelerate), ...(autoReverse === undefined ? [] : float(MODIFIER.autoReverse, autoReverse ? 1 : 0)),
  ];
}

const writeIterate = ({ by, backwards, delay }: NonNullable<TimeNode['iterate']>): Uint8Array => writeRecord(TM.Iterate, concat([
  float32(typeof delay === 'number' ? delay * 1000 : delay.share * 100), bytes('u4', numberOf(ITERATES, by), backwards ? 0 : 1, typeof delay === 'number' ? 0 : 1, 15),
]));

// ---- conditions and targets ----

function writeConditions(node: TimeNode, context: Context): Uint8Array[] {
  const list = (when: 'start' | 'end' | 'next' | 'previous' | 'endSync', conditions: readonly TimeCondition[] = []): Uint8Array[] =>
    conditions.map((condition) => writeContainer(TM.Conditions, writeCondition(condition, context), WHEN[when]));
  return [...list('next', node.next), ...list('previous', node.previous), ...list('start', node.start), ...list('end', node.end), ...list('endSync', node.endSync && [node.endSync])];
}

function writeCondition({ event, delay, target, node, children }: TimeCondition, context: Context): Uint8Array[] {
  const of = target ? OF.target : node !== undefined ? OF.node : children ? OF.children : OF.nothing;
  const id = node !== undefined ? context.nodes.get(node) ?? 0 : children ? numberOf(CHILDREN, children) : 0, happens = numberOf(EVENTS as readonly (string | undefined)[], event);
  return [writeRecord(TM.Condition, bytes('i4', of, happens, id, time(delay))), ...(target ? [writeTarget(target, context)] : [])];
}

const NO_SOUND = 0, NO_SHAPE = 0;

// `whole` is what a target is that has no parts: a shape, or one that is played.
function writeTarget(target: TimeTarget, context: Context, whole: number = TARGET.shape): Uint8Array {
  const { shape, background, paragraphs, characters, part, sound } = target, ends = context.texts.get(shape ?? '') ?? [];
  const visual = (type: number, of: number, id: number, first = -1, last = -1) => writeContainer(TM.Target, [writeRecord(T.VisualShape, bytes('i4', type, of, id, first, last))]);
  if (sound) {
    if (sound.media === undefined) context.warn({ message: 'A sound of an animation was left out: a .ppt file has no place for one that is somewhere else' });
    return visual(TARGET.audio, OF_SOUND, sound.media === undefined ? NO_SOUND : context.sound(sound.media, sound.name));
  }
  const id = shape === undefined ? undefined : context.shapes.get(shape) ?? NO_SHAPE;
  if (id === undefined) return writeContainer(TM.Target, [writeRecord(T.VisualPage, bytes('u4', 1))]);
  if (background) return visual(TARGET.background, OF_SHAPE, id);
  if (characters && ends.length) return visual(TARGET.text, OF_SHAPE, id, ...characters);
  if (paragraphs && ends.length) return visual(TARGET.text, OF_SHAPE, id, (ends[paragraphs[0] - 1] ?? -1) + 1, (ends[Math.min(paragraphs[1], ends.length - 1)] ?? 0) + 1);
  if (part && !('diagram' in part) && !('shape' in part)) return visual(TARGET.chart, OF_SHAPE, id, numberOf(CHART_STEPS as readonly (string | undefined)[], part.step), (part.series ?? part.category ?? -1) + 1);
  return visual(whole, OF_SHAPE, id);
}

// ---- what a node does ----

function writeBehavior(type: Behavior, node: TimeNode, kept: Kept, context: Context): Uint8Array {
  const { target, attribute = type === 'effect' || type === 'command' ? undefined : [], additive } = node, [container, atom] = BEHAVIORS[type], own = OWN[type](node, kept, context);
  const names = attribute?.length ? [writeContainer(TM.Names, attribute.map((name) => variant(0, name)), 1)] : [], props = [
    ...(kept.behavior['rctx'] ? [variant(OF_BEHAVIOR.runtime, kept.behavior['rctx'])] : []), ...(own.props ?? []), ...(kept.behavior['override'] === 'childStyle' ? [variant(OF_BEHAVIOR.override, 1)] : []),
  ];
  const common = writeContainer(TM.Behavior, [
    writeRecord(TM.BehaviorAtom, bytes('u4', (additive ? 1 : 0) | (names.length ? 4 : 0), numberOf(ADDITIVE as readonly (string | undefined)[], additive), 0, 0)), ...names,
    ...(props.length ? [writeContainer(TM.Properties, props)] : []), writeTarget(target ?? {}, context),
  ]);
  return writeContainer(container, [writeRecord(atom, own.atom), ...(own.parts ?? []), common]);
}

interface Own { readonly atom: Uint8Array; readonly parts?: readonly Uint8Array[]; readonly props?: readonly Uint8Array[] }

const ENDS = [['by', 1], ['from', 2], ['to', 3]] as const;     // also in the order of their bits
const used = (node: TimeNode): number => ENDS.reduce((bits, [end], i) => bits | (node[end] === undefined ? 0 : 1 << i), 0);
const textOf = (value: TimeValue | undefined): string | number | boolean | undefined => (typeof value === 'object' ? undefined : value);

const OWN: Readonly<Record<Behavior, (node: TimeNode, kept: Kept, context: Context) => Own>> = {
  animate(node) {
    const { steps, valueType, keyframes } = node, parts: Uint8Array[] = [];
    for (const [end, instance] of ENDS) if (node[end] !== undefined) parts.push(variant(instance, String(textOf(node[end]) ?? '')));
    if (keyframes) parts.push(writeContainer(TM.Keyframes, keyframes.flatMap(({ at, value, formula }) => [
      writeRecord(TM.Keyframe, bytes('i4', at === 'indefinite' ? -1000 : Math.round(at * 1000))), variant(0, textOf(value) ?? '', FLOAT), variant(1, formula ?? ''),
    ])));
    return { atom: bytes('u4', numberOf(STEPS, steps, 1), used(node) | (steps ? 8 : 0) | (keyframes ? 16 : 0) | (valueType ? 32 : 0), numberOf(VALUE_TYPES, valueType, 1)), parts };
  },
  color(node, _kept, { colors }) {
    const { colorSpace, direction } = node;
    return {
      atom: concat([bytes('u4', used(node) | (colorSpace ? 8 : 0) | (direction ? 16 : 0)), ...ENDS.map(([end]) => writeColorValue(node[end], end === 'by' && colorSpace === 'hsl', colors))]),
      props: [...(colorSpace ? [variant(OF_BEHAVIOR.colorSpace, colorSpace === 'hsl' ? 1 : 0)] : []), ...(direction ? [variant(OF_BEHAVIOR.direction, direction === 'counterclockwise' ? 1 : 0)] : [])],
    };
  },
  effect: ({ transition, effect }) => ({ atom: bytes('u4', (transition && transition !== 'none' ? 1 : 0) | (effect ? 2 : 0), transition === 'out' ? 1 : 0), ...(effect && { parts: [variant(1, effect)] }) }),
  motion(node, { own }) {
    const { path, origin, center } = node, angle = own['rAng'], points = own['ptsTypes'], mode = own['pathEditMode'], turned = center !== undefined && angle !== undefined;
    return {
      atom: concat([bytes('u4', used(node) | (origin ? 8 : 0) | (path === undefined ? 0 : 16) | (turned ? 64 : 0) | (points ? 128 : 0)), ...writePoints(node, 1), bytes('u4', origin === 'layout' ? 2 : 0)]),
      ...(path !== undefined && { parts: [variant(1, path)] }),
      props: [
        ...(mode ? [variant(OF_BEHAVIOR.editRelative, mode === 'relative')] : []),
        ...(turned ? [variant(OF_BEHAVIOR.angle, Number(angle) / 60000, FLOAT), variant(OF_BEHAVIOR.centerX, center.x, FLOAT), variant(OF_BEHAVIOR.centerY, center.y, FLOAT)] : []),
        ...(points ? [variant(OF_BEHAVIOR.points, points)] : []),
      ],
    };
  },
  rotate: (node) => ({ atom: concat([bytes('u4', used(node)), ...ENDS.map(([end]) => float32(Number(textOf(node[end]) ?? 0))), bytes('u4', 0)]) }),
  scale: (node, { own }) => ({ atom: concat([bytes('u4', used(node) | (own['zoomContents'] ? 8 : 0)), ...writePoints(node, 100), bytes('u4', own['zoomContents'] === '0' ? 0 : 1)]) }),
  set: ({ to }) => ({ atom: bytes('u4', to === undefined ? 0 : 1, 1), ...(to !== undefined && { parts: [variant(1, String(textOf(to) ?? ''))] }) }),
  command: ({ command }) => ({ atom: bytes('u4', 3, numberOf(COMMANDS, command?.type, 1)), parts: [variant(1, command?.text ?? '')] }),
};

const writePoints = (node: TimeNode, whole: number): Uint8Array[] => ENDS.flatMap(([end]) => {
  const value = node[end], { x, y } = typeof value === 'object' && 'x' in value ? value : { x: 0, y: 0 };
  return [float32(x * whole), float32(y * whole)];
});

function writeColorValue(value: TimeValue | undefined, hsl: boolean, colors: ColorContext): Uint8Array {
  if (typeof value === 'object' && 'channels' in value) {
    const [a, b, c] = value.channels;
    return bytes('i4', hsl ? 1 : 0, ...[hsl ? a / 360 : a, b, c].map((share) => Math.round(share * 255)));
  }
  if (typeof value !== 'object' || !('color' in value)) return bytes('i4', 0, 0, 0, 0);
  const { color } = value, index = 'theme' in color && !color.changes?.length ? SCHEME.findIndex((name) => name === color.theme) : -1;
  return index >= 0 ? bytes('i4', 2, index, 0, 0) : bytes('i4', 0, ...resolveColor(color, colors).slice(0, 3).map(Math.round));
}

// ---- variants ----

const FLOAT = true;

function float32(value: number): Uint8Array {
  const data = new Uint8Array(4);
  new DataView(data.buffer).setFloat32(0, value, true);
  return data;
}

// A value with what kind it is before it. Numbers are whole ones, unless they are said to be not.
function variant(instance: number, value: string | number | boolean, float = false): Uint8Array {
  const data = typeof value === 'boolean' ? bytes('u1', 0, value ? 1 : 0) : typeof value === 'string' ? concat([bytes('u1', 3), utf16(value, true)])
    : concat([bytes('u1', float ? 2 : 1), float ? float32(value) : bytes('i4', Math.round(value))]);
  return writeRecord(TM.Variant, data, { instance });
}

// ---- builds ----

const BUILD = { text: 1, chart: 2, diagram: 3 } as const;

function writeBuild({ type, shape, group, by, level, background, backwards, after, expanded }: Build, context: Context): Uint8Array | undefined {
  const id = context.shapes.get(shape);
  if (id === undefined || type === 'graphic') return undefined;
  const common = writeRecord(T.Build, bytes('u4 u4 u4 u1 u1 u2', BUILD[type], group, id, 1, expanded ? 1 : 0, 0));
  if (type === 'text') {
    const data = bytes('u4 u4 u1 u1 u1 u1 u4', numberOf(TEXT_BUILDS as readonly string[], by, 3), level ?? 1, background ? 1 : 0, backwards ? 1 : 0, 0, after === undefined ? 0 : 1, typeof after === 'number' ? Math.round(after * 1000) : 0);
    return writeContainer(T.ParaBuild, [common, writeRecord(T.ParaBuildAtom, data, { version: 1 })]);
  }
  if (type === 'chart') return writeContainer(T.ChartBuild, [common, writeRecord(T.ChartBuildAtom, bytes('u4 u1 u1 u2', numberOf(CHART_BUILDS as readonly string[], by), background === false ? 0 : 1, 0, 0))]);
  return writeContainer(T.DiagramBuild, [common, writeRecord(T.DiagramBuildAtom, bytes('u4', numberOf(DIAGRAM_BUILDS as readonly string[], by)))]);
}
