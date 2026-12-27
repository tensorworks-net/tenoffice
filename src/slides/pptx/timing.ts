// p:timing: a slide's animations. Every node of the tree is an element for what it does (p:anim, p:set, p:par…) around a
// p:cTn that says when: for behaviors one level down in p:cBhvr, for media in p:cMediaNode. In the model they are one.
import { entryOf } from '../../core/entries.ts';
import type { Build, TimeCondition, TimeNode, TimeTarget, TimeValue, Timing } from '../model.ts';
import { readColor, writeColor } from '../../core/drawing/ooxml/color.ts';
import { readTarget, relateMedia, type ReadContext, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { child, elements, isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import {
  attributeNames, degrees, flag, integer, orIndefinite, readAttributes, renamed, seconds, share, text, word, writeAttributes, type AttributeTable, type Codec,
} from './attributes.ts';
import { keepLeftover, merge, type Known } from './extra.ts';

type NodeType = TimeNode['type'];
const ELEMENT: Readonly<Record<NodeType, string>> = {
  parallel: 'p:par', sequence: 'p:seq', exclusive: 'p:excl', animate: 'p:anim', color: 'p:animClr', effect: 'p:animEffect', motion: 'p:animMotion',
  rotate: 'p:animRot', scale: 'p:animScale', set: 'p:set', command: 'p:cmd', audio: 'p:audio', video: 'p:video',
};
const TYPE = Object.fromEntries(Object.entries(ELEMENT).map(([type, name]) => [name, type])) as Readonly<Record<string, NodeType | undefined>>;

const list: Codec<readonly string[]> = { read: (value) => value.split(/\s+/).filter(Boolean), write: (value) => value.join(' ') };

const TIME: AttributeTable<TimeNode> = {
  id: ['id', text],
  duration: ['dur', orIndefinite(seconds)],
  repeat: ['repeatCount', orIndefinite(seconds)], // in thousandths, as it happens
  repeatDuration: ['repeatDur', orIndefinite(seconds)],
  speed: ['spd', share],
  accelerate: ['accel', share],
  decelerate: ['decel', share],
  autoReverse: ['autoRev', flag],
  restart: ['restart', word('always', 'whenNotActive', 'never')],
  fill: ['fill', word('remove', 'freeze', 'hold', 'transition')],
  timeFilter: ['tmFilter', text],
  nodeType: ['nodeType', text],
  group: ['grpId', integer],
  follows: ['masterRel', word('sameClick', 'lastClick', 'nextClick')],
  afterEffect: ['afterEffect', flag],
};
const PRESET: AttributeTable<{ class: string; id: number; subtype: number }> = { class: ['presetClass', text], id: ['presetID', integer], subtype: ['presetSubtype', integer] };

// PowerPoint's dialog reads from the whole effect how long its parts bounce.
const PRESET_BOUNCE = 'p14:presetBounceEnd';
const bounceIn = ({ bounce, children = [] }: TimeNode): number | undefined => bounce ?? children.map(bounceIn).find((one) => one !== undefined);

// The attributes of the outer element, by type.
const OWN: Readonly<Partial<Record<NodeType, AttributeTable<TimeNode>>>> = {
  sequence: { concurrent: ['concurrent', flag] },
  animate: {
    steps: ['calcmode', renamed({ discrete: 'discrete', lin: 'linear', fmla: 'formula' } as const)],
    valueType: ['valueType', renamed({ str: 'string', num: 'number', clr: 'color' } as const)], bounce: ['p14:bounceEnd', share],
  },
  color: { colorSpace: ['clrSpc', word('rgb', 'hsl')], direction: ['dir', renamed({ cw: 'clockwise', ccw: 'counterclockwise' } as const)] },
  effect: { transition: ['transition', word('in', 'out', 'none')], effect: ['filter', text], settings: ['prLst', text] },
  motion: { path: ['path', text], origin: ['origin', word('parent', 'layout')], bounce: ['p14:bounceEnd', share] },
  rotate: { bounce: ['p14:bounceEnd', share] },
  scale: { bounce: ['p14:bounceEnd', share] },
};
// Their `from`, `to` and `by`, where they are attributes.
const VALUES: Readonly<Partial<Record<NodeType, Codec<number> | Codec<string>>>> = { animate: text, rotate: degrees };

const MEDIA: AttributeTable<NonNullable<TimeNode['media']>> = {
  volume: ['vol', share], muted: ['mute', flag], slides: ['numSld', integer], showWhenStopped: ['showWhenStopped', flag],
};
const ENDS = ['from', 'to', 'by'] as const;

const shapeId = (number: string, context: ReadContext): string => context.ids?.refer(number) ?? number;
const shapeNumber = (id: string, context: WriteContext): string => String(context.ids?.write(id) ?? id);

// ---- reading ----

const CONDITIONS = { start: 'p:stCondLst', end: 'p:endCondLst' } as const;
const TURNS = { next: 'p:nextCondLst', previous: 'p:prevCondLst' } as const;

export function readTiming(element: XmlElement, context: ReadContext): Timing {
  const first = elements(child(element, 'p:tnLst'))[0];
  const root = first && readNode(first, context);
  const builds = [...elements(child(element, 'p:bldLst'))].flatMap((build) => readBuild(build, context) ?? []);
  const extra = keepLeftover(element, { children: { 'p:tnLst': true, 'p:bldLst': true } }, context);
  return { ...(root && { root }), ...(builds.length > 0 && { builds }), ...extra };
}

function readNode(element: XmlElement, context: ReadContext): TimeNode | undefined {
  const type = entryOf(TYPE, element.name);
  if (!type) return undefined;
  const behavior = child(element, 'p:cBhvr') ?? child(element, 'p:cMediaNode');
  const time = child(behavior ?? element, 'p:cTn');
  const preset = readAttributes(time?.attributes, PRESET);
  const iterate = readIterate(child(time, 'p:iterate'));
  const endSync = child(time, 'p:endSync');
  const target = readTimeTarget(child(behavior, 'p:tgtEl'), context);
  const attribute = [...elements(child(behavior, 'p:attrNameLst'))].map(contentOf);
  const media = behavior?.name === 'p:cMediaNode' ? {
    ...readAttributes(behavior.attributes, MEDIA),
    ...(flag.read(element.attributes['fullScrn'] ?? '') && { fullScreen: true }),
    ...(flag.read(element.attributes['isNarration'] ?? '') && { narration: true }),
  } : {};
  const center = readPoint(child(element, 'p:rCtr'));
  const command = element.attributes['cmd'];
  const extra = keepLeftover(element, KNOWN[type], context);
  return {
    type,
    ...readAttributes(time?.attributes, TIME),
    ...(preset.class !== undefined && preset.id !== undefined && { preset: preset as NonNullable<TimeNode['preset']> }),
    ...readConditions(time, CONDITIONS, context),
    ...readConditions(element, TURNS, context),
    ...(endSync && { endSync: readCondition(endSync, context) }),
    ...(iterate && { iterate }),
    ...readChildren('children', child(time, 'p:childTnLst'), context),
    ...readChildren('followers', child(time, 'p:subTnLst'), context),
    ...readAttributes(element.attributes, OWN[type] ?? {}),
    ...(target && { target }),
    ...(attribute.length > 0 && { attribute }),
    ...(behavior?.attributes['additive'] && { additive: behavior.attributes['additive'] }),
    ...readEnds(element, type, context),
    ...(type === 'animate' && readKeyframes(child(element, 'p:tavLst'), context)),
    ...(center && { center }),
    ...(command !== undefined && { command: { type: commandType.read(element.attributes['type'] ?? '') ?? 'call', text: command } }),
    ...(Object.keys(media).length > 0 && { media }),
    ...extra,
  };
}

const commandType = renamed({ evt: 'event', call: 'call', verb: 'verb' } as const);

function readChildren(key: 'children' | 'followers', parent: XmlElement | undefined, context: ReadContext): Partial<TimeNode> {
  const nodes = [...elements(parent)].flatMap((element) => readNode(element, context) ?? []);
  return nodes.length ? { [key]: nodes } : {};
}

function readConditions<K extends string>(parent: XmlElement | undefined, names: Readonly<Record<K, string>>, context: ReadContext): Partial<Record<K, TimeCondition[]>> {
  const result: Partial<Record<K, TimeCondition[]>> = {};
  for (const key in names) {
    const conditions = [...elements(child(parent, names[key]), 'p:cond')].map((element) => readCondition(element, context));
    if (conditions.length) result[key] = conditions;
  }
  return result;
}

const CONDITION: AttributeTable<TimeCondition> = { event: ['evt', text], delay: ['delay', orIndefinite(seconds)] };
const runtime = word('first', 'last', 'all');

function readCondition(element: XmlElement, context: ReadContext): TimeCondition {
  const target = readTimeTarget(child(element, 'p:tgtEl'), context);
  const node = child(element, 'p:tn')?.attributes['val'], children = runtime.read(child(element, 'p:rtn')?.attributes['val'] ?? '');
  return { ...readAttributes(element.attributes, CONDITION), ...(target && { target }), ...(node && { node }), ...(children && { children }) };
}

function readIterate(element: XmlElement | undefined): TimeNode['iterate'] {
  if (!element) return undefined;
  const absolute = child(element, 'p:tmAbs')?.attributes['val'], relative = child(element, 'p:tmPct')?.attributes['val'];
  return {
    by: iterateBy.read(element.attributes['type'] ?? '') ?? 'element',
    ...(flag.read(element.attributes['backwards'] ?? '') && { backwards: true }),
    delay: relative !== undefined ? { share: share.read(relative) ?? 0 } : seconds.read(absolute ?? '') ?? 0,
  };
}
const iterateBy = renamed({ el: 'element', wd: 'word', lt: 'letter' } as const);

function readTimeTarget(element: XmlElement | undefined, context: ReadContext): TimeTarget | undefined {
  for (const target of elements(element)) {
    if (target.name === 'p:sldTgt') return { slide: true };
    if (target.name === 'p:sndTgt') {
      const found = readTarget(target.attributes['r:embed'], context), name = target.attributes['name'];
      return { sound: { ...found, ...(name && { name }) } };
    }
    const shape = target.attributes['spid'];
    if (shape !== undefined) return { shape: shapeId(shape, context), ...(target.name === BOOKMARK ? { bookmark: target.attributes['bmkName'] ?? '' } : readTargetPart(elements(target)[0], context)) };
  }
  return undefined;
}

const BOOKMARK = 'p14:bmkTgt';

function readTargetPart(element: XmlElement | undefined, context: ReadContext): TimeTarget {
  const inner = elements(element)[0];
  const range = [integer.read(inner?.attributes['st'] ?? '') ?? 0, integer.read(inner?.attributes['end'] ?? '') ?? 0] as const;
  switch (element?.name) {
    case 'p:bg': return { background: true };
    case 'p:subSp': return { part: { shape: shapeId(element.attributes['spid'] ?? '', context) } };
    case 'p:txEl': return inner?.name === 'p:pRg' ? { paragraphs: range } : inner?.name === 'p:charRg' ? { characters: range } : {};
    case 'p:oleChartEl': return { part: { series: integer.read(element.attributes['lvl'] ?? '') ?? 0, step: element.attributes['type'] ?? '' } };
    case 'p:graphicEl': {
      const step = inner?.attributes['bldStep'];
      if (inner?.name === 'a:dgm') return { part: { diagram: inner.attributes['id'] ?? '', ...(step && { step }) } };
      return { part: { ...readAttributes(inner?.attributes, CHART_PART), ...(step && { step }) } };
    }
    default: return {};
  }
}
const CHART_PART: AttributeTable<{ series: number; category: number }> = { series: ['seriesIdx', integer], category: ['categoryIdx', integer] };

const contentOf = (element: XmlElement): string => element.children.filter((node) => typeof node === 'string').join('').trim();

function readPoint(element: XmlElement | undefined): { x: number; y: number } | undefined {
  return element && { x: share.read(element.attributes['x'] ?? '') ?? 0, y: share.read(element.attributes['y'] ?? '') ?? 0 };
}

function readEnds(element: XmlElement, type: NodeType, context: ReadContext): Partial<TimeNode> {
  const result: { from?: TimeValue; to?: TimeValue; by?: TimeValue } = {};
  for (const key of ENDS) {
    const attribute = element.attributes[key], codec = VALUES[type];
    const value = codec ? (attribute === undefined ? undefined : codec.read(attribute)) : readValue(child(element, `p:${key}`), type, context);
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function readValue(element: XmlElement | undefined, type: NodeType, context: ReadContext): TimeValue | undefined {
  if (!element) return undefined;
  if (type === 'motion' || type === 'scale') return readPoint(element);
  const value = elements(element)[0];
  const at = (name: string, codec = share) => codec.read(entryOf(value?.attributes, name) ?? '') ?? 0;
  switch (value?.name) {
    case 'p:strVal': return value.attributes['val'] ?? '';
    case 'p:fltVal': case 'p:intVal': return parseFloat(value.attributes['val'] ?? '') || 0;
    case 'p:boolVal': return flag.read(value.attributes['val'] ?? '');
    case 'p:rgb': return { channels: [at('r'), at('g'), at('b')] };
    case 'p:hsl': return { channels: [at('h', degrees), at('s'), at('l')] };
  }
  const color = readColor(value?.name === 'p:clrVal' ? value : element);
  return color && { color };
}

function readKeyframes(parent: XmlElement | undefined, context: ReadContext): Partial<TimeNode> {
  const keyframes = [...elements(parent, 'p:tav')].map((element) => {
    const value = readValue(child(element, 'p:val'), 'animate', context), formula = element.attributes['fmla'];
    return { at: orIndefinite(share).read(element.attributes['tm'] ?? '0') ?? 0, ...(value !== undefined && { value }), ...(formula && { formula }) };
  });
  return keyframes.length ? { keyframes } : {};
}

// What was read of each kind of node, for the rest to be kept.
const KNOWN = Object.fromEntries(Object.keys(ELEMENT).map((key) => {
  const type = key as NodeType;
  const time: Known = {
    attributes: [...attributeNames(TIME), ...attributeNames(PRESET), PRESET_BOUNCE],
    children: { 'p:stCondLst': true, 'p:endCondLst': true, 'p:endSync': true, 'p:iterate': true, 'p:childTnLst': true, 'p:subTnLst': true },
  };
  const inner = { 'p:cTn': time, 'p:tgtEl': true, 'p:attrNameLst': true } as const;
  return [type, {
    attributes: [...attributeNames(OWN[type] ?? {}), ...(VALUES[type] ? ENDS : []), 'cmd', ...(type === 'command' ? ['type'] : []), 'fullScrn', 'isNarration'],
    children: {
      'p:cTn': time, 'p:cBhvr': { attributes: ['additive'], children: inner }, 'p:cMediaNode': { attributes: attributeNames(MEDIA), children: inner },
      'p:nextCondLst': true, 'p:prevCondLst': true, 'p:from': true, 'p:to': true, 'p:by': true, 'p:rCtr': true, 'p:tavLst': true,
    },
  } satisfies Known];
})) as unknown as Readonly<Record<NodeType, Known>>;

// ---- writing ----

export function writeTiming(timing: Timing, context: WriteContext): XmlElement {
  const builds = timing.builds?.length ? activeBuilds(timing.builds, timing.root, context).map((build) => writeBuild(build, context)) : undefined;
  return merge(xml('p:timing', null,
    timing.root && xml('p:tnLst', null, writeNode(timing.root, context)),
    listOf('p:bldLst', builds)), timing.extra, context);
}

// What came with PowerPoint 2010 is for those who know it, and all others find the same without it: as PowerPoint writes it.
// What waits for a bookmark in a film waits for a click on the film there.
export function forEverybody(timing: XmlElement): XmlElement {
  const plain = withoutNews(timing);
  return plain === timing ? timing : xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: 'p14' }, timing), xml('mc:Fallback', null, plain));
}
function withoutNews(element: XmlElement): XmlElement {
  const bookmark = element.name === 'p:cond' ? child(child(element, 'p:tgtEl'), BOOKMARK) : undefined;
  if (bookmark) return xml('p:cond', { ...element.attributes, evt: 'onClick' }, xml('p:tgtEl', null, xml('p:spTgt', { spid: bookmark.attributes['spid'] })));
  const kept = Object.entries(element.attributes).filter(([name]) => !name.startsWith('p14:')), children = element.children.map((node) => (isElement(node) ? withoutNews(node) : node));
  const isSame = kept.length === Object.keys(element.attributes).length && children.every((node, i) => node === element.children[i]);
  return isSame ? element : { ...element, attributes: Object.fromEntries(kept), children };
}

// Lists that are empty are not written: the schema wants something in them.
const listOf = (name: string, children: readonly XmlElement[] | undefined): XmlElement | undefined => (children?.length ? xml(name, null, children) : undefined);

function writeNode(node: TimeNode, context: WriteContext): XmlElement {
  const { type, preset, iterate, media, command } = node, bounce = preset && bounceIn(node);
  const time = xml('p:cTn', { ...writeAttributes(node, { id: TIME.id! }), ...(preset && writeAttributes(preset, PRESET)), ...writeAttributes(node, TIME), [PRESET_BOUNCE]: bounce === undefined ? bounce : share.write(bounce) },
    writeConditions('p:stCondLst', node.start, context),
    writeConditions('p:endCondLst', node.end, context),
    node.endSync && writeCondition('p:endSync', node.endSync, context),
    iterate && xml('p:iterate', { type: iterateBy.write(iterate.by), backwards: iterate.backwards },
      typeof iterate.delay === 'number' ? xml('p:tmAbs', { val: seconds.write(iterate.delay) }) : xml('p:tmPct', { val: share.write(iterate.delay.share) })),
    listOf('p:childTnLst', node.children?.map((inner) => writeNode(inner, context))),
    listOf('p:subTnLst', node.followers?.map((inner) => writeNode(inner, context))));
  const target = writeTarget(node.target, context);

  const element = (attributes: Readonly<Record<string, string | boolean | undefined>> | null, ...children: Parameters<typeof xml>[2][]) =>
    merge(xml(ELEMENT[type], { ...writeAttributes(node, OWN[type] ?? {}), ...attributes }, children), node.extra, context);
  if (type === 'parallel' || type === 'exclusive') return element(null, time);
  if (type === 'sequence') return element(null, time, writeConditions('p:prevCondLst', node.previous, context), writeConditions('p:nextCondLst', node.next, context));
  if (type === 'audio' || type === 'video') {
    return element({ fullScrn: type === 'video' ? media?.fullScreen : undefined, isNarration: type === 'audio' ? media?.narration : undefined },
      xml('p:cMediaNode', media && writeAttributes(media, MEDIA), time, target));
  }
  const behavior = xml('p:cBhvr', { additive: node.additive }, time, target,
    listOf('p:attrNameLst', node.attribute?.map((name) => xml('p:attrName', null, name))));
  if (type === 'command') return element({ type: command && commandType.write(command.type), cmd: command?.text }, behavior);
  if (type === 'rotate' || type === 'animate') {
    const ends = Object.fromEntries(ENDS.flatMap((key) => (node[key] === undefined ? [] : [[key, (VALUES[type] as Codec<unknown>).write(node[key])]])));
    return element(ends, behavior, listOf('p:tavLst', node.keyframes?.map(({ at, value, formula }) =>
      xml('p:tav', { tm: orIndefinite(share).write(at), fmla: formula }, value !== undefined && xml('p:val', null, writeValue(value, node, context))))));
  }
  const ends = (type === 'set' ? (['to'] as const) : (['by', 'from', 'to'] as const)).map((key) => writeEnd(key, node, context));
  return element(null, behavior, ends, node.center && xml('p:rCtr', writePoint(node.center)));
}

const writePoint = ({ x, y }: { x: number; y: number }) => ({ x: share.write(x), y: share.write(y) });

function writeEnd(key: (typeof ENDS)[number], node: TimeNode, context: WriteContext): XmlElement | undefined {
  const value = node[key];
  if (value === undefined) return undefined;
  if (typeof value === 'object' && 'x' in value) return xml(`p:${key}`, writePoint(value));
  return xml(`p:${key}`, null, node.type === 'color' && typeof value === 'object' && 'color' in value ? writeColor(value.color) : writeValue(value, node, context));
}

function writeValue(value: TimeValue, node: TimeNode, context: WriteContext): XmlElement | undefined {
  if (typeof value === 'string') return xml('p:strVal', { val: value });
  if (typeof value === 'number') return xml('p:fltVal', { val: value });
  if (typeof value === 'boolean') return xml('p:boolVal', { val: value });
  if ('color' in value) return xml('p:clrVal', null, writeColor(value.color));
  if ('x' in value) return undefined;
  const [a, b, c] = value.channels;
  return node.colorSpace === 'hsl'
    ? xml('p:hsl', { h: degrees.write(a), s: share.write(b), l: share.write(c) })
    : xml('p:rgb', { r: share.write(a), g: share.write(b), b: share.write(c) });
}

const writeConditions = (name: string, conditions: readonly TimeCondition[] | undefined, context: WriteContext): XmlElement | undefined =>
  listOf(name, conditions?.map((condition) => writeCondition('p:cond', condition, context)));

const writeCondition = (name: string, condition: TimeCondition, context: WriteContext): XmlElement => xml(name, writeAttributes(condition, CONDITION),
  condition.target ? writeTarget(condition.target, context)
    : condition.node !== undefined ? xml('p:tn', { val: condition.node })
      : condition.children && xml('p:rtn', { val: condition.children }));

function writeTarget(target: TimeTarget | undefined, context: WriteContext): XmlElement | undefined {
  if (!target) return undefined;
  if (target.sound) {
    const { media, url, name } = target.sound, id = url === undefined ? relateMedia(media, context, 'audio') : context.package.relate(context.source, 'audio', url, { external: true });
    return xml('p:tgtEl', null, xml('p:sndTgt', { 'r:embed': id ?? '', name }));
  }
  if (target.shape === undefined) return xml('p:tgtEl', null, xml('p:sldTgt'));
  if (target.bookmark !== undefined) return xml('p:tgtEl', null, xml(BOOKMARK, { spid: shapeNumber(target.shape, context), bmkName: target.bookmark }));
  return xml('p:tgtEl', null, xml('p:spTgt', { spid: shapeNumber(target.shape, context) }, writeTargetPart(target, context)));
}

function writeTargetPart({ background, paragraphs, characters, part }: TimeTarget, context: WriteContext): XmlElement | undefined {
  if (background) return xml('p:bg');
  if (paragraphs) return xml('p:txEl', null, xml('p:pRg', { st: paragraphs[0], end: paragraphs[1] }));
  if (characters) return xml('p:txEl', null, xml('p:charRg', { st: characters[0], end: characters[1] }));
  if (!part) return undefined;
  if ('shape' in part) return xml('p:subSp', { spid: shapeNumber(part.shape, context) });
  if ('diagram' in part) return xml('p:graphicEl', null, xml('a:dgm', { id: part.diagram || undefined, bldStep: part.step }));
  return xml('p:graphicEl', null, xml('a:chart', { seriesIdx: part.series, categoryIdx: part.category, bldStep: part.step ?? 'gridLegend' }));
}

// ---- builds ----

// Some binary presentations still list builds of effects that have gone.
// Each animation group names the shapes it moves on its descendant nodes.
function activeBuilds(builds: readonly Build[], root: TimeNode | undefined, context: WriteContext): readonly Build[] {
  const animated = new Set<string>(), groups: number[] = [];
  const visit = (node: TimeNode): void => {
    if (node.group !== undefined) groups.push(node.group);
    if (node.target?.shape !== undefined) for (const group of groups) animated.add(`${group}:${node.target.shape}`);
    node.children?.forEach(visit);
    node.followers?.forEach(visit);
    if (node.group !== undefined) groups.pop();
  };
  if (root) visit(root);
  const active = builds.filter(({ group, shape }) => animated.has(`${group}:${shape}`));
  if (active.length !== builds.length) context.warn?.({ message: 'Builds without a corresponding animation are left out' });
  return active;
}

const BUILD: AttributeTable<Build> = { group: ['grpId', integer], expanded: ['uiExpand', flag] };
const TEXT_BUILD: AttributeTable<Build> = {
  by: ['build', text], level: ['bldLvl', integer], background: ['animBg', flag], backwards: ['rev', flag], after: ['advAuto', orIndefinite(seconds)],
};
const BUILD_ELEMENTS: Readonly<Record<string, Build['type']>> = { 'p:bldP': 'text', 'p:bldDgm': 'diagram', 'p:bldOleChart': 'chart', 'p:bldGraphic': 'graphic' };

function readBuild(element: XmlElement, context: ReadContext): Build | undefined {
  const type = entryOf(BUILD_ELEMENTS, element.name), shape = element.attributes['spid'];
  if (!type || shape === undefined) return undefined;
  const own: AttributeTable<Build> = type === 'text' ? TEXT_BUILD : type === 'graphic' ? {} : { by: ['bld', text], background: ['animBg', flag] };
  const inner = elements(child(element, 'p:bldSub'))[0]; // graphic: a:bldDgm or a:bldChart
  const by = inner?.attributes['bld'], background = inner?.attributes['animBg'];
  const extra = keepLeftover(element, {
    attributes: ['spid', ...attributeNames(BUILD), ...attributeNames(own)],
    children: { 'p:bldAsOne': true, 'p:bldSub': true },
  }, context);
  return {
    type: inner?.name === 'a:bldChart' ? 'chart' : inner?.name === 'a:bldDgm' ? 'diagram' : type,
    shape: shapeId(shape, context), group: 0,
    ...readAttributes(element.attributes, { ...BUILD, ...own }),
    ...(by && { by }),
    ...(background && { background: flag.read(background)! }),
    ...extra,
  };
}

function writeBuild(build: Build, context: WriteContext): XmlElement {
  const { type, by, background } = build;
  const common = { spid: shapeNumber(build.shape, context), ...writeAttributes(build, BUILD) };
  if (type === 'text') return merge(xml('p:bldP', { ...common, ...writeAttributes(build, TEXT_BUILD) }), build.extra, context);
  const inner = type === 'graphic' ? xml('p:bldAsOne')
    : xml('p:bldSub', null, xml(type === 'chart' ? 'a:bldChart' : 'a:bldDgm', { bld: by, animBg: background }));
  return merge(xml('p:bldGraphic', common, inner), build.extra, context);
}
