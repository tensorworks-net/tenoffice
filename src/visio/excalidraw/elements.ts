// What an element of Excalidraw says, whatever wrote it: with the usual where it says nothing, in the words of today where it is an
// old one, and without what cannot be. What it says beyond that stays in `raw`, which is the element as it was.
import { entryOf } from '../../core/entries.ts';
import { fontId, lineOf, USUAL_FONT, type FontId } from './fonts.ts';

export type Raw = Readonly<Record<string, unknown>>;
export type Spot = readonly [x: number, y: number];
export type Kind = 'box' | 'ellipse' | 'diamond' | 'line' | 'arrow' | 'pen' | 'text' | 'image' | 'frame' | 'web';

const KINDS: Readonly<Record<string, Kind>> = {
  rectangle: 'box', stickynote: 'box', ellipse: 'ellipse', diamond: 'diamond', line: 'line', draw: 'line', arrow: 'arrow', freedraw: 'pen', text: 'text', image: 'image', frame: 'frame', magicframe: 'frame', embeddable: 'web', iframe: 'web',
};
export const kindOf = (type: unknown): Kind | undefined => (typeof type === 'string' ? entryOf(KINDS, type) : undefined);

export interface Element {
  readonly raw: Raw;
  readonly kind: Kind;
  readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly angle: number;
  readonly stroke: string; readonly background: string;
  readonly fill: string; readonly strokeWidth: number; readonly dash: string; readonly roughness: number; readonly opacity: number; readonly seed: number;
  readonly roundness: { readonly type: number; readonly value?: number } | undefined;
  readonly link: string; readonly locked: boolean;
  readonly points: readonly Spot[];        // of lines, beginning anywhere
}

export const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
export const idIn = (raw: Raw): string | undefined => (typeof raw['id'] === 'string' && raw['id'] !== '' ? raw['id'] : undefined);

const FAR = 1e7;                           // units: whatever stands farther away is a mistake, and nobody could go there
const numberIn = (raw: Raw, key: string, usual: number): number => { const value = entryOf(raw, key); return typeof value === 'number' && Number.isFinite(value) ? value : usual; };
const wordIn = (raw: Raw, key: string, usual: string): string => { const value = entryOf(raw, key); return typeof value === 'string' && value !== '' ? value : usual; };
const between = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));

const MOST_POINTS = 5000;                  // of one line: of one that has more it shows some, evenly. That is a minute of scribbling
const thinned = <T>(all: readonly T[]): readonly T[] => (all.length > MOST_POINTS ? Array.from({ length: MOST_POINTS }, (_, i) => all[Math.round((i * (all.length - 1)) / (MOST_POINTS - 1))]!) : all);
const spotsIn = (value: unknown): Spot[] => (Array.isArray(value) ? value.flatMap((one: unknown): Spot[] => (Array.isArray(one) && typeof one[0] === 'number' && typeof one[1] === 'number' && Math.abs(one[0]) <= FAR && Math.abs(one[1]) <= FAR ? [[one[0], one[1]]] : [])) : []);

export const PROPORTIONAL = 2, ADAPTIVE = 3;

// Undefined where it is none that could be shown.
export function elementOf(raw: unknown): Element | undefined {
  if (!isRecord(raw)) return undefined;
  const kind = kindOf(raw['type']), x = numberIn(raw, 'x', 0), y = numberIn(raw, 'y', 0), wide = numberIn(raw, 'width', 0), high = numberIn(raw, 'height', 0);
  if (!kind || [x, y, wide, high].some((value) => Math.abs(value) > FAR)) return undefined;
  const hasPoints = kind === 'line' || kind === 'arrow' || kind === 'pen', spots = hasPoints && Array.isArray(raw['points']) ? spotsIn(thinned(raw['points'])) : [], points: readonly Spot[] = !hasPoints || spots.length > 1 ? spots : [spots[0] ?? [0, 0], kind === 'pen' ? spots[0] ?? [0, 0] : [wide, high]];
  const round = raw['roundness'], isOldRound = raw['strokeSharpness'] === 'round' && round === undefined;
  return {
    raw, kind, x: wide < 0 && !hasPoints ? x + wide : x, y: high < 0 && !hasPoints ? y + high : y, width: Math.abs(wide), height: Math.abs(high), angle: numberIn(raw, 'angle', 0) % (2 * Math.PI),
    stroke: wordIn(raw, 'strokeColor', '#1e1e1e'), background: wordIn(raw, 'backgroundColor', 'transparent'), fill: wordIn(raw, 'fillStyle', 'solid'), strokeWidth: between(numberIn(raw, 'strokeWidth', 2), 0, 1000), dash: wordIn(raw, 'strokeStyle', 'solid'),
    roughness: between(numberIn(raw, 'roughness', 1), 0, 100), opacity: between(numberIn(raw, 'opacity', 100), 0, 100), seed: Math.trunc(between(numberIn(raw, 'seed', 1), -2147483648, 2147483647)),
    roundness: isRecord(round) ? { type: numberIn(round, 'type', ADAPTIVE), ...(typeof round['value'] === 'number' && Number.isFinite(round['value']) && { value: Math.max(0, round['value']) }) } : isOldRound ? { type: PROPORTIONAL } : undefined,
    link: wordIn(raw, 'link', ''), locked: raw['locked'] === true, points,
  };
}

// ---- texts ----

export interface Letters {
  readonly text: string;                   // as it was written, not as it is broken into lines
  readonly size: number; readonly font: FontId; readonly line: number; // the height of a line by the size
  readonly align: 'left' | 'center' | 'right'; readonly anchor: 'top' | 'middle' | 'bottom';
  readonly grows: boolean;                 // it is as wide as its text
  readonly isBroken: boolean;              // it has been broken into lines where nobody has asked for it
}

export function lettersOf({ raw }: Element): Letters {
  const [, size, name] = /^([\d.]{1,9})px (.{1,200})$/.exec(wordIn(raw, 'font', '')) ?? [], shown = typeof raw['text'] === 'string' ? raw['text'] : '', text = wordIn(raw, 'originalText', shown).replace(/\r\n?/g, '\n');
  const family = raw['fontFamily'], font: FontId = name !== undefined ? fontId(name) : typeof family === 'number' || (typeof family === 'string' && family !== '') ? family : USUAL_FONT, own = numberIn(raw, 'fontSize', Number(size) || 20), align = raw['textAlign'], anchor = raw['verticalAlign'];
  return {
    text, size: between(own, 0.1, 10_000), font, line: between(numberIn(raw, 'lineHeight', 0) || lineOf(font), 0.1, 20), align: align === 'center' || align === 'right' ? align : 'left', anchor: anchor === 'middle' || anchor === 'bottom' ? anchor : 'top',
    grows: raw['autoResize'] !== false, isBroken: shown.replace(/\r\n?/g, '\n') !== text,
  };
}

// ---- what belongs together ----

export const groupsOf = ({ raw }: Element): readonly string[] => { const ids = raw['groupIds']; return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && id !== '') : []; };

export interface Binding { readonly to: string; readonly at?: Spot; readonly isInside: boolean } // `at`: by parts of its size from the top left

export function bindingOf({ raw }: Element, end: 'start' | 'end'): Binding | undefined {
  const binding = raw[`${end}Binding`], to = isRecord(binding) ? binding['elementId'] : undefined;
  if (!isRecord(binding) || typeof to !== 'string') return undefined;
  const [at] = spotsIn([binding['fixedPoint']]);
  return { to, ...(at && { at }), isInside: binding['mode'] === 'inside' };
}

export function headIn({ raw }: Element, end: 'start' | 'end'): string | undefined {
  const head = raw[`${end}Arrowhead`];
  return head === undefined && end === 'end' && raw['type'] === 'arrow' ? 'arrow' : typeof head === 'string' ? head : undefined;
}

export interface Crop { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly naturalWidth: number; readonly naturalHeight: number }
export function cropOf({ raw }: Element): Crop | undefined {
  const crop = raw['crop'];
  if (!isRecord(crop)) return undefined;
  const of = (key: string): number => between(numberIn(crop, key, 0), -FAR, FAR), all = { x: of('x'), y: of('y'), width: of('width'), height: of('height'), naturalWidth: of('naturalWidth'), naturalHeight: of('naturalHeight') };
  return all.width > 0 && all.height > 0 && all.naturalWidth > 0 && all.naturalHeight > 0 ? all : undefined;
}
export const flipsOf = ({ raw }: Element): readonly [across: boolean, down: boolean] => { const [spot] = spotsIn([raw['scale']]); return [(spot?.[0] ?? 1) < 0, (spot?.[1] ?? 1) < 0]; };

// How hard the pen was pressed. Undefined where nobody knows, 'even' where it does not count.
export function pressuresOf({ raw, points }: Element): readonly number[] | 'even' | undefined {
  const options = raw['strokeOptions'], pressures = raw['pressures'];
  if (isRecord(options) && options['variability'] === 'constant') return 'even';
  return raw['simulatePressure'] !== true && Array.isArray(pressures) && Array.isArray(raw['points']) && pressures.length >= raw['points'].length && points.length > 0 ? thinned(pressures.slice(0, Math.max(raw['points'].length, points.length))).map((one: unknown) => { return typeof one === 'number' && one >= 0 && one <= 1 ? one : 0.5; }) : undefined;
}
