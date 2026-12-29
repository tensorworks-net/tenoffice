// The text of a cell in one line, which is what nearly every cell shows: the value in its number format, with room as wide
// as some other character ('_)'), and a character repeated up to the cell's width ('*-').
import { repetitions, type Fonts } from '../../core/fonts/fonts.ts';
import { symbolText } from '../../core/fonts/symbols.ts';
import type { Item, Paint, PathCommand, Scene, Stroke } from '../../core/paint/scene.ts';
import { layoutParagraph, paintLines, type LayoutParagraph, type ParagraphLayout } from '../../core/text/layout.ts';
import { symbolFamily } from '../../core/text/layout/setting.ts';
import { hasRightToLeft } from '../../core/text/unicode/bidi.ts';
import type { Scalar } from '../model.ts';
import { type FormattedValue, formatValue } from '../number/index.ts';
import type { Look, Looks } from './look.ts';

export interface TextLine {
  readonly shown: FormattedValue;
  readonly kind: 'text' | 'number' | 'other'; // `other`: truth values and errors
  readonly width: number;                  // without what is repeated
  readonly pieces: readonly TextPiece[];
  readonly layout?: ParagraphLayout;       // instead of the pieces, for scripts that take more than writing letters one after the other
  readonly fill?: { readonly after: number; readonly text: string; readonly width: number }; // what to repeat, behind so many pieces
  readonly paint?: Paint;                  // the color that the number format asks for
}
export interface TextPiece {
  readonly text: string;
  readonly x: number;
  readonly width: number;
}

// How values are written, whatever their format.
export interface LineOptions {
  readonly locale?: string;
  readonly date1904?: boolean;
  readonly keepsBreaks?: boolean;          // line breaks are seen without wrapping too
  readonly decimals?: number;              // of numbers in the format General, at most
}

const MOST_LINES = 20_000;                 // remembered for a look

// Letters that follow each other from left to right, in the font they are asked for.
const SIMPLE = /^[\x20-\u02ff\u0370-\u0482\u048a-\u052f\u1e00-\u1eff\u2010-\u2027\u2030-\u205e\u20a0-\u20bf\u2122\u2212]*$/;

export function lineOf(value: Scalar, look: Look, looks: Looks, options: LineOptions = {}): TextLine {
  const key = typeof value === 'object' ? `\0${value.error}` : value, way = `${options.date1904 ? 1904 : 1900}${options.decimals ?? ''}${options.locale ?? ''}`;
  let known = look.lines.get(way);
  if (!known) look.lines.set(way, (known = new Map()));
  let line = known.get(key);
  if (!line) {
    if (known.size > MOST_LINES) known.clear();
    known.set(key, (line = makeLine(value, written(value, look, options, looks.rules.mostCharacters), look, looks)));
  }
  return line;
}

// A number that has to fit into some width: with fewer digits if its format is General, otherwise as #####.
export function fittedLine(value: Scalar, look: Look, looks: Looks, room: number, options: LineOptions = {}): TextLine {
  const line = lineOf(value, look, looks, options), { fonts, rules } = looks, widthOf = (text: string): number => fonts.width(text, look.font);
  const isGeneral = typeof value === 'number' && look.code === 'General', own = isGeneral ? rules.forGeneral(room, look.room) : room;
  if (line.kind === 'text' || (line.width <= own && !line.shown.overflow)) return line;
  if (isGeneral && !line.shown.overflow) {
    const most = rules.characters(own, widthOf('0'), widthOf('.'), value < 0 ? widthOf('-') : 0);
    for (let width = Math.min(line.shown.text.length, most); width > 0; width--) {
      const shown = written(value, look, options, width);
      if (shown.overflow) break;
      const shorter = makeLine(value, shown, look, looks);
      if (shorter.width <= own) return shorter;
    }
  }
  const marks = { ...line.shown, text: '#'.repeat(rules.hashes(room, widthOf('#'))), pads: undefined, fill: undefined, overflow: true };
  return makeLine(value, marks as FormattedValue, look, looks);
}

// `characters`: at most so many if the format is General.
function written(value: Scalar, { code }: Look, { decimals, ...options }: LineOptions, characters: number): FormattedValue {
  if (code !== 'General' || typeof value !== 'number') return formatValue(value, code, options);
  const shown = decimals === undefined || Math.abs(value) >= 1e15 ? value : Number(value.toFixed(Math.min(100, decimals)));
  return formatValue(shown, code, { ...options, width: characters });
}

export const plainLine = (text: string, look: Look, looks: Looks): TextLine => makeLine(text, { text }, look, looks);

// Excel prints a reversed byte order mark as a space. Keep the original text in the workbook.
export const cellLetters = (text: string): string => text.includes('\ufffe') ? text.replaceAll('\ufffe', ' ') : text;

function makeLine(value: Scalar, shown: FormattedValue, look: Look, looks: Looks): TextLine {
  const { fonts } = looks, kind = typeof value === 'string' ? 'text' : typeof value === 'number' ? 'number' : 'other';
  const paint = shown.color && looks.style({ color: shown.color }).fill;
  const about = { shown, kind, ...(paint && { paint }) } as const;
  const text = kind === 'text' ? withoutBreaks(cellLetters(shown.text)) : shown.text;
  const { pads = [], fill } = shown;
  const missing = kind === 'text' && symbolFamily(look.text, fonts);
  const measured = missing && looks.printing && missing.toLowerCase() === 'symbol' && !look.font.bold && !look.font.italic && /^[ -~]+$/.test(text);
  if (missing && (measured || fill || pads.length)) {
    return { ...about, ...piecesOf(text, shown, (part) => fonts.width(part, look.font, look.options), missing) };
  }
  if (kind === 'text' && (missing || !SIMPLE.test(text))) {
    const layout = layoutParagraph(paragraphOf(text, paint ? { ...look, text: { ...look.text, fill: paint } } : look), { fonts, width: 0 });
    return { ...about, width: layout.lines[0]!.width, pieces: [], layout };
  }
  const widthOf = kind === 'text' ? (part: string) => fonts.width(part, look.font, look.options) : (part: string) => charactersWidth(part, look, fonts);
  if (!pads.length && !fill) {
    const width = widthOf(text);
    return { ...about, width, pieces: text ? [{ text, x: 0, width }] : [] };
  }
  return { ...about, ...piecesOf(text, shown, widthOf) };
}

const characters = new WeakMap<Look, Map<string, number>>();

// Numbers are as wide as their characters together: Excel does not move them closer. New ones come into sight all the
// time, and measuring each as text would take most of the time of painting.
export function charactersWidth(text: string, look: Look, fonts: Fonts): number {
  let known = characters.get(look), width = 0;
  if (!known) characters.set(look, (known = new Map()));
  for (const character of text) {
    let own = known.get(character);
    if (own === undefined) known.set(character, (own = fonts.width(character, look.font)));
    width += own;
  }
  return width;
}

// Cut where something is as wide as another character, or repeated.
function piecesOf(text: string, { pads = [], fill }: FormattedValue, widthOf: (text: string) => number, symbols?: string): Pick<TextLine, 'width' | 'pieces' | 'fill'> {
  const pieces: TextPiece[] = [];
  let from = 0, x = 0, after = -1;
  const put = (part: string): void => {
    const width = widthOf(part);
    if (/\S/.test(part)) pieces.push({ text: symbols ? symbolText(symbols, part) : part, x, width });
    x += width;
  };
  const upTo = (at: number): void => {
    const piece = text.slice(from, at);
    // Position words by the advances of the original symbols. Stretching the
    // substitute across the whole line would stretch its spaces as well.
    if (symbols) for (const [part] of piece.matchAll(/ +|[^ ]+/g)) put(part);
    else put(piece);
    from = at;
  };
  const cuts = [...pads.map((pad) => ({ ...pad, fills: false })), ...(fill ? [{ at: fill.at, like: '', fills: true }] : [])].sort((a, b) => a.at - b.at);
  for (const { at, like, fills } of cuts) {
    upTo(at);
    if (fills) after = pieces.length;
    else {
      x += widthOf(like);
      from = at + 1;
    }
  }
  upTo(text.length);
  return { width: x, pieces, ...(fill && { fill: { after, text: symbols ? symbolText(symbols, fill.text) : fill.text, width: widthOf(fill.text) } }) };
}

// Without wrapping, a break in the text is not seen.
const withoutBreaks = (text: string): string => (/[\n\r\t\v]/.test(text) ? text.replace(/[\n\r\t\v]+/g, '') : text);

const paragraphOf = (text: string, look: Look): LayoutParagraph => ({
  inlines: [{ text, style: look.text }], mark: look.text, wrap: false, align: 'left', compatibility: { lineHeight: 'cells' },
  ...((look.rtl ?? (hasRightToLeft(text) && startsRightToLeft(text))) && { rtl: true }),
});

const startsRightToLeft = (text: string): boolean => {
  const letter = /\p{L}/u.exec(text)?.[0];
  return letter !== undefined && hasRightToLeft(letter);
};
export const readsRightToLeft = (text: string): boolean => hasRightToLeft(text) && startsRightToLeft(text);

// ---- drawing ----

// The line with its text beginning at x. `room` is the width that something repeated can fill up.
export function paintLine(
  line: TextLine, look: Look, fonts: Fonts, x: number, baseline: number, room = line.width, underlineTo?: readonly [number, number],
): Scene {
  const { text: style, font, options: { features } } = look, paint = line.paint ?? style.fill;
  if (line.layout) return paintLines(line.layout, x, baseline - line.layout.lines[0]!.baseline);
  const y = baseline - (style.shift?.raise ?? 0), { fill } = line, gap = fill ? Math.max(0, room - line.width) : 0;
  const write = (text: string, x: number, width: number): Item => ({ type: 'text', x, y, text, font, fill: paint, width, ...(features && { features }) });
  const items = line.pieces.map(({ text, x: at, width }, i) => write(text, x + at + (fill && i >= fill.after ? gap : 0), width));
  if (fill && fill.width > 0 && /\S/.test(fill.text)) {
    const count = repetitions(gap, fill.width, 1e-6), first = line.pieces[fill.after], start = first ? first.x : line.width;
    if (count > 0) items.push(write(fill.text.repeat(count), x + start + gap - count * fill.width, count * fill.width));
  }
  if (!style.underline && !style.strike) return items;
  const { underlinePosition, underlineThickness, strikePosition } = fonts.metrics(font);
  const stroke: Stroke = { paint, width: underlineThickness };
  const [from, to] = underlineTo ?? [x, x + line.width + gap];
  const rule = (at: number): PathCommand[] => [['M', from, at], ['L', to, at]];
  if (style.underline) {
    const place = y + underlinePosition;
    const path = style.underline.style === 'double' ? [...rule(place), ...rule(place + 2 * underlineThickness)] : rule(place);
    items.push({ type: 'path', path, stroke });
  }
  if (style.strike) items.push({ type: 'path', path: [['M', x, y - strikePosition], ['L', x + line.width + gap, y - strikePosition]], stroke });
  return items;
}
