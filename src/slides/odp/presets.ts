// The effects that people choose from: PowerPoint's numbers for them and LibreOffice's names.
import { entryOf } from '../../core/entries.ts';

type Class = 'entr' | 'exit' | 'emph' | 'path' | 'mediacall' | 'verb';

// By number, from 1 on
const NAMES: Readonly<Partial<Record<Class, readonly string[]>>> = {
  entr: ('appear fly-in venetian-blinds box checkerboard circle fly-in-slow diamond dissolve-in fade-in flash-once peek-in plus random-bars spiral-in split stretchy diagonal-squares swivel wedge wheel wipe zoom random '
    + 'boomerang bounce colored-lettering movie-credits ease-in float turn-and-grow - - breaks pinwheel - rise-up falling-in thread unfold whip ascend center-revolve - fade-in-and-swivel - descend sling spin-in '
    + 'compress magnify curve-up fade-in-and-zoom glide expand flip - fold').split(' '),
  exit: ('disappear fly-out venetian-blinds box checkerboard circle crawl-out diamond dissolve fade-out flash-once peek-out plus random-bars spiral-out split collapse diagonal-squares swivel wedge wheel wipe zoom random '
    + 'boomerang bounce colored-lettering movie-credits ease-out float turn-and-grow - - breaks pinwheel - sink-down swish thread unfold whip descend center-revolve - fade-out-and-swivel - ascend sling spin-out '
    + 'stretchy magnify curve-down fade-out-and-zoom glide contract flip - fold').split(' '),
  emph: ('fill-color font font-color font-size font-style grow-and-shrink line-color spin transparency bold-flash - - - blast bold-reveal color-over-by-word - reveal-underline color-blend color-over-by-letter '
    + 'complementary-color complementary-color-2 contrasting-color darken desaturate flash-bulb flicker grow-with-color - lighten style-emphasis teeter vertical-highlight wave blink shimmer').split(' '),
  path: ('circle right-triangle diamond hexagon 5-point-star crescent-moon square trapezoid heart octagon 6-point-star oval equal-triangle parallelogram pentagon 4-point-star 8-point-star teardrop pointy-star curved-square '
    + 'curved-x vertical-figure-8 curvy-star loop-de-loop buzz-saw horizontal-figure-8 peanut figure-8-four neutron swoosh bean clover inverted-triangle inverted-square left turn-down-right arc-down zigzag s-curve-2 '
    + 'sine-wave bounce-left down turn-up arc-up heartbeat spiral-right wave curvy-left diagonal-down-right turn-down arc-left funnel spring bounce-right spiral-left diagonal-up-right turn-up-right arc-right s-curve-1 '
    + 'decaying-wave curvy-right stairs-down right up').split(' '),
  mediacall: ['start', 'toggle-pause', 'stop'],
};
const CLASSES: Readonly<Record<string, readonly [Class, string]>> = {
  entrance: ['entr', 'entrance'], exit: ['exit', 'exit'], emphasis: ['emph', 'emphasis'], 'motion-path': ['path', 'motionpath'], 'media-call': ['mediacall', 'media'], 'ole-action': ['verb', 'ole'],
};
const CLASS_NAMES = Object.fromEntries(Object.entries(CLASSES).map(([name, [ours, prefix]]) => [ours, { name, prefix }]));

// Directions, by number. Some effects have other words for some.
const DIRECTIONS: Readonly<Record<number, string>> = {
  1: 'from-top', 2: 'from-right', 3: 'from-top-right', 4: 'from-bottom', 5: 'horizontal', 6: 'from-bottom-right', 8: 'from-left', 9: 'from-top-left', 10: 'vertical', 12: 'from-bottom-left', 16: 'in',
  21: 'vertical-in', 26: 'horizontal-in', 32: 'out', 36: 'out-from-screen-center', 37: 'vertical-out', 42: 'horizontal-out',
};
const OWN: Readonly<Record<number, Readonly<Record<number, string>>>> = {
  5: { 5: 'downward', 10: 'across' }, 17: { 10: 'across' }, 18: { 3: 'right-to-top', 6: 'right-to-bottom', 9: 'left-to-top', 12: 'left-to-bottom' },
};
const numberOf = (table: Readonly<Record<number, string>> | undefined, name: string): number | undefined => {
  const found = Object.entries(table ?? {}).find(([, one]) => one === name);
  return found && Number(found[0]);
};

export interface Preset { readonly class: string; readonly id: number; readonly subtype?: number }

// Other programs have the names as they show them: 'Diagonal Squares'.
const plain = (name: string): string => name.trim().toLowerCase().replace(/[\s_]+/g, '-');

export function readPreset(kind: string | undefined, name = '', subtype?: string): Preset | undefined {
  const own = entryOf(CLASSES, kind ?? '');
  if (!own) return undefined;
  const id = (NAMES[own[0]]?.indexOf(plain(name).replace(/^ooo-[a-z]+-/, '')) ?? -1) + 1, said = plain(subtype ?? '');
  const number = /^\d+$/.test(said) ? Number(said) : numberOf(OWN[id], said) ?? numberOf(DIRECTIONS, said);
  return { class: own[0], id, ...(number !== undefined && { subtype: number }) };
}

export function writePreset({ class: kind, id, subtype }: Preset): Readonly<Record<string, string | undefined>> {
  const own = entryOf(CLASS_NAMES, kind), name = own && NAMES[kind as Class]?.[id - 1];
  if (!own) return {};
  return {
    'presentation:preset-class': own.name, 'presentation:preset-id': name && name !== '-' ? `ooo-${own.prefix}-${name}` : undefined,
    'presentation:preset-sub-type': subtype ? OWN[id]?.[subtype] ?? DIRECTIONS[subtype] ?? String(subtype) : undefined,
  };
}
