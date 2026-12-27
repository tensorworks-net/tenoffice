// `Timing` → animations (§15), as timing.ts reads them. Elements of the page and parts of the tree that others refer to get
// ids; what plays for several paragraphs is there once for each.
import type { Drawing } from '../../core/drawing/model.ts';
import type { ColorContext } from '../../core/color.ts';
import { resolveColor, toHex } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { parseKept } from '../../core/odf/kept.ts';
import type { PlayedAs } from '../../core/odf/context.ts';
import type { OdfOutput } from '../../core/odf/output.ts';
import { round, toPercent } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import { transitionSeconds } from '../animate/transition.ts';
import type { TimeCondition, TimeNode, TimeTarget, TimeValue, Timing, Transition } from '../model.ts';
import { fromFormula, nameOfAttribute, nameOfEffect } from './effects.ts';
import { writePreset } from './presets.ts';
import { ADDITIVES, EVENTS, FILLS, GROUP_TYPES, ITERATES, MASTER, NODE_TYPES, RESTARTS, startedIn, STEPS } from './timing.ts';
import { writeTime } from './times.ts';
import { namesOf } from './transitions.ts';
import { allOf } from './write-pages.ts';

type Attributes = Readonly<Record<string, string | undefined>>;
type Place = readonly [id: string, part?: 'text' | 'background'];

// ---- what it is about ----

const paragraphsOf = (drawings: readonly Drawing[]): ReadonlyMap<string, number> => new Map(allOf(drawings).map((drawing) => [drawing.id, drawing.type === 'shape' ? drawing.text?.blocks.length ?? 0 : 0]));

// A shape 'id', or paragraphs 'id/2', of those there are.
function keysOf({ shape, background, paragraphs }: TimeTarget, counts: ReadonlyMap<string, number>): readonly (readonly [key: string, part?: 'text' | 'background'])[] {
  const count = shape === undefined ? undefined : counts.get(shape);
  if (count === undefined) return [];
  if (background) return [[shape!, 'background']];
  if (!paragraphs) return [[shape!]];
  // The text of a line can be animated even when its empty paragraph has no ID to write.
  if (!count && paragraphs[0] === 0 && paragraphs[1] === 0) return [[shape!, 'text']];
  const [first, last] = [paragraphs[0], Math.min(paragraphs[1], count - 1)];
  return first === 0 && last === count - 1 && count > 1 ? [[shape!, 'text']] : Array.from({ length: Math.max(0, last - first + 1) }, (_item, i) => [`${shape}/${first + i}`]);
}

// All that needs an id to be animated.
export function targetsOf({ root }: Timing, drawings: readonly Drawing[]): Iterable<string> {
  const counts = paragraphsOf(drawings), found = new Set<string>(), add = (target: TimeTarget | undefined): void => { if (target) for (const [key] of keysOf(target, counts)) found.add(key); };
  const visit = (node: TimeNode): void => {
    add(node.target);
    for (const { target } of [...(node.start ?? []), ...(node.end ?? [])]) add(target);
    for (const inner of [...(node.children ?? []), ...(node.followers ?? [])]) visit(inner);
  };
  if (root) visit(root);
  return found;
}

// Films and sounds that nothing plays but a click on them: read again, they would play by themselves if that were not said, as in
// LibreOffice, which does so in any case.
export function withClicks(timing: Timing | undefined, drawings: readonly Drawing[]): Timing | undefined {
  const root: TimeNode = timing?.root ?? { type: 'parallel', nodeType: 'tmRoot' }, started = new Set(startedIn(root)), waiting = allOf(drawings).filter((one) => one.type === 'picture' && one.media && !started.has(one.id));
  if (!waiting.length) return timing;
  const now = (children: readonly TimeNode[], more: Partial<TimeNode> = {}): TimeNode => ({ type: 'parallel', fill: 'hold', start: [{ delay: 0 }], ...more, children });
  const clicks = waiting.map(({ id: shape }): TimeNode => ({
    type: 'sequence', nodeType: 'interactiveSeq', start: [{ event: 'onClick', delay: 0, target: { shape } }],
    children: [now([now([now([{ type: 'command', duration: 0.001, fill: 'hold', command: { type: 'call', text: 'togglePause' }, target: { shape } }], { nodeType: 'clickEffect', preset: { class: 'mediacall', id: 2, subtype: 0 } })])])],
  }));
  return { ...timing, root: { ...root, children: [...root.children ?? [], ...clicks] } };
}

export function playersIn(timing: Timing | undefined): (drawing: string) => PlayedAs | undefined {
  const nodes = new Map(timing?.root?.children?.flatMap((node) => ((node.type === 'video' || node.type === 'audio') && node.target?.shape !== undefined ? [[node.target.shape, node] as const] : [])));
  return (drawing) => { const node = nodes.get(drawing); return node && { loop: node.repeat === 'indefinite', ...node.media }; };
}

// ---- the tree ----

export interface TimingTarget {
  readonly out: OdfOutput;
  readonly page: string;                   // its id
  readonly sound?: string;                 // where that of its transition is
  readonly drawings: readonly Drawing[];
  readonly ids: ReadonlyMap<string, string>; // by the keys above
  readonly newId: () => string;
}

export function writeTiming(timing: Timing | undefined, transition: Transition | undefined, target: TimingTarget): XmlElement | undefined {
  const root = timing?.root && new TimingWriter(target).root(timing.root), comesIn = transition && writeBeginning(transition, target);
  if (!root && !comesIn) return undefined;
  return xml('anim:par', { 'presentation:node-type': 'timing-root', 'smil:dur': 'indefinite', 'smil:restart': 'never' }, comesIn, root);
}

// How long the page takes to come in, for its style only knows slow, medium and fast; and its sound, which in the style only
// plays once.
function writeBeginning(transition: Transition, { page, sound: href }: TimingTarget): XmlElement | undefined {
  const { type, options, extra, sound } = transition;
  const names = parseKept(extra ?? '')[0]?.attributes ?? namesOf({ type, ...(options && { options }) });
  const filter = names['smil:type'] === undefined ? undefined : xml('anim:transitionFilter', { 'smil:dur': writeTime(transitionSeconds(transition)), ...names });
  const heard = sound === 'stop' ? xml('anim:command', { 'anim:command': 'stop-audio' }) : href === undefined ? undefined : xml('anim:audio', { 'xlink:href': href, 'smil:repeatCount': sound?.loop ? 'indefinite' : undefined });
  return filter || heard ? xml('anim:par', { 'smil:begin': `${page}.begin` }, filter, heard) : undefined;
}

const ELEMENTS: Readonly<Partial<Record<TimeNode['type'], string>>> = {
  parallel: 'anim:par', exclusive: 'anim:par', sequence: 'anim:seq', animate: 'anim:animate', set: 'anim:set', motion: 'anim:animateMotion', color: 'anim:animateColor', scale: 'anim:animateTransform', rotate: 'anim:animateTransform',
  effect: 'anim:transitionFilter', audio: 'anim:audio', command: 'anim:command',
};

// Of what follows an effect: that it does so when the effect is over. LibreOffice has that beside the effect.
const isAtEnd = ({ afterEffect, follows }: TimeNode): boolean => afterEffect === true && follows !== 'nextClick';

class TimingWriter {
  readonly #target: TimingTarget;
  readonly #counts: ReadonlyMap<string, number>;
  readonly #names = new Map<string, string>(); // of nodes that others refer to
  readonly #colors: ColorContext;

  constructor(target: TimingTarget) {
    this.#target = target;
    this.#counts = paragraphsOf(target.drawings);
    this.#colors = target.out.colors;
  }

  // How films and sounds are played is a node of the root too: here their frames say it.
  root(node: TimeNode): readonly XmlElement[] {
    this.#nameNodes(node, undefined);
    return (node.children ?? []).filter(({ type }) => type === 'sequence').flatMap((sequence) => this.#sequence(sequence));
  }

  #nameNodes(node: TimeNode, main: string | undefined): void {
    for (const { node: other } of [...(node.start ?? []), ...(node.end ?? [])]) if (other !== undefined && other !== main && !this.#names.has(other)) this.#names.set(other, this.#target.newId());
    for (const inner of node.children ?? []) this.#nameNodes(inner, node.nodeType === 'mainSeq' ? node.id : undefined);
    for (const inner of node.followers ?? []) this.#nameNodes(inner, undefined);
    if (node.followers?.some((follower) => follower.follows === 'nextClick' || follower.afterEffect) && node.id !== undefined && !this.#names.has(node.id)) this.#names.set(node.id, this.#target.newId());
  }

  #sequence(node: TimeNode): XmlElement[] {
    const { nodeType, children = [] } = node, clicked = node.start?.filter(({ event }) => event !== undefined);
    if (nodeType !== 'mainSeq' && nodeType !== 'interactiveSeq') return this.#node(node);
    const isMain = nodeType === 'mainSeq';
    let waiting: XmlElement[] = [];
    const groups = children.flatMap((group): XmlElement[] => {
      const { start = [] } = group, alone = start.some(({ event }) => event === 'onBegin'), later: XmlElement[] = [];
      const begin = isMain ? (alone || start.every(({ delay, event }) => delay !== 'indefinite' && event === undefined) ? '0s' : 'next') : this.#conditions(start.some(({ event }) => event !== undefined) ? start : clicked);
      const element = this.#node(group, later)[0];
      if (!element) return [];
      const [first, ...others] = element.children as readonly XmlElement[], held = waiting;
      waiting = later;
      return [{ ...element, attributes: { ...element.attributes, ...(begin !== undefined && { 'smil:begin': begin }) }, children: held.length && first?.name === 'anim:par' ? [{ ...first, children: [...held, ...first.children] }, ...others] : [...held, ...element.children] }];
    });
    if (waiting.length) groups.push(xml('anim:par', { 'smil:begin': 'next', 'smil:fill': 'hold' }, xml('anim:par', { 'smil:begin': '0s', 'smil:fill': 'hold' }, waiting)));
    if (!groups.length) return [];
    return [xml('anim:seq', { 'smil:dur': 'indefinite', ...(!isMain && { 'smil:fill': 'hold', 'smil:restart': 'whenNotActive', 'smil:endsync': 'all' }), 'presentation:node-type': NODE_TYPES.write(nodeType) }, groups)];
  }

  // `later`: takes what happens when the next click comes. `within`: that it is part of an iteration, which has the target.
  #node(node: TimeNode, later: XmlElement[] = [], within = false): XmlElement[] {
    const { type, iterate, children = [], followers = [], preset } = node, name = iterate ? 'anim:iterate' : ELEMENTS[type];
    if (!name) return [];
    const isGroup = type === 'parallel' || type === 'sequence' || type === 'exclusive', about = iterate ? targetIn(node) : node.target;
    const own = { ...this.#timing(node), ...parseKept(node.extra ?? '').find((kept) => kept.name.startsWith('anim:'))?.attributes };
    const follow = (those: readonly TimeNode[]): XmlElement[] => those.flatMap((follower) => this.#follower(follower, node, later)), beside = follow(followers.filter(isAtEnd)), inside = followers.filter((follower) => !isAtEnd(follower));
    if (isGroup && !iterate) {
      const inner = [...children.flatMap((child) => this.#node(child, later, within)), ...follow(inside)];
      return inner.length ? [xml(name, own, inner), ...beside] : beside;
    }
    if (!isGroup) {
      const what = this.#what(node);
      if (!what) return [];
      const places = within || type === 'audio' ? [undefined] : this.#places(about);
      return places.map((place) => xml(name, { ...own, ...targeted(place), ...what.attributes }, what.children));
    }
    const interval = typeof iterate!.delay === 'number' ? iterate!.delay : iterate!.delay.share * longest(children), { 'presentation:node-type': _, ...rest } = preset ? own : { ...own, 'presentation:node-type': undefined };
    const all: Attributes = { ...rest, ...(preset && { 'presentation:node-type': own['presentation:node-type'] }), 'anim:iterate-type': ITERATES.write(iterate!.by), 'anim:iterate-interval': writeTime(interval), 'anim:iterate-direction': iterate!.backwards ? 'backwards' : undefined };
    return [...this.#places(about).map(([id, part]) => xml(name, { ...all, ...targeted([id, part]) }, children.flatMap((child) => this.#node(child, later, true)), follow(inside))), ...beside];
  }

  // Dimming and hiding when it is over, or at the next click, and sounds at once.
  #follower(follower: TimeNode, { id = '' }: TimeNode, later: XmlElement[]): XmlElement[] {
    const elements = this.#node(follower), master = this.#names.get(id);
    if (follower.follows === 'nextClick' && master) {
      later.push(...elements.map((element) => ({ ...element, attributes: { ...element.attributes, 'smil:begin': '0s', [MASTER]: master } })));
      return [];
    }
    return elements.map((element) => (isAtEnd(follower) && master ? { ...element, attributes: { ...element.attributes, 'smil:begin': `${master}.end`, [MASTER]: master } } : element));
  }

  #timing({ id, duration, repeat, repeatDuration, accelerate, decelerate, autoReverse, restart, fill, start, end, nodeType, preset, group }: TimeNode): Record<string, string | undefined> {
    return {
      'xml:id': this.#names.get(id ?? ''), 'smil:begin': this.#conditions(start), 'smil:end': this.#conditions(end), 'smil:dur': duration === undefined ? undefined : writeTime(duration), 'smil:fill': FILLS.write(fill), 'smil:restart': RESTARTS.write(restart),
      'smil:repeatCount': repeat === undefined ? undefined : String(repeat), 'smil:repeatDur': repeatDuration === undefined ? undefined : writeTime(repeatDuration), 'smil:accelerate': accelerate ? String(accelerate) : undefined,
      'smil:decelerate': decelerate ? String(decelerate) : undefined, 'smil:autoReverse': autoReverse ? 'true' : undefined, 'presentation:node-type': preset ? NODE_TYPES.write(nodeType) : GROUP_TYPES.write(nodeType),
      ...(preset && writePreset(preset)), 'presentation:group-id': preset && group ? String(group) : undefined,
    };
  }

  #conditions(conditions: readonly TimeCondition[] = []): string | undefined {
    const said = conditions.flatMap(({ event, delay = 0, target, node }) => {
      if (event === undefined) return [writeTime(delay)];
      const word = EVENTS.write(event), id = target ? this.#places(target)[0]?.[0] : node === undefined ? undefined : this.#names.get(node), after = typeof delay === 'number' ? `${delay < 0 ? '' : '+'}${writeTime(delay)}` : '';
      return word && (id !== undefined || (!target && node === undefined)) ? [`${id === undefined ? '' : `${id}.`}${node !== undefined && /^(begin|end)$/.test(word) ? 'on' : ''}${word}${after}`] : [];
    });
    return said.length ? said.join(';') : undefined;
  }

  #places(target: TimeTarget | undefined): readonly Place[] {
    if (!target) return [];
    if (target.slide) return [[this.#target.page]];
    if (target.part) this.#target.out.warn('Animations of the parts of charts and SmartArt are written as those of the whole');
    return keysOf(target, this.#counts).flatMap(([key, part]): Place[] => { const id = this.#target.ids.get(key); return id === undefined ? [] : [[id, part]]; });
  }

  // ---- what a behavior does ----

  #what(node: TimeNode): { readonly attributes: Attributes; readonly children?: readonly XmlElement[] } | undefined {
    const { type, attribute = [], from, to, by, path, transition, effect, colorSpace, direction, command, target, media } = node;
    if (type === 'command') return command && writeCommand(command);
    if (type === 'audio') {
      const link = this.#target.out.media.link(target?.sound?.media, target?.sound?.url, 'Media');
      return link?.attributes['xlink:href'] === undefined ? undefined : { attributes: { 'xlink:href': link.attributes['xlink:href'], 'anim:audio-level': media?.volume === undefined ? undefined : String(media.volume) } };
    }
    if (type === 'effect') {
      const [name = '', subtype, reverse] = nameOfEffect(effect).split(' ');
      return { attributes: { ...(parseKept(node.extra ?? '')[0]?.attributes['smil:type'] === undefined && { 'smil:type': name, 'smil:subtype': subtype, 'smil:direction': reverse }), 'smil:mode': transition === 'out' ? 'out' : undefined } };
    }
    if (type === 'motion') return { attributes: { 'svg:path': (path ?? '').replace(/(?:(?<!\s)\s+)?E\s*$/i, '') } };
    if (type === 'rotate') return { attributes: { 'smil:attributeName': 'transform', 'svg:type': 'rotate', ...ends({ from, to, by }, (value) => (typeof value === 'number' ? String(value) : undefined)) } };
    if (type === 'scale') return { attributes: { 'smil:attributeName': 'transform', 'svg:type': 'scale', ...ends({ from, to, by }, (value, end) => (typeof value === 'object' && 'x' in value ? [value.x, value.y].map((share) => round(share - (end === 'by' ? 1 : 0), 6)).join(',') : undefined)) } };
    const { name, kind } = nameOfAttribute(attribute[0] ?? ''), text = (value: TimeValue): string => this.#value(value, kind);
    if (type === 'color') return { attributes: { 'smil:attributeName': name, 'anim:color-interpolation': colorSpace, 'anim:color-interpolation-direction': direction && (direction === 'clockwise' ? 'clockwise' : 'counter-clockwise'), ...ends({ from, to, by }, text) } };
    if (type === 'set') return { attributes: { 'smil:attributeName': name, ...ends({ from, to, by }, text) } };
    const { keyframes = [], steps, additive } = node, formula = keyframes.find((frame) => frame.formula !== undefined)?.formula;
    return { attributes: {
      'smil:attributeName': name, 'smil:values': keyframes.length ? keyframes.map(({ value }) => (value === undefined ? '' : text(value))).join(';') : undefined,
      'smil:keyTimes': keyframes.length ? keyframes.map(({ at }, i) => (at === 'indefinite' ? round(i / Math.max(1, keyframes.length - 1), 6) : at)).join(';') : undefined, 'anim:formula': formula === undefined ? undefined : fromFormula(formula),
      'smil:calcMode': steps && steps !== 'linear' ? STEPS.write(steps === 'formula' ? 'linear' : steps) : undefined, 'smil:additive': additive === undefined || additive === 'base' ? undefined : ADDITIVES.write(additive), ...ends({ from, to, by }, text),
    } };
  }

  #value(value: TimeValue, kind: ReturnType<typeof nameOfAttribute>['kind']): string {
    if (typeof value === 'object') {
      if ('color' in value) return `#${toHex(resolveColor(value.color, this.#colors)).toLowerCase()}`;
      if ('x' in value) return `${value.x},${value.y}`;
      const [a, b, c] = value.channels, isShare = Math.abs(a) <= 1;
      return isShare ? `rgb(${[a, b, c].map(toPercent).join(',')})` : `hsl(${a},${toPercent(b)},${toPercent(c)})`;
    }
    if (kind === 'share' && typeof value === 'number') return toPercent(value);
    return kind === 'formula' ? fromFormula(String(value)) : String(value);
  }
}

const targeted = (place: Place | undefined): Attributes => (place ? { 'smil:targetElement': place[0], 'anim:sub-item': place[1] } : {});
const targetIn = (node: TimeNode): TimeTarget | undefined => {
  if (node.target) return node.target;
  for (const child of node.children ?? []) {
    const found = targetIn(child);
    if (found) return found;
  }
  return undefined;
};
const longest = (nodes: readonly TimeNode[]): number => Math.max(0, ...nodes.map(({ duration, children = [] }) => (typeof duration === 'number' ? duration : longest(children))));

const ends = (values: Pick<TimeNode, 'from' | 'to' | 'by'>, write: (value: TimeValue, end: string) => string | undefined): Attributes =>
  Object.fromEntries((['from', 'to', 'by'] as const).flatMap((end) => { const value = values[end]; return value === undefined ? [] : [[`smil:${end}`, write(value, end)]]; }));

const CALLS: Readonly<Record<string, string>> = { togglepause: 'toggle-pause', pause: 'pause', stop: 'stop', onstopaudio: 'stop-audio' };
function writeCommand({ type, text }: NonNullable<TimeNode['command']>): { readonly attributes: Attributes; readonly children?: readonly XmlElement[] } | undefined {
  const param = (name: string, value: string): readonly XmlElement[] => [xml('anim:param', { 'anim:name': name, 'anim:value': value })];
  if (type === 'verb') return { attributes: { 'anim:command': 'verb' }, children: param('verb', text) };
  const from = /^playFrom\(([\d.]+)\)$/.exec(text)?.[1], name = from === undefined ? entryOf(CALLS, text.toLowerCase()) : 'play';
  return name === undefined ? undefined : { attributes: { 'anim:command': name }, ...(Number(from) > 0 && { children: param('media-time', from!) }) };
}
