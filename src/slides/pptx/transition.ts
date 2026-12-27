// p:transition: how a slide comes in. PowerPoint's versions each added kinds in a namespace of their own, which older
// ones skip by mc:AlternateContent and show a fade instead.
import { entryOf } from '../../core/entries.ts';
import type { Transition } from '../model.ts';
import { readTarget, relateMedia, type ReadContext, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { attributeNames, flag, readAttributes, seconds, writeAttributes, type AttributeTable, type Codec } from './attributes.ts';
import { allowedTime } from './allowed.ts';
import { keepLeftover, merge } from './extra.ts';

// PowerPoint rejects the whole file if an option has a value meant for another kind of transition. ECMA-376 §19.5
// and MS-PPTX §2.3, §2.4, §2.6. For example, six different sets of values go by the name 'dir'.
type Options = Readonly<Record<string, readonly string[] | ((value: string) => boolean)>>;
const FLAG = ['0', '1', 'true', 'false'], AXIS = { dir: ['horz', 'vert'] }, IN_OUT = { dir: ['in', 'out'] }, LEFT_RIGHT = { dir: ['l', 'r'] };
const SIDE = { dir: ['l', 'r', 'u', 'd'] }, CORNER = { dir: ['lu', 'ru', 'ld', 'rd'] }, EIGHT = { dir: [...SIDE.dir, ...CORNER.dir] };
const WHEEL = { spokes: (value: string) => /^\d+$/.test(value) && Number(value) < 2 ** 32 }, INVERT = { invX: FLAG, invY: FLAG };
const KINDS: Readonly<Record<string, Readonly<Record<string, Options>>>> = {
  p: {
    blinds: AXIS, checker: AXIS, circle: {}, comb: AXIS, cover: EIGHT, cut: { thruBlk: FLAG }, diamond: {}, dissolve: {}, fade: { thruBlk: FLAG },
    newsflash: {}, plus: {}, pull: EIGHT, push: SIDE, random: {}, randomBar: AXIS, split: { orient: AXIS.dir, ...IN_OUT }, strips: CORNER, wedge: {},
    wheel: WHEEL, wipe: SIDE, zoom: IN_OUT,
  },
  p14: {
    conveyor: LEFT_RIGHT, doors: AXIS, ferris: LEFT_RIGHT, flash: {}, flip: LEFT_RIGHT, flythrough: { ...IN_OUT, hasBounce: FLAG }, gallery: LEFT_RIGHT,
    glitter: { ...SIDE, pattern: ['diamond', 'hexagon'] }, honeycomb: {}, pan: SIDE, prism: { ...SIDE, isContent: FLAG, isInverted: FLAG },
    reveal: { thruBlk: FLAG, ...LEFT_RIGHT }, ripple: { dir: [...CORNER.dir, 'center'] }, shred: { pattern: ['strip', 'rectangle'], ...IN_OUT },
    switch: LEFT_RIGHT, vortex: SIDE, warp: IN_OUT, wheelReverse: WHEEL, window: AXIS,
  },
  p15: { // all <p15:prstTrans prst="…">
    airplane: INVERT, crush: INVERT, curtains: INVERT, drape: INVERT, fallOver: INVERT, fracture: INVERT, origami: INVERT, pageCurlDouble: INVERT,
    pageCurlSingle: INVERT, peelOff: INVERT, prestige: INVERT, wind: INVERT,
  },
  p159: { morph: { option: ['byObject', 'byWord', 'byChar'] } },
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
    ...(media !== undefined && { sound: { media, ...(name && { name }), ...(flag.read(start?.attributes['loop'] ?? '') && { loop: true }) } }),
    ...(child(element, 'p:sndAc', 'p:endSnd') && { sound: 'stop' as const }),
    ...extra,
  };
}

export function writeTransition(transition: Transition, context: WriteContext, warn?: (message: string) => void): XmlElement {
  const { type, options, sound, duration, after } = transition;
  const prefix = entryOf(PREFIX, type) ?? 'p';
  const known = entryOf(entryOf(KINDS, prefix)!, type);
  const allowed = Object.fromEntries(Object.entries(options ?? {}).filter(([name, value]) => {
    const choices = entryOf(known, name);
    if (typeof choices === 'function' ? choices(value) : choices?.includes(value)) return true;
    warn?.(`The option ${name} of the ${type} transition is left out`);
    return false;
  }));
  const kind = known && (prefix === 'p15' ? xml('p15:prstTrans', { prst: type, ...allowed }) : xml(`${prefix}:${type}`, { ...entryOf(NEEDED, type), ...allowed }));
  const sounds = sound && xml('p:sndAc', null, sound === 'stop'
    ? xml('p:endSnd')
    : xml('p:stSnd', { loop: sound.loop || undefined }, xml('p:snd', { 'r:embed': relateMedia(sound.media, context, 'audio'), name: sound.name })));

  const { duration: _, ...plain } = { ...transition, ...(after !== undefined && { after: allowedTime(after, warn) }) };
  const element = (content: XmlElement | undefined, attributes: Transition) =>
    merge(xml('p:transition', writeAttributes(attributes, ATTRIBUTES), content, sounds), transition.extra, context);
  if (prefix === 'p' && duration === undefined) return element(kind, plain);
  return xml('mc:AlternateContent', null,
    xml('mc:Choice', { Requires: prefix === 'p' ? 'p14' : prefix }, element(kind, { ...plain, ...(duration !== undefined && { duration: allowedTime(duration, warn) }) })),
    xml('mc:Fallback', null, element(prefix === 'p' ? kind : xml('p:fade'), plain)));
}
