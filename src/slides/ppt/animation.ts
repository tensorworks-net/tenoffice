// The animations of a slide. Since PowerPoint 2002 they are a tree of time nodes (MS-PPT 2.8.15) that says the same as
// p:timing in PresentationML; before, each shape said for itself how it comes in (2.8.2), which old-animation.ts reads.
import type { Color } from '../../core/color.ts';
import { Reader } from '../../core/image/reader.ts';
import { findRecord, readUtf16, records, type OleRecord } from '../../core/ole/records.ts';
import { serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Build, TimeCondition, TimeNode, TimeTarget, TimeValue, Timing } from '../model.ts';
import { animationHash, isAnimated, isPlayed, type OldRecord } from './animation-hash.ts';
import { T } from './names.ts';
import type { Objects } from './objects.ts';
import { readOldAnimations, readOldRecord } from './old-animation.ts';
import type { PageShapes } from './shapes.ts';
import { schemeColor } from './scheme.ts';
import {
  ADDITIVE, BEHAVIORS, CHART_BUILDS, CHART_STEPS, CHILDREN, CLASSES, COMMANDS, DIAGRAM_BUILDS, EVENTS, FILLS, FOLLOWS, ITERATES, KIND, MODIFIER, NODE_TYPES, OF, OF_BEHAVIOR,
  OF_NODE, OF_SOUND, RESTARTS, STEPS, TARGET, TEXT_BUILDS, TM, VALUE_TYPES, WHEN, type Behavior,
} from './time-names.ts';

type Mutable<V> = { -readonly [K in keyof V]: V[K] };
type Node = Mutable<TimeNode>;

interface Context {
  readonly page: PageShapes;
  readonly objects: Objects;
  last: number;                            // the number of a node is its place in the tree: conditions refer to it
}

export function readAnimations(added: readonly OleRecord[], page: PageShapes, objects: Objects): Timing | undefined {
  const tree = findRecord(added, TM.Tree), list = findRecord(added, T.BuildList), context: Context = { page, objects, last: 0 };
  if (isStale(readerOf(added, T.HashCode, 4)?.u32(), page)) return readOldAnimations(page, objects);
  try {
    const root = tree && readNode(tree, context), builds = list ? records(list).flatMap((build) => readBuild(build, context) ?? []) : [];
    // A slide without animations has a tree too, of nothing.
    if (root?.children?.length || builds.length) return { ...(root && { root }), ...(builds.length > 0 && { builds }) };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // of damaged data, or of nodes in nodes without end
  }
  return readOldAnimations(page, objects);
}

// An old version has changed the animations after a later one had written the tree. PowerPoint does not look at it then.
function isStale(hash: number | undefined, { shapes, ids, clients }: PageShapes): boolean {
  if (hash === undefined) return false;
  const numbers = new Map([...ids].map(([number, id]) => [id, number])), records: OldRecord[] = [], played: OldRecord[] = [];
  for (const shape of shapes) {
    const data = readOldRecord(clients.get(shape.id)), number = numbers.get(shape.id) ?? 0;
    if (data && isAnimated(data)) records.push({ shape: number, data });
    else if (isPlayed(shape)) played.push({ shape: number });
  }
  return animationHash(records) !== hash && animationHash([...records, ...played]) !== hash;
}

const readerOf = (list: readonly OleRecord[], type: number, size: number): Reader | undefined => {
  const data = findRecord(list, type)?.data;
  return data && data.length >= size ? new Reader(data) : undefined;
};
// Milliseconds, where -1 is for ever.
const time = (value: number): number | 'indefinite' => (value === -1 ? 'indefinite' : value / 1000);

// ---- nodes ----

function readNode(record: OleRecord, context: Context): TimeNode | undefined {
  const parts = records(record), atom = readerOf(parts, TM.Node, 32);
  if (!atom) return undefined;
  const [, restart, kind, fill, , , duration, flags] = atom.list(8, 4, () => atom.i32()) as [number, number, number, number, number, number, number, number];
  const props = readVariants(findRecord(parts, TM.Properties)), id = String(++context.last), behavior = kind === KIND.behavior ? behaviorOf(parts) : undefined;
  const node: Node = { type: kind === KIND.sequence ? 'sequence' : behavior ?? 'parallel', id };
  if (kind === KIND.media) Object.assign(node, readMediaNode(parts, props, context));
  if (flags & 16) node.duration = time(duration);
  if (flags & 2 && RESTARTS[restart]) node.restart = RESTARTS[restart];
  if (flags & 1 && FILLS[fill]) node.fill = FILLS[fill];
  const kept: { time?: Record<string, string>; own?: Record<string, string>; behavior?: Record<string, string>; duty?: XmlElement } = {};
  Object.assign(node, readNodeProps(props));
  readModifiers(parts, node);
  Object.assign(node, readConditions(parts, context));
  const iterate = readerOf(parts, TM.Iterate, 20), sequence = readerOf(parts, TM.Sequence, 20);
  if (iterate) node.iterate = readIterate(iterate);
  if (sequence && kind === KIND.sequence) {
    const [concurrent, next, previous, , used] = sequence.list(5, 4, () => sequence.i32()) as [number, number, number, number, number];
    if (used & 1) node.concurrent = concurrent === 1;
    const own = { ...(used & 2 && next === 1 && { nextAc: 'seek' }), ...(used & 4 && previous === 1 && { prevAc: 'skipTimed' }) };
    if (Object.keys(own).length) kept.own = own;
  }
  if (props.get(OF_NODE.hidden) === 1) kept.time = { ...kept.time, display: '0' };
  if (props.get(OF_NODE.placeholder) === true) kept.time = { ...kept.time, nodePh: '1' };
  if (typeof props.get(OF_NODE.eventFilter) === 'string') kept.time = { ...kept.time, evtFilter: String(props.get(OF_NODE.eventFilter)) };
  if (behavior) {
    const duty = findRecord(parts, BEHAVIORS[behavior][0])!, more = readBehavior(behavior, records(duty), node, context);
    if (more.own) kept.own = more.own;
    if (more.behavior) kept.behavior = more.behavior;
  }
  const extra = writeKept(node.type, kept);
  if (extra) node.extra = extra;
  const inner = (type: number): readonly TimeNode[] => parts.filter((part) => part.type === type).flatMap((part) => readNode(part, context) ?? []);
  const children = inner(TM.Tree), followers = inner(TM.Follower);
  if (children.length) node.children = children;
  if (followers.length) node.followers = followers;
  return node;
}

const behaviorOf = (parts: readonly OleRecord[]): Behavior | undefined =>
  (Object.keys(BEHAVIORS) as Behavior[]).find((name) => parts.some(({ type }) => type === BEHAVIORS[name][0]));

function readNodeProps(props: Variants): Partial<Node> {
  const number = (name: number): number | undefined => { const value = props.get(name); return typeof value === 'number' ? value : undefined; };
  const kind = CLASSES[number(OF_NODE.presetClass) ?? 0], subtype = number(OF_NODE.presetSubtype), filter = props.get(OF_NODE.timeFilter);
  const nodeType = NODE_TYPES[number(OF_NODE.nodeType) ?? 0], group = number(OF_NODE.group), follows = FOLLOWS[number(OF_NODE.follows) ?? -1];
  return {
    ...(kind && { preset: { class: kind, id: number(OF_NODE.preset) ?? 0, ...(subtype !== undefined && { subtype }) } }), ...(nodeType && { nodeType }),
    ...(group !== undefined && { group }), ...(follows && { follows }), ...(props.get(OF_NODE.afterEffect) === true && { afterEffect: true }),
    ...(typeof filter === 'string' && filter && { timeFilter: filter }),
  };
}

function readModifiers(parts: readonly OleRecord[], node: Node): void {
  for (const { type, data } of parts) {
    if (type !== TM.Modifier || data.length < 8) continue;
    const view = new DataView(data.buffer, data.byteOffset), value = view.getFloat32(4, true), endless = !(Math.abs(value) < 3e38);
    switch (view.getInt32(0, true)) {
      case MODIFIER.repeat: node.repeat = endless ? 'indefinite' : value; break;
      case MODIFIER.repeatDuration: node.repeatDuration = endless ? 'indefinite' : value / 1000; break;
      case MODIFIER.speed: if (!endless) node.speed = value; break;
      case MODIFIER.accelerate: if (!endless) node.accelerate = value; break;
      case MODIFIER.decelerate: if (!endless) node.decelerate = value; break;
      case MODIFIER.autoReverse: node.autoReverse = view.getInt32(4, true) !== 0; break;
    }
  }
}

function readIterate(reader: Reader): NonNullable<TimeNode['iterate']> {
  const interval = reader.f32(), [by, direction, unit, used] = reader.list(4, 4, () => reader.i32()) as [number, number, number, number];
  return { by: ITERATES[by] ?? 'element', ...(used & 1 && direction === 0 && { backwards: true }), delay: unit === 1 ? { share: interval / 100 } : interval / 1000 };
}

// ---- conditions and targets ----

function readConditions(parts: readonly OleRecord[], context: Context): Partial<Node> {
  const result: Partial<Record<keyof typeof WHEN, TimeCondition[]>> = {};
  for (const part of parts) {
    const when = part.type === TM.Conditions ? (Object.keys(WHEN) as (keyof typeof WHEN)[]).find((name) => WHEN[name] === part.instance) : undefined;
    const condition = when && readCondition(records(part), context);
    if (condition) (result[when] ??= []).push(condition);
  }
  const { endSync, ...others } = result;
  return { ...others, ...(endSync && { endSync: endSync[0]! }) };
}

function readCondition(parts: readonly OleRecord[], context: Context): TimeCondition | undefined {
  const atom = readerOf(parts, TM.Condition, 16);
  if (!atom) return undefined;
  const [of, happens, id, delay] = atom.list(4, 4, () => atom.i32()) as [number, number, number, number];
  const event = EVENTS[happens], target = of === OF.target ? readTarget(findRecord(parts, TM.Target), context) : undefined, children = of === OF.children ? CHILDREN[id] : undefined;
  return { ...(event && { event }), delay: time(delay), ...(target && { target }), ...(of === OF.node && { node: String(id) }), ...(children && { children }) };
}

function readTarget(record: OleRecord | undefined, { page, objects }: Context): TimeTarget | undefined {
  const parts = record ? records(record) : [], data = findRecord(parts, T.VisualShape)?.data;
  if (!data) return parts.some(({ type }) => type === T.VisualPage) ? { slide: true } : undefined;
  if (data.length < 20) return undefined;
  const view = new DataView(data.buffer, data.byteOffset), [type, of, id, first, last] = [0, 4, 8, 12, 16].map((at) => view.getInt32(at, true)) as [number, number, number, number, number];
  if (of === OF_SOUND) {
    const sound = objects.sounds.get(id);
    return sound && { sound };
  }
  const shape = page.ids.get(id >>> 0) ?? String(id >>> 0);
  if (type === TARGET.background) return { shape, background: true };
  if (type === TARGET.text) return { shape, ...readRange(first, last, page.texts.get(shape)?.ends) };
  if (type === TARGET.allText) return { shape, paragraphs: [0, Math.max(0, (page.texts.get(shape)?.ends.length ?? 1) - 1)] };
  if (type === TARGET.chart) return { shape, part: last > 0 && CHART_STEPS[first] ? { series: last - 1, step: CHART_STEPS[first] } : { step: 'gridLegend' } };
  return { shape };
}

// A range is of whole paragraphs, as a rule: up to the mark at the end of the last one.
function readRange(first: number, last: number, ends: readonly number[] = []): Pick<TimeTarget, 'paragraphs' | 'characters'> {
  const from = first === 0 ? 0 : ends.indexOf(first - 1) + 1, to = ends.findIndex((end) => end === last || end === last - 1);
  return (first === 0 || from > 0) && to >= from ? { paragraphs: [from, to] } : { characters: [first, last] };
}

function readMediaNode(parts: readonly OleRecord[], props: Variants, context: Context): Partial<Node> {
  const target = readTarget(findRecord(parts, TM.Target), context), volume = props.get(OF_NODE.volume), slides = props.get(OF_NODE.slides);
  const visual = findRecord(records(findRecord(parts, TM.Target)?.data ?? new Uint8Array()), T.VisualShape)?.data[0];
  const shown = target?.shape === undefined ? undefined : context.page.shapes.find(({ id }) => id === target.shape);
  const media = {
    ...(typeof volume === 'number' && { volume }), ...(props.get(OF_NODE.muted) === true && { muted: true }), ...(typeof slides === 'number' && { slides }),
    ...(props.get(OF_NODE.hideWhenStopped) === true && { showWhenStopped: false }), ...(props.get(OF_NODE.fullScreen) === true && { fullScreen: true }),
  };
  const video = visual === TARGET.video || (visual !== TARGET.audio && shown?.type === 'picture' && shown.media?.kind === 'video');
  return { type: video ? 'video' : 'audio', ...(target && { target }), ...(Object.keys(media).length > 0 && { media }) };
}

// ---- what a node does ----

type More = { own?: Record<string, string>; behavior?: Record<string, string> };

function readBehavior(type: Behavior, parts: readonly OleRecord[], node: Node, context: Context): More {
  const common = findRecord(parts, TM.Behavior), inner = common ? records(common) : [], atom = readerOf(inner, TM.BehaviorAtom, 16), more: { own: Record<string, string>; behavior: Record<string, string> } = { own: {}, behavior: {} };
  const target = readTarget(findRecord(inner, TM.Target), context), names = findRecord(inner, TM.Names), props = readVariants(findRecord(inner, TM.Properties));
  if (target) node.target = target;
  if (atom) {
    const flags = atom.u32(), additive = ADDITIVE[atom.u32()];
    if (flags & 1 && additive) node.additive = additive;
  }
  const attribute = names ? records(names).flatMap(({ data }) => { const name = readVariant(data); return typeof name === 'string' && name ? [name] : []; }) : [];
  if (attribute.length && type !== 'effect' && type !== 'command') node.attribute = attribute;
  if (props.get(OF_BEHAVIOR.override) === 1) more.behavior['override'] = 'childStyle';
  if (typeof props.get(OF_BEHAVIOR.runtime) === 'string') more.behavior['rctx'] = String(props.get(OF_BEHAVIOR.runtime));
  try {
    OWN[type](parts, node, props, more.own);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return more;
}

const textAt = (parts: readonly OleRecord[], instance: number): string | undefined => {
  const record = findRecord(parts, TM.Variant, instance), value = record && readVariant(record.data);
  return value === undefined ? undefined : String(value);
};
const atomOf = (parts: readonly OleRecord[], type: Behavior): Reader => {
  const record = findRecord(parts, BEHAVIORS[type][1]);
  if (!record) throw new RangeError('Nothing is said about the animation');
  return new Reader(record.data);
};
const ENDS = [['by', 1], ['from', 2], ['to', 3]] as const; // also in the order of their bits

const OWN: Readonly<Record<Behavior, (parts: readonly OleRecord[], node: Node, props: Variants, own: Record<string, string>) => void>> = {
  animate(parts, node) {
    const atom = atomOf(parts, 'animate'), steps = STEPS[atom.u32()], flags = atom.u32(), valueType = VALUE_TYPES[atom.u32()];
    if (flags & 8 && steps) node.steps = steps;
    if (flags & 32 && valueType) node.valueType = valueType;
    for (const [i, [end, instance]] of ENDS.entries()) {
      const value = flags & (1 << i) ? textAt(parts, instance) : undefined;
      if (value !== undefined) node[end] = value;
    }
    const list = flags & 16 ? findRecord(parts, TM.Keyframes) : undefined;
    if (list) node.keyframes = readKeyframes(records(list));
  },
  color(parts, node, props) {
    const atom = atomOf(parts, 'color'), flags = atom.u32();
    for (const [i, [end]] of ENDS.entries()) {
      const value = readColorValue(atom.sub(16), end === 'by');
      if (flags & (1 << i) && value) node[end] = value;
    }
    if (flags & 8) node.colorSpace = props.get(OF_BEHAVIOR.colorSpace) === 1 ? 'hsl' : 'rgb';
    if (flags & 16) node.direction = props.get(OF_BEHAVIOR.direction) === 1 ? 'counterclockwise' : 'clockwise';
  },
  effect(parts, node) {
    const atom = atomOf(parts, 'effect'), flags = atom.u32(), out = atom.u32() === 1, effect = flags & 2 ? textAt(parts, 1) : undefined;
    if (flags & 1) node.transition = out ? 'out' : 'in';
    if (effect) node.effect = effect;
  },
  motion(parts, node, props, own) {
    const atom = atomOf(parts, 'motion'), flags = atom.u32(), values = atom.list(6, 4, () => atom.f32()), origin = atom.u32(), path = flags & 16 ? textAt(parts, 1) : undefined;
    readPoints(node, flags, values, 1);
    if (flags & 8) node.origin = origin === 2 ? 'layout' : 'parent';
    if (path !== undefined) node.path = path;
    const [angle, x, y, points] = [props.get(OF_BEHAVIOR.angle), props.get(OF_BEHAVIOR.centerX), props.get(OF_BEHAVIOR.centerY), props.get(OF_BEHAVIOR.points)];
    if (flags & 64 && typeof x === 'number' && typeof y === 'number') node.center = { x, y };
    if (flags & 64 && typeof angle === 'number') own['rAng'] = String(Math.round(angle * 60000));
    if (flags & 128 && typeof points === 'string' && points) own['ptsTypes'] = points;
    if (props.get(OF_BEHAVIOR.editRelative) !== undefined) own['pathEditMode'] = props.get(OF_BEHAVIOR.editRelative) ? 'relative' : 'fixed';
  },
  rotate(parts, node) {
    const atom = atomOf(parts, 'rotate'), flags = atom.u32(), back = new Reader(atom.data, 16, 20).u32() === 1;
    for (const [i, [end]] of ENDS.entries()) {
      const value = atom.f32();
      if (flags & (1 << i)) node[end] = back ? -value : value;
    }
  },
  scale(parts, node, _props, own) {
    const atom = atomOf(parts, 'scale'), flags = atom.u32();
    readPoints(node, flags, atom.list(6, 4, () => atom.f32()), 100);
    if (flags & 8) own['zoomContents'] = atom.u8() ? '1' : '0';
  },
  set(parts, node) {
    const value = atomOf(parts, 'set').u32() & 1 ? textAt(parts, 1) : undefined;
    if (value !== undefined) node.to = value;
  },
  command(parts, node) {
    const atom = atomOf(parts, 'command'), flags = atom.u32(), type = COMMANDS[atom.u32()] ?? 'call';
    node.command = { type: flags & 1 ? type : 'call', text: (flags & 2 ? textAt(parts, 1) : undefined) ?? '' };
  },
};

function readPoints(node: Node, flags: number, values: readonly number[], whole: number): void {
  for (const [i, [end]] of ENDS.entries()) if (flags & (1 << i)) node[end] = { x: values[i * 2]! / whole, y: values[i * 2 + 1]! / whole };
}

const hex = (value: number): string => (value & 255).toString(16).toUpperCase().padStart(2, '0');

function readColorValue(reader: Reader, difference: boolean): TimeValue | undefined {
  const model = reader.u32(), [a, b, c] = [reader.i32(), reader.i32(), reader.i32()];
  if (difference && model === 0) return { channels: [a / 255, b / 255, c / 255] };
  if (difference && model === 1) return { channels: [(a / 255) * 360, b / 255, c / 255] };
  const color: Color | undefined = model === 2 ? schemeColor(a) : { rgb: hex(a) + hex(b) + hex(c) };
  return color && { color };
}


function readKeyframes(list: readonly OleRecord[]): NonNullable<TimeNode['keyframes']> {
  const keyframes: Mutable<NonNullable<TimeNode['keyframes']>[number]>[] = [];
  let automatic = false;
  for (const { type, instance, data } of list) {
    if (type === TM.Keyframe && data.length >= 4) {
      const at = new DataView(data.buffer, data.byteOffset).getInt32(0, true);
      if (at === -1000) automatic = true;
      keyframes.push({ at: at < 0 ? 'indefinite' : at / 1000 });
    }
    const last = keyframes.at(-1), value = type === TM.Variant ? readVariant(data) : undefined;
    if (!last || value === undefined) continue;
    if (instance === 0) last.value = value;
    else if (typeof value === 'string' && value) last.formula = value;
  }
  // MS-PPT §2.8.31. A single -1000 makes the spacing automatic for this entire list.
  if (automatic && keyframes.length > 1)
    for (const [i, frame] of keyframes.entries()) frame.at = i / (keyframes.length - 1);
  return keyframes;
}

// ---- variants ----

type Variants = ReadonlyMap<number, string | number | boolean>;

function readVariants(list: OleRecord | undefined): Variants {
  const variants = new Map<number, string | number | boolean>();
  for (const { type, instance, data } of list ? records(list) : []) {
    const value = type === TM.Variant ? readVariant(data) : undefined;
    if (value !== undefined) variants.set(instance, value);
  }
  return variants;
}

function readVariant(data: Uint8Array): string | number | boolean | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.length), type = data[0];
  if (type === 0 && data.length >= 2) return data[1] !== 0;
  if (type === 1 && data.length >= 5) return view.getInt32(1, true);
  if (type === 2 && data.length >= 5) return Number(view.getFloat32(1, true).toPrecision(7));
  return type === 3 ? readUtf16(data.subarray(1)) : undefined;
}

// What the model has no property for is kept the way it is kept from PresentationML.
function writeKept(type: TimeNode['type'], { time: timed, own, behavior }: { time?: Record<string, string>; own?: Record<string, string>; behavior?: Record<string, string> }): string | undefined {
  const media = type === 'audio' || type === 'video', plain = type === 'parallel' || type === 'sequence' || type === 'exclusive';
  const some = (values: Record<string, string> | undefined): boolean => Object.keys(values ?? {}).length > 0;
  if (!some(timed) && !some(own) && !some(behavior)) return undefined;
  const node = some(timed) && xml('p:cTn', timed), inside = plain ? node : (node || some(behavior)) && xml(media ? 'p:cMediaNode' : 'p:cBhvr', behavior ?? null, node);
  return serialize(xml(ELEMENTS[type], own ?? null, inside));
}

const ELEMENTS: Readonly<Record<TimeNode['type'], string>> = {
  parallel: 'p:par', sequence: 'p:seq', exclusive: 'p:excl', animate: 'p:anim', color: 'p:animClr', effect: 'p:animEffect', motion: 'p:animMotion',
  rotate: 'p:animRot', scale: 'p:animScale', set: 'p:set', command: 'p:cmd', audio: 'p:audio', video: 'p:video',
};

// ---- builds ----

function readBuild(record: OleRecord, { page }: Context): Build | undefined {
  const parts = records(record), atom = readerOf(parts, T.Build, 14);
  if (!atom) return undefined;
  const group = atom.skip(4).u32(), number = atom.u32(), expanded = atom.skip(1).u8() !== 0;
  const common = { shape: page.ids.get(number) ?? String(number), group, ...(expanded && { expanded }) };
  if (record.type === T.ParaBuild) {
    const own = readerOf(parts, T.ParaBuildAtom, 16);
    if (!own) return undefined;
    const by = TEXT_BUILDS[own.u32()] ?? 'whole', level = own.u32(), [background, backwards, , automatic] = [own.u8(), own.u8(), own.u8(), own.u8()], after = own.u32();
    return {
      type: 'text', ...common, ...(by !== 'whole' && { by }), ...(by === 'p' && level !== 1 && { level }), ...(background !== 0 && { background: true }), ...(backwards !== 0 && { backwards: true }),
      ...(automatic !== 0 && { after: after / 1000 }),
    };
  }
  if (record.type === T.ChartBuild) {
    const own = readerOf(parts, T.ChartBuildAtom, 5);
    if (!own) return undefined;
    const by = CHART_BUILDS[own.u32()] ?? 'allAtOnce', background = own.u8() !== 0;
    return { type: 'chart', ...common, ...(by !== 'allAtOnce' && { by }), background };
  }
  const own = record.type === T.DiagramBuild ? readerOf(parts, T.DiagramBuildAtom, 4) : undefined, by = own && DIAGRAM_BUILDS[own.u32()];
  return own && { type: 'diagram', ...common, ...(by && by !== 'whole' && { by }) };
}
