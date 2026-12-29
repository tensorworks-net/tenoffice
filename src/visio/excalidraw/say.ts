// Elements to write: new ones for shapes that never were any, and those that were read with what has changed in them since.
import { entryOf, setEntry } from '../../core/entries.ts';
import { seedOf } from '../layout/sketch.ts';
import { brokenAt, aboutWide, lineOf, type FontId } from './fonts.ts';
import type { Kind, Raw, Spot } from './elements.ts';
import type { Place, Props, Said, SaidText } from './said.ts';

export type Written = Record<string, unknown>;

export const near = (value: number): number => Math.round(value * 1e4) / 1e4 || 0;
const CLOSE = 1e-3;                        // of a unit: what is lost in going through inches and back

export function isSame(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= CLOSE;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((one, i) => isSame(one, b[i]));
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) return JSON.stringify(a) === JSON.stringify(b);
  return a === b;
}

// ---- texts ----

const ROOM = 5, NARROWEST = 11, WIDEST = 0.7; // units between a text and the edge; the least room on an arrow, by the size of letters, and the most, by its width

const fontOf = ({ props }: SaidText, raw?: Raw): FontId => { const own = raw?.['fontFamily']; return typeof own === 'number' || typeof own === 'string' ? own : Number(props['fontFamily']); };
const sizeIn = ({ props }: SaidText): number => Number(props['fontSize']);

function measured(text: string, label: SaidText, font: FontId): { readonly width: number; readonly height: number } {
  const lines = text.split('\n'), size = sizeIn(label);
  return { width: near(lines.reduce((most, line) => Math.max(most, aboutWide(line, size, font)), 0)), height: near(lines.length * size * (Number(label.props['lineHeight']) || lineOf(font))) };
}

export interface Laid { readonly text: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly angle: number }

// Where a text stands in a shape, or on an arrow, and how it is broken there.
export function laidIn({ kind, place, spots = [] }: Said, label: SaidText, raw?: Raw): Laid {
  const font = fontOf(label, raw), size = sizeIn(label), { x, y, width, height, angle } = place;
  if (kind === 'arrow' || kind === 'line') {
    const across = spots.map(([one]) => one), wide = across.reduce((most, one) => Math.max(most, one), -Infinity) - across.reduce((least, one) => Math.min(least, one), Infinity), text = brokenAt(label.text, Math.max(WIDEST * wide, NARROWEST * size), size, font), own = measured(text, label, font);
    return { text, ...own, x: near(label.middle[0] - own.width / 2), y: near(label.middle[1] - own.height / 2), angle: 0 };
  }
  const share = kind === 'ellipse' ? Math.SQRT1_2 : kind === 'diamond' ? 0.5 : 1, wide = width * share - 2 * ROOM, high = height * share - 2 * ROOM, text = brokenAt(label.text, Math.max(wide, size), size, font), own = measured(text, label, font), { textAlign, verticalAlign } = label.props;
  const left = (width - wide) / 2, top = (height - high) / 2, right = (textAlign === 'left' ? left : textAlign === 'right' ? left + wide - own.width : (width - own.width) / 2) + own.width / 2 - width / 2, down = (verticalAlign === 'top' ? top : verticalAlign === 'bottom' ? top + high - own.height : (height - own.height) / 2) + own.height / 2 - height / 2;
  const cos = Math.cos(angle), sin = Math.sin(angle), middle: Spot = [x + width / 2 + right * cos - down * sin, y + height / 2 + right * sin + down * cos];
  return { text, ...own, x: near(middle[0] - own.width / 2), y: near(middle[1] - own.height / 2), angle: near(angle) };
}

// A text by itself begins at its top: where it stands lower in its block, its block begins there.
export function looseText(label: SaidText, angle: number): Laid {
  const { middle: [x, y], width, props: { verticalAlign } } = label, font = fontOf(label), text = brokenAt(label.text, Math.max(width, sizeIn(label)), sizeIn(label), font), { height } = measured(text, label, font);
  const down = verticalAlign === 'top' ? (height - label.height) / 2 : verticalAlign === 'bottom' ? (label.height - height) / 2 : 0;
  return { text, width: near(width), height, x: near(x - down * Math.sin(angle) - width / 2), y: near(y + down * Math.cos(angle) - height / 2), angle };
}

// ---- new elements ----

const TYPES: Readonly<Record<Kind, string>> = { box: 'rectangle', ellipse: 'ellipse', diamond: 'diamond', line: 'line', arrow: 'arrow', pen: 'freedraw', text: 'text', image: 'image', frame: 'frame', web: 'embeddable' };
const USUAL: Props = { strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100 }, FRAME: Props = { ...USUAL, strokeColor: '#bbb', roughness: 0 };
const NEVER_SAID = new Set(['shown', 'seed', 'roundness', 'link', 'locked']);

function begun(type: string, id: string, { x, y, width, height, angle }: Place, usual: Props, { seed, roundness = null, link = null, locked = false }: Props): Written {
  return {
    id, type, x: near(x), y: near(y), width: near(width), height: near(height), angle: Math.round(angle * 1e8) / 1e8, ...Object.fromEntries(Object.entries(USUAL).map(([key, one]) => [key, entryOf(usual, key) ?? one])), groupIds: [], frameId: null, index: null, roundness,
    seed: typeof seed === 'number' ? seed : seedOf(id), version: 1, versionNonce: 0, isDeleted: false, boundElements: null, updated: 1, link, locked,
  };
}

export function newText(id: string, label: SaidText, laid: Laid, container: string | null, more: Props = {}): Written {
  return { ...begun('text', id, laid, { ...USUAL, strokeColor: label.props['strokeColor']!, opacity: label.props['opacity']! }, more), ...textProps(label), ...(container === null && { verticalAlign: 'top' }), text: laid.text, containerId: container, originalText: label.text, autoResize: container !== null || label.grows };
}
const textProps = ({ props: { strokeColor: _, opacity: __, ...own } }: SaidText): Props => own; // these are above them

const isLineKind = (kind: Kind): boolean => kind === 'line' || kind === 'arrow' || kind === 'pen';

export function newElement(id: string, said: Said): Written {
  const { kind, place, props, label } = said;
  if (kind === 'text') {
    if (label && !label.grows) return newText(id, label, looseText(label, place.angle), null, props);
    const text: SaidText = label ?? { text: '', props: { fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top', lineHeight: 1.25, strokeColor: '#1e1e1e', opacity: 100 }, middle: [0, 0], width: 0, height: 0, grows: true };
    return newText(id, text, { ...place, text: text.text }, null, props);
  }
  const element = begun(TYPES[kind], id, place, kind === 'frame' ? FRAME : { ...USUAL, ...props }, props), own = Object.fromEntries(Object.entries(props).filter(([key]) => !Object.hasOwn(USUAL, key) && !NEVER_SAID.has(key)));
  if (!isLineKind(kind)) return { ...element, ...own };
  const spots = said.spots ?? [], first = spots[0] ?? [0, 0], last = spots.at(-1) ?? first, isClosed = spots.length > 3 && isSame(first, last);
  return {
    ...element, ...wayOf(said), ...(kind === 'pen' ? {} : { startBinding: null, endBinding: null }), ...own, ...(kind === 'line' && { polygon: isClosed }), ...(props['elbowed'] === true && { fixedSegments: null, startIsSpecial: null, endIsSpecial: null }),
  };
}

// ---- lines ----

const turned = ([x, y]: Spot, cos: number, sin: number): Spot => [x * cos - y * sin, x * sin + y * cos];

// The points of a line and where it begins. It is turned about the middle of what is seen of it, which here is the middle of its points.
function wayOf({ spots = [], place: { angle, x, y, width, height }, curved }: Said): Written {
  const [first = [0, 0]] = spots, across = spots.map(([one]) => one), down = spots.map(([, one]) => one), least = (all: readonly number[]): number => all.reduce((a, b) => Math.min(a, b), Infinity), most = (all: readonly number[]): number => all.reduce((a, b) => Math.max(a, b), -Infinity);
  let [startX, startY] = first;
  if (angle && curved && spots.length > 2) { // the middle of the curve is another one
    const { left, top, right, bottom } = curveBox(spots), off: Spot = [(left + right) / 2 - x - width / 2, (top + bottom) / 2 - y - height / 2], back = turned(off, Math.cos(angle), Math.sin(angle));
    startX += back[0] - off[0];
    startY += back[1] - off[1];
  }
  return { x: near(startX), y: near(startY), width: near(most(across) - least(across)), height: near(most(down) - least(down)), angle: Math.round(angle * 1e8) / 1e8, points: spots.map(([px, py]) => [near(px - first[0]), near(py - first[1])]) };
}

function curveBox(spots: readonly Spot[]): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let i = 1; i < spots.length; i++) {
    const from = spots[i - 1]!, to = spots[i]!, before = spots[i - 2] ?? from, after = spots[i + 1] ?? to;
    for (let k = 0; k <= 16; k++) {
      const t = k / 16, s = 1 - t, at = (axis: 0 | 1): number => s * s * s * from[axis] + 3 * s * s * t * (from[axis] + (to[axis] - before[axis]) / 6) + 3 * s * t * t * (to[axis] - (after[axis] - from[axis]) / 6) + t * t * t * to[axis], x = at(0), y = at(1);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  return { left, top, right, bottom };
}

// ---- what has changed ----

// How far something was moved, if that is all that has happened to where it is.
export function shiftOf(then: Said, now: Said): Spot | undefined {
  const dx = now.place.x - then.place.x, dy = now.place.y - then.place.y;
  if (!isSame([then.place.width, then.place.height], [now.place.width, now.place.height]) || !isAngle(then.place.angle, now.place.angle) || then.curved !== now.curved) return undefined;
  const a = then.spots ?? [], b = now.spots ?? [];
  return a.length === b.length && a.every(([x, y], i) => Math.abs(b[i]![0] - x - dx) <= CLOSE && Math.abs(b[i]![1] - y - dy) <= CLOSE) ? [isSame(dx, 0) ? 0 : dx, isSame(dy, 0) ? 0 : dy] : undefined;
}
const isAngle = (a: number, b: number): boolean => { const by = Math.abs(a - b) % (2 * Math.PI); return Math.min(by, 2 * Math.PI - by) < 1e-6; };

const plus = (value: unknown, by: number): number => near((typeof value === 'number' ? value : 0) + by);

// Puts into the element what the shape says differently than it did. Whether that was anything.
export function change(element: Written, then: Said, now: Said): boolean {
  let any = false;
  const set = (key: string, value: unknown): void => { setEntry(element, key, value); any = true; };
  for (const [key, value] of Object.entries(now.props)) if (key !== 'shown' && !isSame(entryOf(then.props, key), value)) set(key, value);
  const shift = shiftOf(then, now), before = then.place, { place } = now;
  if (shift) {
    if (shift[0]) set('x', plus(element['x'], shift[0]));
    if (shift[1]) set('y', plus(element['y'], shift[1]));
  } else if (isLineKind(now.kind)) {
    for (const [key, value] of Object.entries(wayOf(now))) set(key, value);
    if ('fixedSegments' in element) for (const key of ['fixedSegments', 'startIsSpecial', 'endIsSpecial']) set(key, null);
  } else for (const key of ['x', 'y', 'width', 'height', 'angle'] as const) if (key === 'angle' ? !isAngle(before.angle, place.angle) : !isSame(before[key], place[key])) set(key, key === 'angle' ? Math.round(place.angle * 1e8) / 1e8 : near(place[key]));
  if (now.kind === 'text' && now.label) any = changeText(element, then, now) || any;
  return any;
}

// A text by itself.
function changeText(element: Written, then: Said, now: Said): boolean {
  const label = now.label!, before = then.label, font = fontOf(label, before && isSame(before.props['fontFamily'], label.props['fontFamily']) ? element : undefined), isAnew = changesLines(before, label), any = changeLetters(element, before, label), isResized = !isSame([then.place.width, then.place.height], [now.place.width, now.place.height]);
  if (before?.grows !== label.grows) element['autoResize'] = label.grows;
  else if (!any && !isResized) return false;
  if (label.grows && isAnew && !isResized) { // nobody has measured it since
    const { width, height } = measured(label.text, label, font), align = label.props['textAlign'], wider = width - (typeof element['width'] === 'number' ? element['width'] : 0);
    if (align !== 'left') element['x'] = plus(element['x'], align === 'right' ? -wider : -wider / 2);
    Object.assign(element, { width, height });
  }
  if (!isAnew && !isResized) return true;
  element['originalText'] = label.text;
  element['text'] = label.grows ? label.text : brokenAt(label.text, now.place.width, sizeIn(label), font);
  return true;
}

function changeLetters(element: Written, before: SaidText | undefined, now: SaidText): boolean {
  let any = before?.text !== now.text;
  for (const [key, value] of Object.entries(now.props)) if (!isSame(before && entryOf(before.props, key), value)) { setEntry(element, key, value); any = true; }
  return any;
}

const LAYS = ['fontSize', 'fontFamily', 'lineHeight', 'textAlign', 'verticalAlign'];
const changesLines = (before: SaidText | undefined, now: SaidText): boolean => before?.text !== now.text || LAYS.some((key) => !isSame(entryOf(before.props, key), entryOf(now.props, key)));

// The text of a shape, which moves along with it.
export function changeLabel(element: Written, then: Said, now: Said): boolean {
  const before = then.label, label = now.label!, shift: Spot | undefined = now.kind === 'arrow' && before ? [label.middle[0] - before.middle[0], label.middle[1] - before.middle[1]] : shiftOf(then, now), isAnew = !shift || changesLines(before, label);
  const isOther = before !== undefined && !isSame(before.props['fontFamily'], label.props['fontFamily']);
  let any = changeLetters(element, before, label);
  if (isAnew) {
    const { text, ...place } = laidIn(now, label, isOther ? undefined : element);
    Object.assign(element, place, { text, originalText: label.text });
    return true;
  }
  if (!isSame(shift[0], 0)) { element['x'] = plus(element['x'], shift[0]); any = true; }
  if (!isSame(shift[1], 0)) { element['y'] = plus(element['y'], shift[1]); any = true; }
  return any;
}

