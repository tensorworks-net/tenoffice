// The kinds of value WordprocessingML's attributes hold: measures in twips and other fractions, colors, borders, shading.
import type { Color, ColorChange, ThemeColorName } from '../../core/color.ts';
import { HTML_COLORS } from '../../core/color-names.ts';
import { entryOf } from '../../core/entries.ts';
import type { BorderLine, Revision, Shading } from '../../core/text/properties.ts';
import { fromTwips, parseLength, twips } from '../../core/units.ts';
import { isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import type { TableWidth } from '../model.ts';
import { NUMBER_FORMATS } from '../resolve/number-format.ts';
import { isOn, property, words, type Codec } from './codec.ts';
import type { ReadContext, WriteContext } from './context.ts';

type Attributes = Readonly<Record<string, string>>;

// Word counts UTF-16 code units. Do not leave half a surrogate pair at the end.
export const limitedName = (name: string, limit: number): string =>
  name.length <= limit ? name : name.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();

// So many columns of a table. Word itself has no more than 63.
export function columns(text: string | undefined): number | undefined {
  const count = integer(text);
  return count === undefined ? undefined : Math.max(0, Math.min(count, 1000));
}

export function integer(text: string | undefined): number | undefined {
  const number = text === undefined ? NaN : Number.parseFloat(text);
  return Number.isFinite(number) ? Math.round(number) : undefined;
}

// ST_NumberFormat, whose names are also those of the model. Undefined if there is none of that name.
const FORMATS: ReadonlySet<string> = new Set([...NUMBER_FORMATS, 'custom']);
export const numberFormat = (name: string | undefined): string | undefined => (name !== undefined && FORMATS.has(name) ? name : undefined);

// Of a length in points Word drops what is more than whole twips, half points or whatever is counted in, and rounds those with
// another unit (word-units.docx U7d and U7f, word-units2.docx V3, word-run-formatting.docx RF5h).
function wholeOf(text: string, parts: number): number | undefined {
  const count = (parseLength(text) ?? NaN) * parts * (1 + 1e-9);
  return Number.isNaN(count) ? undefined : (/pt\s*$/i.test(text) ? Math.trunc(count) : Math.round(count)) || 0; // and not -0
}

// Twips, or a length with its unit as strict files have it. Always comes to whole twips, so that it is written as it was read.
export function measure(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const number = Number(text);
  if (text !== '' && Number.isFinite(number)) return twips(Math.round(number) || 0); // and not -0
  const whole = wholeOf(text, 20);
  if (whole !== undefined) return twips(whole);
  const start = Number.parseFloat(text);
  return Number.isFinite(start) ? twips(Math.round(start)) : undefined;
}

export const toMeasure = (points: number | undefined): number | undefined => (points === undefined ? undefined : fromTwips(points));

// Fractions of a point, as sizes (half points) and the widths of borders (eighths) are given.
export const fraction = (parts: number) => (text: string | undefined): number | undefined => {
  if (text === undefined) return undefined;
  if (text === '') return undefined;
  const number = Number(text), whole = Number.isFinite(number) ? Math.round(number) : wholeOf(text, parts);
  return whole === undefined ? undefined : whole / parts;
};
export const toFraction = (parts: number) => (points: number): number => Math.round(points * parts);

export const halfPoints = fraction(2), toHalfPoints = toFraction(2);

// '95' or '95%' as 0.95
export function percent(text: string | undefined): number | undefined {
  const number = text === undefined ? NaN : Number.parseFloat(text);
  return Number.isFinite(number) ? number / 100 : undefined;
}

// ---- colors ----

const THEME_COLORS = words<ThemeColorName>({
  dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3',
  accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hyperlink: 'hlink', followedHyperlink: 'folHlink',
  text1: 'tx1', background1: 'bg1', text2: 'tx2', background2: 'bg2',
});

// Tint and shade are in 255ths.
function themeChanges(tint: string | undefined, shade: string | undefined): readonly ColorChange[] | undefined {
  const level = (text: string): number => Math.min(255, Number.parseInt(text, 16) || 0) / 255;
  if (tint !== undefined && tint.toUpperCase() !== 'FF') return [['themeTint', level(tint)]];
  if (shade !== undefined && shade.toUpperCase() !== 'FF') return [['themeShade', level(shade)]];
  return undefined;
}

// The same from a color's changes. Those of DrawingML that lighten or darken come to a tint or a shade, others have no
// equal here: undefined.
function tintOrShade(all: readonly ColorChange[] = []): { readonly tint?: number; readonly shade?: number } | undefined {
  const changes = all.filter(([name, value]) => name !== 'alpha' || value !== 1);
  if (!changes.length) return {};
  const [[name, value], second] = changes as [ColorChange, ColorChange?];
  if (changes.length === 1 && name === 'themeTint') return { tint: value };
  if (changes.length === 1 && (name === 'themeShade' || (name === 'lumMod' && value <= 1))) return { shade: value };
  if (changes.length === 2 && name === 'lumMod' && second![0] === 'lumOff' && Math.abs(value + second![1] - 1) < 0.005) return { tint: value };
  return undefined;
}

const hexByte = (value: number): string => Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).toUpperCase().padStart(2, '0');

// Word also takes names, and something before the digits, but nothing shorter than they are.
function hexColor(text: string | undefined): Color | undefined {
  if (text === 'auto') return { auto: true };
  const color = text?.trim().toLowerCase().replace(/^#/, '');
  if (!color) return undefined;
  if (/^[0-9a-f]{6}$/.test(color)) return { rgb: color.toUpperCase() };
  return Object.hasOwn(HTML_COLORS, color) ? { rgb: entryOf(HTML_COLORS, color)! } : undefined;
}

// The attributes that give a color go by different names in different places: w:color w:val, w:shd w:fill, w:u w:color.
interface ColorNames { readonly value: string; readonly theme: string; readonly tint: string; readonly shade: string }
const names = (value: string, theme: string): ColorNames => ({ value: `w:${value}`, theme: `w:${theme}`, tint: `w:${theme}Tint`, shade: `w:${theme}Shade` });
const OWN_COLOR: ColorNames = { value: 'w:val', theme: 'w:themeColor', tint: 'w:themeTint', shade: 'w:themeShade' };
const LINE_COLOR: ColorNames = { ...OWN_COLOR, value: 'w:color' };
const FILL_COLOR = names('fill', 'themeFill');

function readColorAs(names: ColorNames, attributes: Attributes): Color | undefined {
  const theme = THEME_COLORS.read(entryOf(attributes, names.theme));
  if (!theme) return hexColor(entryOf(attributes, names.value));
  const changes = themeChanges(entryOf(attributes, names.tint), entryOf(attributes, names.shade));
  return changes ? { theme, changes } : { theme };
}

// Of shading and borders, where one that makes no sense is no color rather than nothing said.
const readPartColor = (names: ColorNames, attributes: Attributes): Color | undefined =>
  readColorAs(names, attributes) ?? (entryOf(attributes, names.value) === undefined ? undefined : { auto: true });

function writeColorAs(names: ColorNames, color: Color | undefined, context: Pick<WriteContext, 'rgb'>): Record<string, string | undefined> {
  if (!color) return {};
  if ('auto' in color) return { [names.value]: 'auto' };
  const written: Record<string, string | undefined> = { [names.value]: context.rgb(color) };
  const theme = 'theme' in color ? THEME_COLORS.write(color.theme) : undefined;
  if (!theme) return written;
  const change = tintOrShade(color.changes);
  if (!change) return written;
  return {
    ...written,
    [names.theme]: theme,
    ...(change.tint !== undefined && { [names.tint]: hexByte(change.tint) }),
    ...(change.shade !== undefined && { [names.shade]: hexByte(change.shade) }),
  };
}

export const readColor = (element: XmlElement): Color | undefined => readColorAs(OWN_COLOR, element.attributes);
export const writeColor = (color: Color, name: string, context: Pick<WriteContext, 'rgb'>): XmlElement => xml(name, writeColorAs(OWN_COLOR, color, context));
export const readLineColor = (element: XmlElement): Color | undefined => readColorAs(LINE_COLOR, element.attributes);
export const lineColor = (color: Color | undefined, context: WriteContext): Record<string, string | undefined> => writeColorAs(LINE_COLOR, color, context);

// The sixteen colors of the highlighter; 'none' takes a style's away.
export const HIGHLIGHTS = words<string>({
  black: '000000', blue: '0000FF', cyan: '00FFFF', green: '00FF00', magenta: 'FF00FF', red: 'FF0000', yellow: 'FFFF00', white: 'FFFFFF',
  darkBlue: '000080', darkCyan: '008080', darkGreen: '008000', darkMagenta: '800080', darkRed: '800000', darkYellow: '808000',
  darkGray: '808080', lightGray: 'C0C0C0',
});

// ---- shading and borders ----

export function readShading({ attributes }: XmlElement): Shading {
  const pattern = attributes['w:val'];
  const fill = readPartColor(FILL_COLOR, attributes), color = readPartColor(LINE_COLOR, attributes);
  return {
    ...(fill && { fill }),
    ...(pattern !== undefined && pattern !== 'clear' && { pattern }),
    ...(color && { color }),
  };
}

export const writeShading = (shading: Shading, name: string, context: WriteContext): XmlElement => xml(name, {
  'w:val': shading.pattern ?? 'clear',
  ...lineColor(shading.color, context),
  ...writeColorAs(FILL_COLOR, shading.fill, context),
});

const LINE_STYLES = new Set([
  'single', 'thick', 'double', 'dotted', 'dashed', 'dotDash', 'dotDotDash', 'triple', 'thinThickSmallGap', 'thickThinSmallGap',
  'thinThickThinSmallGap', 'thinThickMediumGap', 'thickThinMediumGap', 'thinThickThinMediumGap', 'thinThickLargeGap',
  'thickThinLargeGap', 'thinThickThinLargeGap', 'wave', 'doubleWave', 'dashSmallGap', 'dashDotStroked', 'threeDEmboss',
  'threeDEngrave', 'outset', 'inset', 'none', 'nil',
]);
// Borders made of little pictures give their size in points, lines in eighths of a point.
const partsOf = (style: string): number => (LINE_STYLES.has(style) ? 8 : 1);

export function readBorder(element: XmlElement): BorderLine {
  const { 'w:val': style = 'none', 'w:sz': size, 'w:space': space, 'w:shadow': shadow, 'w:frame': frame } = element.attributes;
  const between = (integer(space) ?? 0) & MOST_SPACE;
  // Character borders keep the distance to the text even without a stroke (word-run-formatting.docx RF7h).
  if (style === 'none' || style === 'nil') return between && style === 'none' && element.name === 'w:bdr'
    ? { ...NO_BORDER, space: between } : NO_BORDER;
  const color = readPartColor(LINE_COLOR, element.attributes);
  return {
    style,
    width: Math.max(0, fraction(partsOf(style))(size) ?? 0),
    ...(color && { color }),
    ...(between && { space: between }),
    ...(shadow !== undefined && isOn(shadow) && { shadow: true }),
    ...(frame !== undefined && isOn(frame) && { frame: true }),
  };
}
const MOST_SPACE = 31;                     // Word keeps five bits of it: a space of 40 is one of 8 (word-stops-text.docx RF25d, PB4e)
const NO_BORDER: BorderLine = { style: 'none', width: 0 };

const THINNEST = 2; // eighths of a point. Other programs have hairlines, which would have no width at all here
export function writeBorder(line: BorderLine | undefined, name: string, context: WriteContext, none = 'none'): XmlElement | undefined {
  if (!line) return undefined;
  if (line.style === 'none') return xml(name, { 'w:val': none, ...(name === 'w:bdr' && line.space && { 'w:space': Math.round(line.space) }) });
  const size = toFraction(partsOf(line.style))(line.width);
  return xml(name, {
    'w:val': line.style,
    'w:sz': size || line.width <= 0 ? size : THINNEST,
    'w:space': Math.round(line.space ?? 0),
    ...lineColor(line.color, context),
    'w:shadow': line.shadow,
    'w:frame': line.frame,
  });
}

// ---- widths ----

// A width in a table: twips, fiftieths of a percent, or as the content needs.
export function readWidth({ attributes: { 'w:w': width, 'w:type': type } }: XmlElement): TableWidth | undefined {
  if (type === 'auto') return 'auto';
  if (type === 'nil') return 0;
  if (type === 'pct' || width?.endsWith('%')) {
    const number = Number.parseFloat(width ?? '');
    return Number.isFinite(number) ? { percent: number / (width!.endsWith('%') ? 100 : 5000) } : undefined;
  }
  return measure(width);
}

export function writeWidth(width: TableWidth, name: string): XmlElement {
  if (width === 'auto') return xml(name, { 'w:w': 0, 'w:type': 'auto' });
  if (typeof width === 'object') return xml(name, { 'w:w': Math.round(width.percent * 5000), 'w:type': 'pct' });
  return xml(name, { 'w:w': fromTwips(width), 'w:type': 'dxa' });
}

// ---- tracked changes ----

// Their ids are only there to be different from each other, and are given anew when writing.
export function readRevision({ attributes }: XmlElement): Revision {
  const { 'w:author': author, 'w:date': day, 'w16du:dateUtc': utc } = attributes, date = day && fullDate(day);
  return { ...(author !== undefined && { author }), ...(isDate(date) && { date }), ...(isDate(utc) && { utc }) };
}
export const fullDate = (value: string): string => (/^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T00:00:00Z` : value);
// Word refuses a file for a day that never was.
export const isDate = (text: string | undefined): text is string => text !== undefined && /^\d{4}-\d\d-\d\dT/.test(text) && !Number.isNaN(Date.parse(text));

export const revisionAttributes = (revision: Revision, context: WriteContext): Record<string, string | number | undefined> => ({
  'w:id': context.nextId(),
  'w:author': revision.author ?? '',
  'w:date': isDate(revision.date) ? revision.date : undefined,
  'w16du:dateUtc': isDate(revision.utc) ? revision.utc : undefined,
});

// w:rPrChange and its like: what the properties were before, in an element of their own that has to be there.
export const formatChange = <P extends { readonly formatChange?: Revision & { readonly before: B } }, B>(
  read: (element: XmlElement | undefined, context: ReadContext) => B, write: (before: B, context: WriteContext) => XmlElement | undefined, own: string,
): Codec<P> => property<P, 'formatChange'>('formatChange', (element, context) => ({ ...readRevision(element), before: read(element.children.find(isElement), context) }),
  (change, name, context) => xml(name, revisionAttributes(change!, context), write(change!.before, context) ?? xml(own)));
