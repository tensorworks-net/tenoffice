// How things look in Pages, Numbers and Keynote: styles that are based on others, and the colors, fills, lines, shadows and fonts that
// they are made of. docs/checklist/iwork.md says which field is what.
import { toHex, type Color } from '../color.ts';
import type { Effects, Fill, Line, LineEnd } from '../drawing/model.ts';
import type { CharacterProps, ParagraphProps, TabStop } from '../text/properties.ts';
import type { IwaPackage } from './archive.ts';
import type { Message } from './message.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export const STYLE = { character: 2021, paragraph: 2022, list: 2023, columns: 2024, shape: 2025, media: 3016, table: 6003, cell: 6004 } as const;
const LONGEST_CHAIN = 50;

// Properties, of which those that say something come before what they are based on.
export class Look {
  readonly #parts: readonly Message[];
  constructor(parts: readonly Message[]) { this.#parts = parts; }

  // The first of the messages that has the field.
  with(field: number): Message | undefined { return this.#parts.find((part) => part.has(field)); }
  number(field: number): number | undefined { return this.with(field)?.number(field); }
  flag(field: number): boolean | undefined { return this.with(field)?.flag(field); }
  float(field: number): number | undefined { return this.with(field)?.float(field); }
  text(field: number): string | undefined { return this.with(field)?.text(field); }
  message(field: number): Message | undefined { return this.with(field)?.message(field); }
  get isEmpty(): boolean { return this.#parts.every((part) => [...part.fields].length === 0); }
}
export const NO_LOOK = new Look([]);

export class Styles {
  readonly #file: IwaPackage;
  readonly #looks = new Map<string, Look>();

  constructor(file: IwaPackage) { this.#file = file; }

  // Shapes have what they share with everything that is drawn one level further in.
  #base(id: number | undefined): Message | undefined {
    const object = id === undefined ? undefined : this.#file.objects.get(id), base = object?.message.message(1);
    return object?.type === STYLE.shape ? base?.message(1) : base;
  }
  name(id: number | undefined): string | undefined { return this.#base(id)?.text(1) || undefined; }
  identifier(id: number | undefined): string | undefined { return this.#base(id)?.text(2) || undefined; } // 'text-0-paragraphstyle-Title'
  parent(id: number | undefined): number | undefined { return this.#base(id)?.reference(3); }
  // What somebody has changed in a style without giving it a name.
  isVariation(id: number | undefined): boolean { return this.#base(id)?.flag(4) ?? false; }

  // All that a style says, by the way to its properties: 11 for characters, 12 for paragraphs, 1 and 11 for shapes.
  look(id: number | undefined, ...path: readonly number[]): Look {
    if (id === undefined) return NO_LOOK;
    const key = `${id} ${path.join('.')}`, known = this.#looks.get(key);
    if (known) return known;
    const parts: Message[] = [], seen = new Set<number>();
    for (let at: number | undefined = id; at !== undefined && !seen.has(at) && seen.size < LONGEST_CHAIN; at = this.parent(at)) {
      seen.add(at);
      const part = this.#part(at, path);
      if (part) parts.push(part);
    }
    const look = new Look(parts);
    this.#looks.set(key, look);
    return look;
  }
  // What it says itself.
  own(id: number | undefined, ...path: readonly number[]): Look { const part = this.#part(id, path); return part ? new Look([part]) : NO_LOOK; }
  #part(id: number | undefined, path: readonly number[]): Message | undefined { return path.reduce((message, field) => message?.message(field), this.#file.get(id)); }
}

// ---- colors ----

const RGB = 1, CMYK = 2, WHITE = 3, WIDE = 2;

export function colorOf(message: Message | undefined): Color | undefined {
  if (!message) return undefined;
  const at = (field: number): number => Math.min(1, Math.max(0, message.float(field) ?? 0)), model = message.number(1) ?? RGB, opacity = message.float(6) ?? 1;
  let parts: readonly [number, number, number];
  if (model === CMYK) { const key = 1 - at(10); parts = [(1 - at(7)) * key, (1 - at(8)) * key, (1 - at(9)) * key]; }
  else if (model === WHITE) parts = [at(11), at(11), at(11)];
  else parts = message.number(12) === WIDE ? fromWide([at(3), at(4), at(5)]) : [at(3), at(4), at(5)];
  const rgb = toHex([parts[0] * 255, parts[1] * 255, parts[2] * 255, 1]);
  return opacity < 1 ? { rgb, changes: [['alpha', Math.max(0, opacity)]] } : { rgb };
}

// Display P3, whose colors reach beyond those of sRGB: these become the strongest that there are.
const linear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const curved = (value: number): number => { const part = Math.min(1, Math.max(0, value)); return part <= 0.0031308 ? part * 12.92 : 1.055 * part ** (1 / 2.4) - 0.055; };
function fromWide(wide: readonly [number, number, number]): readonly [number, number, number] {
  const [r, g, b] = wide.map(linear) as [number, number, number];
  return [curved(1.2249 * r - 0.2247 * g), curved(-0.042 * r + 1.0419 * g), curved(-0.0197 * r - 0.0786 * g + 1.0979 * b)];
}

// ---- fills, lines, shadows ----

export type MediaOf = (data: number | undefined) => string | undefined; // the id in the document's media, of a number that the file has for it
const TECHNIQUES = { natural: 0, stretch: 1, tile: 2, cover: 3, fit: 4 } as const;

// Undefined if nothing is said of it, and none if there is to be nothing.
export function fillOf(message: Message | undefined, mediaOf?: MediaOf): Fill | undefined {
  if (!message) return undefined;
  const color = colorOf(message.message(1)), gradient = message.message(2), image = message.message(3);
  if (color) return { type: 'solid', color };
  if (gradient) {
    const stops = gradient.messages(2).flatMap((stop) => { const color = colorOf(stop.message(1)); return color ? [{ at: Math.min(1, Math.max(0, stop.float(2) ?? 0)), color }] : []; }).sort((a, b) => a.at - b.at);
    if (stops.length < 2) return stops[0] ? { type: 'solid', color: stops[0].color } : { type: 'none' };
    return gradient.number(1) ? { type: 'gradient', stops, path: 'circle', focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 } } : { type: 'gradient', stops, angle: degrees(gradient.message(5)?.float(2) ?? 0) };
  }
  if (image) {
    const media = mediaOf?.(image.reference(6)), tint = colorOf(image.message(9) ?? image.message(3));
    if (media === undefined) return tint ? { type: 'solid', color: tint } : { type: 'none' };
    return { type: 'image', media, ...(image.number(2) === TECHNIQUES.tile || image.number(2) === TECHNIQUES.natural ? { tile: {} } : {}) };
  }
  return { type: 'none' };
}
// From the right counterclockwise in these files, and clockwise in ours.
const degrees = (radians: number): number => Math.round((((-radians * 180) / Math.PI) % 360 + 360) % 360 * 100) / 100;

const CAPS = ['flat', 'round', 'square'] as const, JOINS = ['miter', 'round', 'bevel'] as const;
const DASHED = 0, NO_PATTERN = 2;

export function lineOf(stroke: Message | undefined): Line | undefined {
  if (!stroke) return undefined;
  const pattern = stroke.message(6), kind = pattern?.number(1), width = stroke.float(2) ?? 1, color = colorOf(stroke.message(1));
  if (kind === NO_PATTERN || !(width > 0) || !color) return { fill: { type: 'none' } };
  const [cap, join] = [CAPS[stroke.number(3) ?? 0], JOINS[stroke.number(4) ?? 0]], dash = kind === DASHED ? floats(pattern, 4).slice(0, pattern?.number(3) ?? 0) : [];
  return {
    fill: { type: 'solid', color }, width, ...(cap && cap !== 'flat' && { cap }), ...(join && join !== 'miter' && { join }),
    ...(dash.length > 1 && dash.some((part) => part > 0) && { dash: dash.map((part) => Math.max(part, 0.01)) }),
  };
}
// Several fractions, in fields of their own.
function floats(message: Message | undefined, field: number): number[] {
  const result: number[] = [];
  for (const { field: number, kind, data } of message?.raw() ?? []) if (number === field && kind === 5) result.push(new DataView(data.buffer, data.byteOffset, 4).getFloat32(0, true));
  return result;
}

const ENDS: ReadonlyMap<string, LineEnd['type']> = new Map([
  ['none', 'none'], ['simple arrow', 'arrow'], ['open arrow', 'arrow'], ['filled arrow', 'triangle'], ['line arrow', 'arrow'], ['filled circle', 'oval'], ['open circle', 'oval'],
  ['filled diamond', 'diamond'], ['open diamond', 'diamond'], ['filled square', 'diamond'], ['open square', 'diamond'], ['inverted arrow', 'stealth'], ['line', 'none'],
]);
export function endOf(message: Message | undefined): LineEnd | undefined {
  const type = message && ENDS.get((message.text(5) ?? 'none').toLowerCase());
  return type && type !== 'none' ? { type } : undefined;
}

export function effectsOf(shadow: Message | undefined, reflection?: Message): Effects | undefined {
  const color = shadow?.flag(6) === false ? undefined : colorOf(shadow?.message(1)), opacity = shadow?.float(5) ?? 1, reflected = reflection?.float(1);
  const seen = color && { ...color, changes: [...(color.changes ?? []), ...(opacity < 1 ? [['alphaMod', opacity] as const] : [])] };
  const effects: Effects = {
    ...(seen && opacity > 0 && { outerShadow: { color: seen, blur: shadow?.float(4) ?? 0, distance: shadow?.float(3) ?? 0, direction: ((-(shadow?.float(2) ?? 0) % 360) + 360) % 360 } }),
    ...(reflected && { reflection: { startOpacity: reflected, endOpacity: 0, startAt: 0, endAt: 0.5, fadeDirection: 90, blur: 0, distance: 0, direction: 90, scaleY: -1, align: 'bl' } }),
  };
  return effects.outerShadow || effects.reflection ? effects : undefined;
}

// ---- how text stands in a shape or a cell ----

export const ANCHORS = ['top', 'center', 'bottom', 'justify'] as const;
export interface Padding { readonly insetLeft: number; readonly insetTop: number; readonly insetRight: number; readonly insetBottom: number }
// In something that is not high there is never more room above and below than there is height.
export function paddingOf(message: Message | undefined, height = Infinity): Padding {
  const [left, top, right, bottom] = [1, 2, 3, 4].map((field) => Math.max(0, message?.float(field) ?? 0)) as [number, number, number, number];
  return { insetLeft: left, insetTop: Math.min(top, height / 2), insetRight: right, insetBottom: Math.min(bottom, height / 2) };
}

// ---- text ----

const BOLD = /(?:^|[^a-z])(?:Semi|Demi|Extra|Ultra)?(?:Bold|Heavy|Black)|(?:Semi|Demi)bold/i, SLANTED = /(?:Italic|Oblique|It$|Obl$)/;
const PLAIN = /(?:PSMT|PS|MT|Std|Pro)$/, WORDS = /(?<=[a-z])(?=[A-Z])/;
const FAMILIES: ReadonlyMap<string, string> = new Map([
  ['PingFangSC', 'PingFang SC'], ['PingFangTC', 'PingFang TC'], ['HiraMinProN', 'Hiragino Mincho ProN'], ['HiraginoSans', 'Hiragino Sans'], ['STHeitiSC', 'Heiti SC'], ['STHeitiTC', 'Heiti TC'],
  ['SFProText', 'SF Pro Text'], ['SFProDisplay', 'SF Pro Display'], ['PTSans', 'PT Sans'], ['PTSerif', 'PT Serif'], ['DINAlternate', 'DIN Alternate'], ['DINCondensed', 'DIN Condensed'], ['LucidaGrande', 'Lucida Grande'],
]);

// Fonts have the names by which PostScript knows them: 'HelveticaNeue-Medium', 'TimesNewRomanPS-BoldItalicMT', 'ArialMT'.
export function fontOf(name: string): Pick<CharacterProps, 'font' | 'bold' | 'italic'> {
  const [, first = name, cut = ''] = /^([^-]*)(?:-(.*))?$/.exec(name) ?? [], bold = BOLD.test(cut), italic = SLANTED.test(cut);
  const family = FAMILIES.get(first) ?? (first.includes(' ') ? first : first.replace(PLAIN, '').split(WORDS).join(' ')), light = /(?:Ultra|Extra)?(?:Light|Thin)|Medium|Condensed/.exec(cut)?.[0];
  return { font: { latin: `${family}${light && !bold ? ` ${light.split(WORDS).join(' ')}` : ''}` }, ...(bold && { bold }), ...(italic && { italic }) };
}

const SCRIPTS = ['normal', 'super', 'sub'] as const, CASES = ['none', 'all', 'small'] as const;

// `size` is that of the text around it, for what is said as a part of it.
export function characterOf(look: Look, size = look.float(3) ?? 11): CharacterProps {
  const props: Mutable<CharacterProps> = {}, name = look.text(5), own = look.float(3);
  if (name) Object.assign(props, fontOf(name));
  if (own !== undefined && own > 0) props.size = own;
  // A font that is bold already is not made bolder, but one that somebody has made light again is.
  const [bold, italic, underline, strike] = [look.flag(1), look.flag(2), look.number(11), look.number(12)];
  if (bold !== undefined && !props.bold) props.bold = bold;
  if (italic !== undefined && !props.italic) props.italic = italic;
  if (underline !== undefined) props.underline = underline ? (underline === 2 ? 'double' : 'single') : 'none';
  if (strike !== undefined) props.strike = strike ? (strike === 2 ? 'double' : 'single') : 'none';
  const color = fillColor(look.message(46)) ?? colorOf(look.message(7)), behind = colorOf(look.message(26)), script = SCRIPTS[look.number(10) ?? -1], caps = CASES[look.number(13) ?? -1];
  if (color) props.color = color;
  if (behind) props.shading = { fill: behind };
  if (script) props.script = script;
  if (caps) props.caps = caps;
  const [raise, tracking, language] = [look.float(14), look.float(27), look.text(9)];
  if (raise) props.raise = raise;
  if (tracking) props.spacing = Math.round(tracking * size * 100) / 100;
  if (language && /^[a-z]{2,3}(?:[-_][a-z\d]+)*$/i.test(language)) props.language = language.replaceAll('_', '-');
  return props;
}
const fillColor = (message: Message | undefined): Color | undefined => { const fill = fillOf(message); return fill?.type === 'solid' ? fill.color : fill?.type === 'gradient' ? fill.stops[0]?.color : undefined; };

export const ALIGNMENTS = ['left', 'right', 'center', 'justify', 'start'] as const;
const TAB_ALIGNMENTS = ['start', 'center', 'end', 'decimal'] as const, LEADERS: ReadonlyMap<string, TabStop['leader']> = new Map([['.', 'dot'], ['-', 'hyphen'], ['_', 'underscore'], ['\xb7', 'middleDot']]);
const SPACING = { multiple: 0, atLeast: 1, exactly: 2, most: 3, between: 4 } as const;

export function paragraphOf(look: Look): ParagraphProps {
  const props: Mutable<ParagraphProps> = {}, align = ALIGNMENTS[look.number(1) ?? -1], first = look.float(7), left = look.float(11), right = look.float(19), after = look.float(20), before = look.float(21), spacing = look.message(13);
  if (align) props.align = align;
  if (left !== undefined || first !== undefined) { props.indentStart = left ?? 0; props.indentFirst = (first ?? left ?? 0) - (left ?? 0); }
  if (right !== undefined) props.indentEnd = Math.max(0, right);
  if (before !== undefined) props.spaceBefore = before;
  if (after !== undefined) props.spaceAfter = after;
  if (spacing) {
    const mode = spacing.number(1) ?? SPACING.multiple, amount = spacing.float(2) ?? 1;
    props.lineSpacing = amount <= 0 || mode === SPACING.between ? { multiple: 1 } : mode === SPACING.multiple ? { multiple: amount } : mode === SPACING.atLeast ? { atLeast: amount } : { exactly: amount };
  }
  const [lines, next, newPage, widows] = [look.flag(9), look.flag(10), look.flag(14), look.flag(26)], tabs = look.message(25)?.messages(1), size = look.float(4);
  if (lines !== undefined) props.keepLines = lines;
  if (next !== undefined) props.keepWithNext = next;
  if (newPage !== undefined) props.pageBreakBefore = newPage;
  if (widows !== undefined) props.widowControl = widows;
  if (size) props.defaultTabSize = size;
  if (tabs?.length) props.tabs = tabs.map((tab): TabStop => {
    const align = TAB_ALIGNMENTS[tab.number(2) ?? 0], leader = LEADERS.get(tab.text(3)?.trim() ?? '');
    return { at: tab.float(1) ?? 0, ...(align && align !== 'start' && { align }), ...(leader && { leader }) };
  });
  return props;
}
