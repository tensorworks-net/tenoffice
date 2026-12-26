// How a slide comes in: SMIL's names for it (smil:type, smil:subtype, smil:direction), as LibreOffice uses them for the
// transitions of PowerPoint, ↔ `Transition`. For what has no name there it is a fade, with what the file says in `extra`.
// The page's style says whether it is slow, medium or fast; how long it takes is said by a second description among the
// animations of the page, an <anim:transitionFilter>.
import { entryOf } from '../../core/entries.ts';
import type { OdfInput } from '../../core/odf/context.ts';
import { child, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import { duration, toDuration, type Attributes } from '../../core/odf/values.ts';
import { parseKept } from '../../core/odf/kept.ts';
import type { Transition } from '../model.ts';
import { readTime } from './times.ts';

type Options = NonNullable<Transition['options']>;
interface Kind { readonly type: string; readonly options?: Options }
interface Named { readonly name: string; readonly color?: string } // 'type subtype reverse'

// Where the slide comes from, and where it goes
const FROM = [['Left', 'r'], ['Right', 'l'], ['Bottom', 'u'], ['Top', 'd'], ['BottomRight', 'lu'], ['BottomLeft', 'ru'], ['TopRight', 'ld'], ['TopLeft', 'rd']] as const;
const BLADES = [['oneBlade', '1'], ['twoBladeVertical', '2'], ['threeBlade', '3'], ['fourBlade', '4'], ['eightBlade', '8']] as const;

const TABLE: readonly (readonly [Named, Kind])[] = [
  [{ name: 'ellipseWipe circle' }, { type: 'circle' }], [{ name: 'irisWipe diamond' }, { type: 'diamond' }], [{ name: 'dissolve' }, { type: 'dissolve' }], [{ name: 'zoom rotateIn' }, { type: 'newsflash' }],
  [{ name: 'fourBoxWipe cornersOut' }, { type: 'plus' }], [{ name: 'random' }, { type: 'random' }], [{ name: 'fanWipe centerTop' }, { type: 'wedge' }], [{ name: 'fade crossfade' }, { type: 'fade' }],
  [{ name: 'fade fadeOverColor', color: '#ffffff' }, { type: 'flash' }], [{ name: 'fade fadeOverColor', color: '#000000' }, { type: 'fade', options: { thruBlk: '1' } }],
  [{ name: 'barWipe fadeOverColor', color: '#000000' }, { type: 'cut', options: { thruBlk: '1' } }], [{ name: 'miscShapeWipe heart' }, { type: 'honeycomb' }],
  [{ name: 'blindsWipe horizontal' }, { type: 'blinds', options: { dir: 'horz' } }], [{ name: 'blindsWipe vertical' }, { type: 'blinds', options: { dir: 'vert' } }],
  [{ name: 'checkerBoardWipe across' }, { type: 'checker', options: { dir: 'horz' } }], [{ name: 'checkerBoardWipe down' }, { type: 'checker', options: { dir: 'vert' } }],
  [{ name: 'pushWipe combHorizontal' }, { type: 'comb', options: { dir: 'horz' } }], [{ name: 'pushWipe combVertical' }, { type: 'comb', options: { dir: 'vert' } }],
  [{ name: 'randomBarWipe horizontal' }, { type: 'randomBar', options: { dir: 'horz' } }], [{ name: 'randomBarWipe vertical' }, { type: 'randomBar', options: { dir: 'vert' } }],
  ...FROM.flatMap(([from, dir], i) => [
    [{ name: `slideWipe from${from}` }, { type: 'cover', options: { dir } }], [{ name: `slideWipe from${from} reverse` }, { type: 'pull', options: { dir } }],
    ...(i < 4 ? [[{ name: `pushWipe from${from}` }, { type: 'push', options: { dir } }]] as const : []),
  ] as const),
  [{ name: 'barWipe leftToRight reverse' }, { type: 'wipe', options: { dir: 'l' } }], [{ name: 'barWipe leftToRight' }, { type: 'wipe', options: { dir: 'r' } }],
  [{ name: 'barWipe topToBottom reverse' }, { type: 'wipe', options: { dir: 'u' } }], [{ name: 'barWipe topToBottom' }, { type: 'wipe', options: { dir: 'd' } }],
  [{ name: 'waterfallWipe horizontalRight' }, { type: 'strips', options: { dir: 'ld' } }], [{ name: 'waterfallWipe horizontalLeft' }, { type: 'strips', options: { dir: 'rd' } }],
  [{ name: 'waterfallWipe horizontalLeft reverse' }, { type: 'strips', options: { dir: 'lu' } }], [{ name: 'waterfallWipe horizontalRight reverse' }, { type: 'strips', options: { dir: 'ru' } }],
  ...(['horizontal', 'vertical'] as const).flatMap((way) => [
    [{ name: `barnDoorWipe ${way} reverse` }, { type: 'split', options: { orient: way.slice(0, 4), dir: 'in' } }], [{ name: `barnDoorWipe ${way}` }, { type: 'split', options: { orient: way.slice(0, 4), dir: 'out' } }],
  ] as const),
  ...BLADES.map(([name, spokes]) => [{ name: `pinWheelWipe ${name}` }, { type: 'wheel', options: { spokes } }] as const),
  [{ name: 'irisWipe rectangle' }, { type: 'zoom', options: { dir: 'out' } }], [{ name: 'irisWipe rectangle reverse' }, { type: 'zoom', options: { dir: 'in' } }],
  [{ name: 'miscShapeWipe cornersOut' }, { type: 'prism' }], [{ name: 'miscShapeWipe cornersIn' }, { type: 'prism', options: { isInverted: '1' } }], [{ name: 'miscShapeWipe vertical' }, { type: 'vortex' }],
  [{ name: 'miscShapeWipe diamond' }, { type: 'glitter' }], [{ name: 'miscShapeWipe horizontal' }, { type: 'ripple' }], [{ name: 'miscShapeWipe leftToRight' }, { type: 'fallOver' }],
];
// What else means one of them: old files, and other subtypes that differ in little.
const ALIKE: Readonly<Record<string, Kind>> = {
  'ellipseWipe horizontal': { type: 'circle' }, 'ellipseWipe vertical': { type: 'circle' }, 'fade': { type: 'fade' }, 'fade fadeToColor': { type: 'fade', options: { thruBlk: '1' } }, 'fade fadeFromColor': { type: 'fade', options: { thruBlk: '1' } },
  'clockWipe clockwiseTwelve': { type: 'wheel', options: { spokes: '1' } }, 'clockWipe clockwiseTwelve reverse': { type: 'wheelReverse', options: { spokes: '1' } },
  // Those that LibreOffice draws in depth
  'miscShapeWipe topToBottom': { type: 'flip' }, 'miscShapeWipe bottomRight': { type: 'switch' }, 'miscShapeWipe topLeft': { type: 'circle' }, 'miscShapeWipe circle': { type: 'circle' }, 'miscShapeWipe across': { type: 'checker', options: { dir: 'horz' } },
  'miscShapeWipe bottomLeft': { type: 'blinds', options: { dir: 'vert' } }, 'miscShapeWipe topCenter': { type: 'blinds', options: { dir: 'horz' } }, 'miscShapeWipe fanOutHorizontal': { type: 'blinds', options: { dir: 'horz' } },
  'miscShapeWipe rightCenter': { type: 'dissolve' }, 'miscShapeWipe bottomCenter': { type: 'dissolve' },
  'zoom': { type: 'zoom', options: { dir: 'in' } }, 'fourBoxWipe cornersIn': { type: 'plus' }, 'pinWheelWipe twoBladeHorizontal': { type: 'wheel', options: { spokes: '2' } },
};
const keyOf = ({ type, options = {} }: Kind): string => `${type} ${Object.entries(options).sort().map((entry) => entry.join('=')).join(' ')}`;
const BY_NAME = new Map(TABLE.map(([{ name, color }, kind]) => [color ? `${name} ${color}` : name, kind])), BY_KIND = new Map(TABLE.map(([name, kind]) => [keyOf(kind), name]));
// Directions that they have when they say none
const USUAL: Readonly<Record<string, Options>> = {
  blinds: { dir: 'horz' }, checker: { dir: 'horz' }, comb: { dir: 'horz' }, randomBar: { dir: 'horz' }, cover: { dir: 'l' }, pull: { dir: 'l' }, push: { dir: 'l' }, wipe: { dir: 'l' }, strips: { dir: 'lu' }, zoom: { dir: 'out' },
  split: { orient: 'horz', dir: 'out' }, wheel: { spokes: '4' },
};
const NAMES = ['smil:type', 'smil:subtype', 'smil:direction', 'smil:fadeColor'] as const;
const PROPERTIES = 'style:drawing-page-properties';

// ---- reading ----

// `style` is what the page's style says, `properties` the element with it, for the sound in there, and `begins` what the
// animations say about the page: that a sound goes on and on, or that the one that plays ends, only they do.
export function readTransition(style: Attributes, properties: XmlElement | undefined, begins: XmlElement | undefined, input: OdfInput): Transition | undefined {
  const filter = child(begins, 'anim:transitionFilter')?.attributes, audio = child(begins, 'anim:audio'), ends = child(begins, 'anim:command')?.attributes['anim:command'] === 'stop-audio';
  const look = { ...(style['smil:type'] === undefined && Object.fromEntries(NAMES.flatMap((name) => (filter?.[name] === undefined ? [] : [[name, filter[name]]])))), ...style }, seconds = readTime(filter?.['smil:dur']);
  const [type, subtype, direction, color] = NAMES.map((name, i) => (i === 3 ? look[name]?.toLowerCase() : look[name])), old = look['presentation:transition-style'];
  const name = [type, subtype, direction === 'reverse' && 'reverse'].filter(Boolean).join(' '), known = type ? BY_NAME.get(name) ?? BY_NAME.get(`${name} ${color ?? '#000000'}`) ?? entryOf(ALIKE, name) : readOld(old);
  const kind: Kind = known ?? (type || (old && old !== 'none') ? { type: 'fade' } : { type: 'none' });
  const speed = SPEEDS.get(look['presentation:transition-speed'] ?? '');
  const after = look['presentation:transition-type'] === 'automatic' ? duration(look['presentation:duration']) ?? 0 : undefined;
  const file = readSound(child(properties, 'presentation:sound') ?? audio, input), sound = ends ? 'stop' : file && audio?.attributes['smil:repeatCount'] === 'indefinite' ? { ...file, loop: true } : file;
  if (kind.type === 'none' && after === undefined && !sound) return undefined;
  // What the table would say otherwise when it is written
  const said = Object.fromEntries(NAMES.flatMap((attribute) => (look[attribute] ? [[attribute, look[attribute]]] : [])));
  const differs = type && JSON.stringify(namesOf(kind)) !== JSON.stringify(said);
  return {
    type: kind.type, ...(kind.options && { options: kind.options }), ...(kind.type !== 'none' && { duration: typeof seconds === 'number' ? seconds : TAKES[speed ?? 'medium'] }), ...(speed && kind.type !== 'none' && { speed }), ...(after !== undefined && { after }), ...(sound && { sound }),
    ...(differs && { extra: serialize(xml(PROPERTIES, said)) }),
  };
}
const TAKES = { slow: 3, medium: 2, fast: 1 } as const; // seconds, where the animations do not say: LibreOffice's
const SPEEDS = new Map([['slow', 'slow'], ['medium', 'medium'], ['fast', 'fast']] as const) as ReadonlyMap<string, NonNullable<Transition['speed']>>;

const SIDES: Readonly<Record<string, string>> = { left: 'r', right: 'l', top: 'd', bottom: 'u', upperleft: 'rd', upperright: 'ld', lowerleft: 'ru', lowerright: 'lu' };
const OPPOSITE: Readonly<Record<string, string>> = { l: 'r', r: 'l', u: 'd', d: 'u' };

// The names of before SMIL: 'fade-from-left', 'move-from-top', 'open-vertical'…
function readOld(name = 'none'): Kind | undefined {
  const [, what, side] = /^(fade|move|uncover-to|uncover|roll|stretch)-(?:from-)?(.+)$/.exec(name) ?? [], dir = entryOf(SIDES, side ?? '');
  if (dir) return what === 'move' || what === 'stretch' ? { type: 'cover', options: { dir } } : what?.startsWith('uncover') ? { type: 'pull', options: { dir: name.startsWith('uncover-to') ? dir.replace(/./g, (one) => entryOf(OPPOSITE, one)!) : dir } } : dir.length > 1 ? { type: 'strips', options: { dir } } : { type: 'wipe', options: { dir: entryOf(OPPOSITE, dir) ?? dir } };
  return entryOf(OLD, name);
}
const OLD: Readonly<Record<string, Kind>> = {
  dissolve: { type: 'dissolve' }, random: { type: 'random' }, 'fade-from-center': { type: 'zoom', options: { dir: 'out' } }, 'fade-to-center': { type: 'zoom', options: { dir: 'in' } }, clockwise: { type: 'wheel', options: { spokes: '1' } },
  'open-vertical': { type: 'split', options: { orient: 'vert', dir: 'out' } }, 'open-horizontal': { type: 'split', options: { orient: 'horz', dir: 'out' } }, 'close-vertical': { type: 'split', options: { orient: 'vert', dir: 'in' } },
  'close-horizontal': { type: 'split', options: { orient: 'horz', dir: 'in' } }, 'vertical-stripes': { type: 'blinds', options: { dir: 'vert' } }, 'horizontal-stripes': { type: 'blinds', options: { dir: 'horz' } },
  'vertical-lines': { type: 'randomBar', options: { dir: 'vert' } }, 'horizontal-lines': { type: 'randomBar', options: { dir: 'horz' } }, 'vertical-checkerboard': { type: 'checker', options: { dir: 'vert' } },
  'horizontal-checkerboard': { type: 'checker', options: { dir: 'horz' } }, 'fly-away': { type: 'newsflash' }, melt: { type: 'dissolve' },
};

function readSound(element: XmlElement | undefined, input: OdfInput): Exclude<Transition['sound'], 'stop'> {
  const href = element?.attributes['xlink:href'], media = href ? input.media.add(input.file, href) : undefined;
  if (href && !media) input.warn({ message: `The sound ${href} is not in the file and is left out`, where: 'content.xml' });
  return media ? { media } : undefined;
}

// ---- writing ----

const namedAs = ({ type, options }: Kind) => BY_KIND.get(keyOf({ type, options: { ...entryOf(USUAL, type), ...options } }));
// The attributes of the name of a transition
export function namesOf({ type, options }: Kind): Attributes {
  const named = namedAs({ type, ...(options && { options }) }) ?? BY_KIND.get(keyOf({ type, options: entryOf(USUAL, type) ?? {} })) ?? (type === 'none' || type === 'cut' ? undefined : BY_KIND.get('fade ')!);
  if (!named) return {};
  const [first = '', subtype, direction] = named.name.split(' ');
  return { 'smil:type': first, ...(subtype && { 'smil:subtype': subtype }), ...(direction && { 'smil:direction': direction }), ...(named.color && { 'smil:fadeColor': named.color }) };
}

export function writeTransition({ type, options, duration: seconds, speed, after, onClick, extra }: Transition, warn: (message: string) => void): Record<string, string | undefined> {
  if (!extra && type !== 'none' && type !== 'cut' && !namedAs({ type, ...(options && { options }) })) warn('Transitions that OpenDocument does not have are written as the most similar ones, or fade');
  if (onClick === false) warn('That a click does not go on to the next slide cannot be written in this format');
  const kept = extra ? parseKept(extra).find(({ name }) => name === PROPERTIES)?.attributes : undefined, names = kept ?? namesOf({ type, ...(options && { options }) });
  const quick = speed ?? (seconds === undefined ? undefined : seconds <= 0.5 ? 'fast' : seconds < 1.5 ? 'medium' : 'slow');
  return {
    ...names, ...(names['smil:type'] && { 'presentation:transition-speed': quick }), ...(after !== undefined && { 'presentation:transition-type': 'automatic', 'presentation:duration': toDuration(after) }),
  };
}
