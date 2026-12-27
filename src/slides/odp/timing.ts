// Animations, <anim:par> and what is in it (§15), ↔ `Timing`. Both are SMIL's tree of what plays at once and what one after
// another, with the same levels in it: the root, the sequence of clicks, what each click plays, and the effects there.
// Here all of it is about elements of the page by their ids; ours are numbers for shapes and for paragraphs in them.
import type { Drawing, Picture } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import type { OdfInput, PlayedAs } from '../../core/odf/context.ts';
import { color, defined, number, round, words } from '../../core/odf/values.ts';
import { child, elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Build, TimeCondition, TimeNode, TimeTarget, TimeValue, Timing } from '../model.ts';
import type { PageReader } from './drawings.ts';
import { attributeOf, effectOf, toFormula } from './effects.ts';
import { readPreset } from './presets.ts';
import { readTime } from './times.ts';

export const TYPES: Readonly<Record<string, TimeNode['type']>> = {
  'anim:par': 'parallel', 'anim:seq': 'sequence', 'anim:iterate': 'parallel', 'anim:animate': 'animate', 'anim:set': 'set', 'anim:animateMotion': 'motion', 'anim:animateColor': 'color', 'anim:animateTransform': 'scale',
  'anim:transitionFilter': 'effect', 'anim:audio': 'audio', 'anim:command': 'command',
};
export const NODE_TYPES = words<string>({
  'timing-root': 'tmRoot', 'main-sequence': 'mainSeq', 'interactive-sequence': 'interactiveSeq', 'on-click': 'clickEffect', 'with-previous': 'withEffect', 'after-previous': 'afterEffect',
});
// The same start types apply to the groups around the effects (PowerPoint's click and timing groups).
export const GROUP_TYPES = words<string>({ 'on-click': 'clickPar', 'with-previous': 'withGroup', 'after-previous': 'afterGroup' });
export const EVENTS = words<string>({ click: 'onClick', dblclick: 'onDblClick', begin: 'onBegin', end: 'onEnd', mouseover: 'onMouseOver', mouseout: 'onMouseOut', next: 'onNext', prev: 'onPrev', 'stop-audio': 'onStopAudio' });
export const RESTARTS = words<NonNullable<TimeNode['restart']>>({ always: 'always', whenNotActive: 'whenNotActive', never: 'never' });
export const FILLS = words<NonNullable<TimeNode['fill']>>({ remove: 'remove', freeze: 'freeze', hold: 'hold', transition: 'transition' });
export const STEPS = words<NonNullable<TimeNode['steps']>>({ discrete: 'discrete', linear: 'linear', paced: 'linear', spline: 'linear' });
export const ADDITIVES = words<string>({ base: 'base', sum: 'sum', replace: 'repl', multiply: 'mult', none: 'none' });
export const ITERATES = words<NonNullable<TimeNode['iterate']>['by']>({ 'by-letter': 'letter', 'by-word': 'word', 'by-paragraph': 'element' });

const SLIDE: TimeTarget = { slide: true };
export const TURNS = { next: [{ event: 'onNext', delay: 0, target: SLIDE }], previous: [{ event: 'onPrev', delay: 0, target: SLIDE }] } as const satisfies Pick<TimeNode, 'next' | 'previous'>;
const NODES = 'timing-root', MAIN = 'main-sequence', INTERACTIVE = 'interactive-sequence', NODE_TYPE = 'presentation:node-type';
export const MASTER = 'presentation:master-element'; // the effect that something belongs to which happens after it

export interface PageAnimations {
  readonly timing?: Timing;
  readonly begins?: XmlElement;            // what happens as the page comes in: its transition, a sound
}

export function readTiming(page: XmlElement, drawings: readonly Drawing[], reader: PageReader): PageAnimations {
  const { timing, ...rest } = readAnimations(page, drawings, reader), films = allOf(drawings).filter(({ type, id }) => type === 'picture' && reader.played.has(id)) as readonly Picture[];
  if (!films.length) return { ...rest, ...(timing && { timing }) };
  return { ...rest, timing: { ...timing, root: withFilms(timing?.root ?? { type: 'parallel', id: '1', duration: 'indefinite', restart: 'never', nodeType: 'tmRoot' }, films, reader.played) } };
}

// Films and sounds play in LibreOffice as soon as their slide is there, whatever effects they have: ours need an effect for that,
// and those that have one that starts them wait for it. How they are played, if not once and as loud as they are, ours say
// beside the sequences.
function withFilms(root: TimeNode, films: readonly Picture[], played: ReadonlyMap<string, PlayedAs>): TimeNode {
  let last = lastId(root);
  const id = (): string => String(++last), { children = [] } = root, waiting = new Set(startedIn(root)), starting = films.filter((film) => !waiting.has(film.id));
  const known = children.find(({ nodeType }) => nodeType === 'mainSeq'), main: TimeNode = known ?? { type: 'sequence', id: id(), duration: 'indefinite', concurrent: true, nodeType: 'mainSeq', ...TURNS };
  const starts = starting.map((film, i): TimeNode => ({
    type: 'parallel', id: id(), fill: 'hold', start: [{ delay: 0 }], preset: { class: 'mediacall', id: 1, subtype: 0 }, nodeType: i ? 'withEffect' : 'afterEffect',
    children: [{ type: 'command', id: id(), duration: 0.001, fill: 'hold', command: { type: 'call', text: 'playFrom(0.0)' }, target: { shape: film.id } }],
  }));
  const step: TimeNode = { type: 'parallel', id: id(), fill: 'hold', start: [{ delay: 'indefinite' }, { event: 'onBegin', delay: 0, node: main.id! }], children: [{ type: 'parallel', id: id(), fill: 'hold', start: [{ delay: 0 }], children: starts }] };
  const players = films.flatMap((film): readonly TimeNode[] => {
    const { loop, ...how } = played.get(film.id)!;
    return loop || Object.keys(how).length ? [{ type: film.media!.kind, id: id(), fill: 'hold', start: [{ delay: 'indefinite' }], ...(loop && { repeat: 'indefinite' }), target: { shape: film.id }, media: how }] : [];
  });
  const sequences = starting.length ? [{ ...main, children: [step, ...main.children ?? []] }, ...children.filter((child) => child !== known)] : children;
  return { ...root, children: [...sequences, ...players] };
}
const lastId = ({ id, children = [], followers = [] }: TimeNode): number => Math.max(Number(id) || 0, ...[...children, ...followers].map(lastId));
export const startedIn = ({ command, target, children = [] }: TimeNode): readonly string[] =>
  [...(command && target?.shape !== undefined && /^(playFrom|togglePause|resume)/.test(command.text) ? [target.shape] : []), ...children.flatMap(startedIn)];

function readAnimations(page: XmlElement, drawings: readonly Drawing[], reader: PageReader): PageAnimations {
  const root = [...elements(page, 'anim:par')].find(({ attributes }) => attributes[NODE_TYPE] === NODES) ?? child(page, 'anim:par');
  if (!root) return {};
  const own = [page.attributes['draw:id'], page.attributes['xml:id']].filter((id) => id !== undefined), isOwn = ({ name, attributes }: XmlElement): boolean => name === 'anim:par' && /\.begin$/.test(attributes['smil:begin'] ?? '') && own.includes(attributes['smil:begin']!.slice(0, -6));
  const begins = [...elements(root)].find((element) => {
    const filter = child(element, 'anim:transitionFilter');
    return isOwn(element) || (filter && filter.attributes['smil:targetElement'] === undefined);
  });
  const sequences = [...elements(root)].filter((element) => element !== begins && element.name === 'anim:seq' && [...elements(element)].some(({ name }) => Object.hasOwn(TYPES, name)));
  if (!sequences.length) return { ...(begins && { begins }) };
  const read = new TimingReader(drawings, reader), node = read.root({ ...root, children: sequences }), builds = node ? buildsOf(node, new Map(allOf(drawings).map((drawing) => [drawing.id, drawing]))) : [];
  return { ...(node && { timing: { root: node, ...(builds.length && { builds }) } }), ...(begins && { begins }) };
}
const allOf = (drawings: readonly Drawing[]): readonly Drawing[] => drawings.flatMap((drawing) => (drawing.type === 'group' ? [drawing, ...allOf(drawing.children)] : [drawing]));

// How texts were taken apart, for the application that edits them: by paragraph, where paragraphs have effects of their own.
function buildsOf(root: TimeNode, drawings: ReadonlyMap<string, Drawing>): readonly Build[] {
  const builds = new Map<string, Build>();
  const visit = (node: TimeNode, group: number | undefined): void => {
    const own = node.group ?? group, { target } = node, shape = target?.shape, drawing = shape === undefined ? undefined : drawings.get(shape);
    if (own !== undefined && drawing?.type === 'shape' && drawing.text) {
      const key = `${shape} ${own}`, known = builds.get(key), byParagraph = known?.by !== undefined || target!.paragraphs !== undefined, background = known?.background || !target!.paragraphs;
      builds.set(key, { type: 'text', shape: shape!, group: own, ...(byParagraph && { by: 'p' }), ...(background && { background: true }) });
    }
    for (const inner of node.children ?? []) visit(inner, own);
  };
  visit(root, undefined);
  return [...builds.values()];
}

// Attributes that are said by the node itself
const SAID: ReadonlySet<string> = new Set([
  'xml:id', 'anim:id', 'smil:begin', 'smil:end', 'smil:dur', 'smil:fill', 'smil:restart', 'smil:accelerate', 'smil:decelerate', 'smil:autoReverse', 'smil:repeatCount', 'smil:repeatDur', 'smil:endsync', 'smil:targetElement',
  'smil:attributeName', 'smil:to', 'smil:from', 'smil:by', 'smil:values', 'smil:keyTimes', 'smil:calcMode', 'smil:additive', 'smil:mode', 'svg:path', 'svg:type', 'svg:origin', 'anim:formula', 'anim:sub-item', 'anim:color-interpolation',
  'anim:color-interpolation-direction', 'anim:command', 'anim:iterate-type', 'anim:iterate-interval', 'anim:iterate-direction', 'anim:audio-level', 'xlink:href', 'xlink:type', 'presentation:additive', NODE_TYPE, 'presentation:preset-class', 'presentation:preset-id',
  'presentation:preset-sub-type', 'presentation:group-id', MASTER,
]);

class TimingReader {
  readonly #numbers = new Map<XmlElement, string>();
  readonly #names = new Map<string, string>(); // of nodes in the file → ours
  readonly #texts: ReadonlyMap<string, number>; // how many paragraphs shapes have
  readonly #page: PageReader;
  readonly #followers = new Map<string, readonly TimeNode[]>(); // by the node that they follow
  #moved = 0;                              // how many these are

  constructor(drawings: readonly Drawing[], page: PageReader) {
    this.#page = page;
    this.#texts = new Map(allOf(drawings).flatMap((drawing) => (drawing.type === 'shape' && drawing.text ? [[drawing.id, drawing.text.blocks.length]] : [])));
  }

  root(element: XmlElement): TimeNode | undefined {
    this.#count(element);
    const node = this.#read(element, undefined);
    return node && { ...this.#withFollowers(node), duration: 'indefinite', restart: 'never', nodeType: 'tmRoot' };
  }

  #withFollowers(node: TimeNode): TimeNode {
    const followers = this.#followers.get(node.id ?? ''), { children } = node;
    return { ...node, ...(children && { children: children.map((one) => this.#withFollowers(one)) }), ...(followers && { followers }) };
  }
  // In the file these stand where they happen: beside the effect, or in what the next click starts.
  #isFollower({ attributes }: XmlElement, { start = [], ...node }: TimeNode): boolean {
    const master = this.#names.get(attributes[MASTER] ?? '');
    if (master === undefined) return false;
    this.#moved++;
    this.#followers.set(master, [...this.#followers.get(master) ?? [], { ...node, follows: start.some(({ event }) => event === 'onEnd') ? 'sameClick' : 'nextClick', afterEffect: true }]);
    return true;
  }

  #count(element: XmlElement): void {
    if (!entryOf(TYPES, element.name)) return;
    const id = String(this.#numbers.size + 1), { 'xml:id': name = '', 'anim:id': old = '' } = element.attributes;
    this.#numbers.set(element, id);
    for (const one of [name, old]) if (one) this.#names.set(one, id);
    for (const inner of elements(element)) this.#count(inner);
  }

  // `target`: of the iteration that it is in, which is that of all its parts.
  #read(element: XmlElement, target: TimeTarget | undefined): TimeNode | undefined {
    const { name, attributes } = element, type = entryOf(TYPES, name), get = (attribute: string): string | undefined => entryOf(attributes, attribute);
    if (!type) return undefined;
    const own = this.#target(get('smil:targetElement'), get('anim:sub-item')) ?? target, isIterate = name === 'anim:iterate', nodeType = get(NODE_TYPE), preset = readPreset(get('presentation:preset-class'), get('presentation:preset-id'), get('presentation:preset-sub-type'));
    const start = this.#conditions(get('smil:begin')), end = this.#conditions(get('smil:end')), count = get('smil:repeatCount'), fraction = (attribute: string): number | undefined => number(get(attribute)) || undefined;
    const interval = readTime(get('anim:iterate-interval')), what = this.#what(element, type);
    if (!what) return undefined;
    const moved = this.#moved, children = [...elements(element)].flatMap((inner): TimeNode[] => {
      const node = this.#read(inner, isIterate ? own : target);
      return node && !this.#isFollower(inner, node) ? [node] : [];
    });
    if (this.#moved > moved && !children.length) return undefined;
    const groupType = name === 'anim:par' && !preset && children.some((child) => child.type === 'parallel' && child.nodeType)
      ? GROUP_TYPES.read(nodeType) : undefined;
    const node: TimeNode = defined<TimeNode>({
      type, id: this.#numbers.get(element), duration: readTime(get('smil:dur')), repeat: count === 'indefinite' ? count : number(count), repeatDuration: readTime(get('smil:repeatDur')),
      accelerate: fraction('smil:accelerate'), decelerate: fraction('smil:decelerate'), autoReverse: get('smil:autoReverse') === 'true' || undefined, restart: RESTARTS.read(get('smil:restart')), fill: FILLS.read(get('smil:fill')),
      start: start.length ? start : undefined, end: end.length ? end : undefined, nodeType: groupType ?? NODE_TYPES.read(nodeType), preset, group: preset && (number(get('presentation:group-id')) ?? 0),
      iterate: isIterate ? { by: ITERATES.read(get('anim:iterate-type')) ?? 'element', delay: typeof interval === 'number' ? interval : 0, ...(get('anim:iterate-direction') === 'backwards' && { backwards: true }) } : undefined,
      target: type === 'parallel' || type === 'sequence' ? undefined : own, children: children.length ? children : undefined, extra: this.#extra(element, preset?.id === 0), ...what,
    });
    return type === 'sequence' ? this.#sequence(node, nodeType) : node;
  }

  #sequence(node: TimeNode, type: string | undefined): TimeNode {
    if (type !== MAIN && type !== INTERACTIVE) return node;
    const isMain = type === MAIN, clicked = node.children?.[0]?.start?.find(({ target }) => target?.shape !== undefined)?.target;
    const children = (node.children ?? []).map((group, i): TimeNode => {
      // What a click starts, but for the first: that plays by itself if its first effect is not for a click.
      const first = i || !isMain ? undefined : effectIn(group), alone = first && first !== 'clickEffect';
      const start: readonly TimeCondition[] = [{ delay: 'indefinite' }, ...(alone ? [{ event: 'onBegin', delay: 0, node: node.id! }] : [])];
      return !isMain ? group : { ...group, start };
    });
    const turn: TimeCondition = { event: 'onClick', delay: 0, ...(clicked && { target: clicked }) };
    return {
      ...node, duration: 'indefinite', concurrent: true, children,
      ...(isMain ? TURNS : { restart: 'whenNotActive', fill: 'hold', start: [turn], endSync: { event: 'end', delay: 0, children: 'all' }, next: [turn] }),
    };
  }

  #target(id: string | undefined, part: string | undefined): TimeTarget | undefined {
    if (id === undefined) return undefined;
    const shape = this.#page.ids.get(id), paragraph = this.#page.paragraphs.get(id);
    if (shape === undefined) return paragraph && { shape: paragraph.shape, paragraphs: [paragraph.paragraph, paragraph.paragraph] };
    if (part === 'background') return { shape, background: true };
    return part === 'text' ? { shape, paragraphs: [0, Math.max(0, (this.#texts.get(shape) ?? 1) - 1)] } : { shape };
  }

  // 'next', '0.5s', 'id3.click+0s'; several with a ; between
  #conditions(text: string | undefined): readonly TimeCondition[] {
    return (text?.split(';') ?? []).flatMap((part): TimeCondition[] => {
      const said = part.trim(), time = readTime(said);
      if (time !== undefined || said === 'next') return [{ delay: time ?? 'indefinite' }];
      const [, id = '', word = '', after] = /^(?:(.+)\.)?(?:on)?([a-z-]{1,40}?)(?:\s*([+-]\s*\S+))?$/i.exec(said) ?? [], event = EVENTS.read(word.toLowerCase());
      if (!event) return [];
      const target = this.#target(id, undefined), node = this.#names.get(id), delay = readTime(after?.replace(/\s/g, ''));
      return [{ event, delay: delay ?? 0, ...(target ? { target } : node ? { node } : {}) }];
    });
  }

  // What a behavior does; undefined for one that we have nothing like.
  #what({ name, attributes, children }: XmlElement, type: TimeNode['type']): Partial<TimeNode> | undefined {
    const get = (attribute: string): string | undefined => entryOf(attributes, attribute);
    if (type === 'command') return readCommand(get('anim:command') ?? '', [...elements({ name, attributes, children }, 'anim:param')]);
    if (type === 'audio') return this.#audio(attributes['xlink:href'], number(get('anim:audio-level')));
    if (type === 'effect') return { transition: get('smil:mode') === 'out' ? 'out' : 'in', effect: effectOf(get('smil:type'), get('smil:subtype'), get('smil:direction') === 'reverse') ?? 'fade' };
    if (type === 'motion') return { path: get('svg:path') ?? '', origin: 'layout', attribute: ['ppt_x', 'ppt_y'] };
    if (name === 'anim:animateTransform') return readTransform(get('svg:type'), ['from', 'to', 'by'].map((end) => get(`smil:${end}`)));
    if (type !== 'animate' && type !== 'set' && type !== 'color') return {};
    const attribute = attributeOf(get('smil:attributeName') ?? ''), value = (text: string): TimeValue => {
      if (type === 'color' || attribute.kind === 'color') return readColor(text);
      if (attribute.kind === 'word') return text;
      const share = /^(-?[\d.]+)%$/.exec(text), plain = share ? round(Number(share[1]) / 100, 6) : /^-?[\d.]+(pt)?$/.test(text) ? parseFloat(text) : undefined;
      return plain ?? toFormula(text);
    };
    const ends = Object.fromEntries((['from', 'to', 'by'] as const).flatMap((end) => (get(`smil:${end}`) === undefined ? [] : [[end, value(get(`smil:${end}`)!)]])));
    if (type === 'color') {
      const direction = get('anim:color-interpolation-direction');
      return { attribute: [attribute.name], colorSpace: get('anim:color-interpolation') === 'hsl' ? 'hsl' : 'rgb', ...(direction && { direction: direction === 'clockwise' ? 'clockwise' : 'counterclockwise' }), ...ends };
    }
    if (type === 'set') return { attribute: [attribute.name], ...ends };
    const values = get('smil:values')?.split(';'), times = get('smil:keyTimes')?.split(';').map(Number), formula = get('anim:formula'), additive = ADDITIVES.read(get('smil:additive') ?? get('presentation:additive'));
    const keyframes = values?.map((text, i) => ({ at: times?.[i] ?? (values.length > 1 ? round(i / (values.length - 1), 6) : 0), value: value(text.trim()), ...(formula && !i && { formula: toFormula(formula) }) }));
    return defined<Partial<TimeNode>>({
      attribute: [attribute.name], steps: STEPS.read(get('smil:calcMode')) ?? 'linear', valueType: attribute.kind === 'word' ? 'string' : attribute.kind === 'color' ? 'color' : 'number', additive, keyframes, ...ends,
    });
  }

  #audio(href: string | undefined, volume: number | undefined): Partial<TimeNode> | undefined {
    const { input } = this.#page, media = href ? input.media.add(input.file, href) : undefined;
    if (!media) input.warn({ message: `The sound ${href} is not in the file and is left out`, where: 'content.xml' });
    return media ? { target: { sound: { media } }, ...(volume !== undefined && { media: { volume } }) } : undefined;
  }

  // What the model has no place for: names of effects that PowerPoint does not have, and reveals like none of ours.
  #extra({ name, attributes }: XmlElement, isUnknown: boolean): string | undefined {
    const rest = Object.fromEntries(Object.entries(attributes).filter(([key]) => !SAID.has(key) || (isUnknown && /^presentation:preset-(id|sub-type)$/.test(key))));
    if (effectOf(rest['smil:type'], rest['smil:subtype'], rest['smil:direction'] === 'reverse')) for (const key of ['smil:type', 'smil:subtype', 'smil:direction']) delete rest[key];
    return Object.keys(rest).length ? serialize(xml(name, rest)) : undefined;
  }
}

const effectIn = (node: TimeNode): string | undefined => {
  if (node.preset || /Effect$/.test(node.nodeType ?? '')) return node.nodeType;
  for (const inner of node.children ?? []) {
    const found = effectIn(inner);
    if (found) return found;
  }
  return undefined;
};

// '#ff0000', 'rgb(10%,20%,30%)', 'hsl(120,10%,-20%)'
function readColor(text: string): TimeValue {
  const [, space, inner = ''] = /^(rgb|hsl)\((.*)\)$/.exec(text) ?? [];
  if (!space) return { color: color(text) ?? { rgb: '000000' } };
  const [a = 0, b = 0, c = 0] = inner.split(',').map((part) => (part.includes('%') ? round(parseFloat(part) / 100, 6) : space === 'rgb' ? round(parseFloat(part) / 255, 6) : parseFloat(part)) || 0);
  return { channels: [a, b, c] };
}

// By how much a thing grows is counted there from nothing, and here as what it is multiplied by.
function readTransform(type: string | undefined, [from, to, by]: readonly (string | undefined)[]): Partial<TimeNode> | undefined {
  if (type === 'rotate') return defined<Partial<TimeNode>>({ type: 'rotate', attribute: ['r'], from: number(from), to: number(to), by: number(by) });
  if (type !== 'scale') return undefined;
  const pair = (text: string | undefined, more = 0): TimeValue | undefined => {
    const [x, y] = text?.split(',').map(Number) ?? [];
    return x === undefined || Number.isNaN(x) ? undefined : { x: round(x + more, 6), y: round((y ?? x) + more, 6) };
  };
  return defined<Partial<TimeNode>>({ type: 'scale', from: pair(from), to: pair(to), by: pair(by, 1) });
}

const COMMANDS: Readonly<Record<string, NonNullable<TimeNode['command']>>> = {
  'toggle-pause': { type: 'call', text: 'togglePause' }, pause: { type: 'call', text: 'pause' }, stop: { type: 'call', text: 'stop' }, 'stop-audio': { type: 'event', text: 'onstopaudio' },
};
function readCommand(name: string, params: readonly XmlElement[]): Partial<TimeNode> | undefined {
  const param = (wanted: string): string | undefined => params.find(({ attributes }) => attributes['anim:name'] === wanted)?.attributes['anim:value'];
  if (name === 'play') return { command: { type: 'call', text: `playFrom(${(Number(param('media-time')) || 0).toFixed(1)})` } };
  if (name === 'verb') return { command: { type: 'verb', text: param('verb') ?? '0' } };
  return entryOf(COMMANDS, name) && { command: entryOf(COMMANDS, name) };
}
