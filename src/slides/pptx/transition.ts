// p:transition: how a slide comes in. PowerPoint's versions each added kinds in a namespace of their own, which older
// ones skip by mc:AlternateContent and show a fade instead.
import { entryOf } from '../../core/entries.ts';
import type { Transition } from '../model.ts';
import { readTarget, relateMedia, type ReadContext, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { attributeNames, flag, readAttributes, seconds, writeAttributes, type AttributeTable, type Codec } from './attributes.ts';
import { keepLeftover, merge } from './extra.ts';

// Which attributes each takes: `dir` is a side (l r u d), a corner (lu ru ld rd), either, 'in' or 'out', 'horz' or 'vert'.
const KINDS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  p: {
    blinds: ['dir'], checker: ['dir'], circle: [], comb: ['dir'], cover: ['dir'], cut: ['thruBlk'], diamond: [], dissolve: [], fade: ['thruBlk'],
    newsflash: [], plus: [], pull: ['dir'], push: ['dir'], random: [], randomBar: ['dir'], split: ['orient', 'dir'], strips: ['dir'], wedge: [],
    wheel: ['spokes'], wipe: ['dir'], zoom: ['dir'],
  },
  p14: {
    conveyor: ['dir'], doors: ['dir'], ferris: ['dir'], flash: [], flip: ['dir'], flythrough: ['dir', 'hasBounce'], gallery: ['dir'], glitter: ['dir', 'pattern'],
    honeycomb: [], pan: ['dir'], prism: ['dir', 'isContent', 'isInverted'], reveal: ['thruBlk', 'dir'], ripple: ['dir'], shred: ['pattern', 'dir'],
    switch: ['dir'], vortex: ['dir'], warp: ['dir'], wheelReverse: ['spokes'], window: ['dir'],
  },
  p15: { // all <p15:prstTrans prst="…">
    airplane: ['invX'], crush: [], curtains: [], drape: ['invX'], fallOver: ['invX'], fracture: [], origami: ['invX'], pageCurlDouble: ['invX'],
    pageCurlSingle: ['invX'], peelOff: ['invX'], prestige: [], wind: ['invX'],
  },
  p159: { morph: ['option'] },
};
const PREFIX: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(KINDS).flatMap(([prefix, kinds]) => Object.keys(kinds).map((kind) => [kind, prefix])));

const speed = { read: (text) => ({ slow: 'slow', med: 'medium', fast: 'fast' } as const)[text], write: (value) => (value === 'medium' ? 'med' : value) } satisfies Codec<NonNullable<Transition['speed']>>;
const ATTRIBUTES: AttributeTable<Transition> = { speed: ['spd', speed], onClick: ['advClick', flag], after: ['advTm', seconds], duration: ['p14:dur', seconds] };

// What these are if nothing is said. PowerPoint does not open a file that leaves it out, though it does with all the others.
const LEFT = { dir: 'l' }, NEEDED: Readonly<Record<string, Readonly<Record<string, string>>>> = { morph: { option: 'byObject' }, conveyor: LEFT, ferris: LEFT, flip: LEFT, gallery: LEFT, switch: LEFT };

export function readTransition(element: XmlElement, context: ReadContext): Transition {
  const kind = [...elements(element)].find(({ name }) => name !== 'p:sndAc' && !name.endsWith(':extLst'));
  const { prst, ...said } = kind?.attributes ?? {}, usual = entryOf(NEEDED, kind?.name.replace(/^.*:/, '') ?? '') ?? {};
  const options = Object.fromEntries(Object.entries(said).filter(([name, value]) => entryOf(usual, name) !== value));
  const start = child(element, 'p:sndAc', 'p:stSnd'), sound = child(start, 'p:snd');
  const { media } = readTarget(sound?.attributes['r:embed'], context), name = sound?.attributes['name'];
  const extra = keepLeftover(element, { attributes: attributeNames(ATTRIBUTES), children: { 'p:sndAc': true, ...(kind && { [kind.name]: true }) } }, context);
  return {
    type: prst ?? kind?.name.slice(kind.name.indexOf(':') + 1) ?? 'none',
    ...(Object.keys(options).length > 0 && { options }),
    ...readAttributes(element.attributes, ATTRIBUTES),
    ...(media !== undefined && { sound: { media, ...(name && { name }), ...(start?.attributes['loop'] === '1' && { loop: true }) } }),
    ...(child(element, 'p:sndAc', 'p:endSnd') && { sound: 'stop' as const }),
    ...extra,
  };
}

export function writeTransition(transition: Transition, context: WriteContext): XmlElement {
  const { type, options, sound, duration } = transition;
  const prefix = entryOf(PREFIX, type) ?? 'p';
  const known = entryOf(entryOf(KINDS, prefix)!, type);
  const allowed = Object.fromEntries(Object.entries(options ?? {}).filter(([name]) => known?.includes(name) || (prefix === 'p15' && name === 'invY')));
  const kind = known && (prefix === 'p15' ? xml('p15:prstTrans', { prst: type, ...allowed }) : xml(`${prefix}:${type}`, { ...entryOf(NEEDED, type), ...allowed }));
  const sounds = sound && xml('p:sndAc', null, sound === 'stop'
    ? xml('p:endSnd')
    : xml('p:stSnd', { loop: sound.loop || undefined }, xml('p:snd', { 'r:embed': relateMedia(sound.media, context, 'audio'), name: sound.name })));

  const { duration: _, ...plain } = transition;
  const element = (content: XmlElement | undefined, attributes: Transition) =>
    merge(xml('p:transition', writeAttributes(attributes, ATTRIBUTES), content, sounds), transition.extra, context);
  if (prefix === 'p' && duration === undefined) return element(kind, plain);
  return xml('mc:AlternateContent', null,
    xml('mc:Choice', { Requires: prefix === 'p' ? 'p14' : prefix }, element(kind, transition)),
    xml('mc:Fallback', null, element(prefix === 'p' ? kind : xml('p:fade'), plain)));
}
