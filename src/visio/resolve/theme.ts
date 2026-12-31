// What a shape has from its theme. Cells say which one and which of its parts, 'quick styles': a color each for lines, fills,
// shadows and letters, and a format each for lines, fills, effects and letters. Cells that follow the theme have the formula
// THEMEVAL(), and others ask for something by name: THEMEVAL("FillColor").
import { BLACK, parseRgb, toHex, type Color, type ColorContext, type Rgba } from '../../core/color.ts';
import type { Fill, GradientFill, Line } from '../../core/drawing/model.ts';
import { depthOf, type Depth } from '../../core/drawing/paint/depth/scene.ts';
import { entryOf } from '../../core/entries.ts';
import { placeOf, type CellPlace } from '../formula/parse.ts';
import { errorOf, unknown, type Value } from '../formula/value.ts';
import type { Contents } from '../model.ts';
import { BEVELS, LIGHTS, MATERIALS } from './bevel.ts';
import { paletteColor, USUAL_COLORS } from './colors.ts';
import type { Place, SheetView } from './sheets.ts';
import { rgbaIn, SCHEMES, schemeFrom, themeOf, type Formats, type LineLook, type Scheme, type VisioTheme } from './theme-part.ts';

export const OF_PAGE = 65_534;                    // 'the same as the page'

// ---- which theme, and which of its parts ----

const settings = new Map([...SCHEMES, 'EmbellishmentIndex', 'VariationColorIndex', 'VariationStyleIndex'].map((name) => [name, placeOf(name)]));
const setting = (view: SheetView, cell: string, usual = 0): number => {
  for (let current: SheetView | undefined = view; current?.shape; current = current.parent) {
    const place = settings.get(cell)!;
    if (current !== view) view.uses(current, place);
    const own = current.number(place);
    if (own !== OF_PAGE) return own;
  }
  const { sheet } = view.uses(view.page.sheet), value = entryOf(sheet.cells, cell)?.value; // not what the page's styles say: they have no theme
  return typeof value === 'number' ? value : usual;
};

// All of a shape's themed cells consult the same scheme IDs. A view is
// tied to one revision, so no lookup here survives a shape or page edit.
const schemes = new WeakMap<SheetView, Partial<Record<Scheme, VisioTheme | null>>>();
export function themeFor(view: SheetView, scheme: Scheme): VisioTheme | undefined {
  const { themeParts, pages } = view.page.common.drawing;
  if (!themeParts?.length) return undefined;
  let known = schemes.get(view);
  if (!known) schemes.set(view, known = {});
  if (known[scheme] !== undefined) return known[scheme] ?? undefined;
  const index = setting(view, scheme, -1);
  // A page that names none has the first, but a master none.
  const found = !index || index === -1 && !(pages as readonly Contents[]).includes(view.page.contents) ? undefined : schemeFrom(themeParts, scheme, index);
  known[scheme] = found ?? null;
  return found;
}

export const isThemed = (view: SheetView): boolean =>
  setting(view, 'ColorSchemeIndex') !== 0 && setting(view, 'EffectSchemeIndex') !== 0 &&
  setting(view, 'ConnectorSchemeIndex') !== 0 && setting(view, 'FontSchemeIndex') !== 0;

// THEMEPROP reads the style and color variants independently (MS-VSDX 2.2.7.4.10, 2.5.3.158).
export function variantProperty(view: SheetView, property: string): number {
  const name = property.toLowerCase();
  if (name !== 'embellishment' && name !== 'multiformat') throw errorOf('#VALUE!');
  if (SCHEMES.some((scheme) => setting(view, scheme, -1) === 0)) return 0;
  if (name === 'embellishment') {
    const explicit = setting(view, 'EmbellishmentIndex');
    if (explicit) return explicit;
    // Stencil masters can carry a theme without their own scheme index. They still use the first style variant.
    const first = view.page.common.drawing.themeParts?.[0], theme = themeFor(view, 'EffectSchemeIndex') ?? (first && themeOf(first));
    return theme?.variants[setting(view, 'VariationStyleIndex')]?.embellishment ?? 0;
  }
  const variant = themeFor(view, 'ColorSchemeIndex')?.variants[setting(view, 'VariationColorIndex')];
  return variant && !variant.isMonotone ? 1 : 0;
}

// QuickStyleType 1 and 3 use connector formats. Type 0 follows the
// dimensionality of the shape. Line ends also depend on routing.
const BEGIN = placeOf('BeginX');
function isConnector(view: SheetView): boolean {
  const type = view.number('QuickStyleType');
  return type === 1 || type === 3 || (!type && !!view.find(BEGIN));
}

type Part = 'fill' | 'line' | 'effect' | 'font';
const MATRICES: Readonly<Record<Part, string>> = { fill: 'QuickStyleFillMatrix', line: 'QuickStyleLineMatrix', effect: 'QuickStyleEffectsMatrix', font: 'QuickStyleFontMatrix' };

interface Format { readonly theme: VisioTheme; readonly formats: Formats; readonly number: number } // 1 and on. 0: none, the first style says it

// A color scheme without the corresponding effect or connector scheme
// uses Visio's built-in tints and shades. Measured in Visio 16 with two
// palettes. Widths are points. Matrices start at one.
const white = { rgb: 'FFFFFF' } as const;
const shade = (by: number): Color => ({ theme: 'phClr', changes: [['shade', by]] });
const tint = (by: number): Color => ({ theme: 'phClr', changes: [['tint', by]] });
const solid = (color: Color): Fill => ({ type: 'solid', color });
const plainLine = (width: number, by: number): Line => ({ width, fill: solid(shade(by)), cap: 'flat' });
const plainLetters = (color: Color) => ({ color, style: 0 });
const SIMPLE: Formats = {
  fills: [white, tint(0.16), tint(0.82), tint(0.89), { theme: 'phClr' } as const, shade(0.83)].map(solid),
  lines: Array.from({ length: 6 }, () => plainLine(1.25, 0.66)),
  letters: [shade(0.38), shade(0.38), shade(0.3), white, white, white].map(plainLetters),
  patterns: [], effects: [], ends: [],
};
const SIMPLE_CONNECTOR: Formats = {
  fills: [solid(white)], lines: [plainLine(1, 0.66), plainLine(1, 0.9), plainLine(1.5, 0.66)],
  letters: [plainLetters(shade(0.38))], patterns: [], effects: [], ends: [],
};

interface FormatsOfShape extends Partial<Record<Part, Format | null>> {
  readonly colors: VisioTheme;
  readonly scheme?: VisioTheme;
  readonly connects: boolean;
  readonly formats: Formats;
}
const chosenFormats = new WeakMap<SheetView, FormatsOfShape | null>();
function formatsFor(view: SheetView): FormatsOfShape | null {
  const known = chosenFormats.get(view);
  if (known !== undefined) return known;
  const colors = themeFor(view, 'ColorSchemeIndex'), shape = themeFor(view, 'EffectSchemeIndex'), connector = themeFor(view, 'ConnectorSchemeIndex');
  // Unresolved scheme identifiers invalidate the combination. Zero
  // explicitly requests the corresponding built-in formats.
  if (!colors || (!shape && setting(view, 'EffectSchemeIndex')) || (!connector && setting(view, 'ConnectorSchemeIndex'))) {
    chosenFormats.set(view, null);
    return null;
  }
  const connects = isConnector(view), scheme = connects ? connector : shape;
  const formats = connects ? connector?.connectors ?? SIMPLE_CONNECTOR : shape?.shapes ?? SIMPLE;
  const found = { colors, connects, formats, ...(scheme && { scheme }) };
  chosenFormats.set(view, found);
  return found;
}

function formatFor(view: SheetView, part: Part): Format | undefined {
  const selected = formatsFor(view);
  if (!selected) return undefined;
  if (selected[part] !== undefined) return selected[part] ?? undefined;
  const { connects, scheme, colors, formats } = selected;
  let number = view.number(MATRICES[part]);
  if (number >= 100 && number <= 103) {
    const owner = themeFor(view, 'ThemeIndex');
    number = owner?.variants[setting(view, 'VariationStyleIndex')]?.styles[number - 100]?.[part] ?? 1;
  }
  if (number > 6) number = 1;
  if (connects && number > 3) number = 0;
  if (!number && (!scheme || scheme.schemes[connects ? 'ConnectorSchemeIndex' : 'EffectSchemeIndex'] < 60)) {
    selected[part] = null;
    return undefined;
  }
  const font = part === 'font' && scheme && themeFor(view, 'FontSchemeIndex');
  const result = { theme: colors, formats: font ? (connects ? font.connectors : font.shapes) : formats, number };
  selected[part] = result;
  return result;
}

const COLORS = ['dk1', 'lt1', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const;
function numbered(view: SheetView, theme: VisioTheme, number: number): Rgba {
  if (number >= 100 && number <= 106 || number >= 200 && number <= 206) {
    // Where a variant is of one tone, that one stands for all, unless a color was chosen as such: those are the ones from 200 on
    const variant = theme.variants[setting(view, 'VariationColorIndex')], at = number % 100;
    const color = variant?.colors[variant.isMonotone && number < 200 ? 0 : at] ?? theme.colors[COLORS[at === 6 ? 0 : at + 2]!];
    return rgbaIn(color, theme);
  }
  if (number === 8) return parseRgb(theme.background.slice(1));
  return rgbaIn(theme.colors[COLORS[number] ?? 'accent1'], theme);
}

const hex = (color: Rgba): string => `#${toHex(color)}`;

export const variantOf = (view: SheetView): number => setting(view, 'VariationColorIndex');
// The theme's colors by the names that all applications here have for them, for menus of colors: see colors.ts.
export function namedColors(view: SheetView): NonNullable<ColorContext['theme']> {
  const theme = themeFor(view, 'ColorSchemeIndex');
  return theme ? { ...theme.colors, dk2: { rgb: toHex(numbered(view, theme, 100)) }, lt2: { rgb: theme.background.slice(1) } } : USUAL_COLORS;
}

// ---- what there is by name ----

type Ask = (view: SheetView) => Value | undefined;
interface Property { readonly value: Ask; readonly cell?: string; readonly plain?: string } // the cell of the first style, or the color, that there is without a theme

const chosen = <T>(list: readonly T[], number: number): T | undefined => list[Math.min(number, list.length) - 1];

const colored = (view: SheetView, part: 'Fill' | 'Line' | 'Shadow' | 'Font'): Rgba | undefined => {
  const theme = themeFor(view, 'ColorSchemeIndex');
  return theme && numbered(view, theme, view.number(`QuickStyle${part}Color`));
};

// Colors that can hardly be told from the background are not used, if the shape says so. 240 parts of light, as Windows has them.
const lightOf = ([r, g, b]: Rgba): number => (Math.min(r, g, b) + Math.max(r, g, b)) / 510;
const VARIED: Readonly<Record<string, readonly [bit: number, instead: readonly string[]]>> = { TextColor: [2, ['TextColor', 'FillColor', 'LineColor']], LineColor: [4, ['FillColor', 'LineColor']], FillColor: [8, ['FillColor', 'LineColor']] };
function varied(view: SheetView, name: 'TextColor' | 'LineColor' | 'FillColor', color: Rgba): Rgba {
  const [bit, names] = VARIED[name]!, theme = themeFor(view, 'ColorSchemeIndex');
  if (!theme || !(view.number('QuickStyleVariation') & bit)) return color;
  const behind = lightOf(parseRgb(theme.background.slice(1)));
  if (Math.abs(behind - lightOf(color)) >= 0.1666) return color;
  if (behind <= 0.7292) return [255, 255, 255, 1];
  const all = names.map((one) => (one === 'FillColor' ? fillColor(view) : one === 'LineColor' ? lineColor(view) : textColor(view))).filter((one) => one !== undefined);
  return all.reduce((best, one) => (Math.abs(lightOf(one) - behind) > Math.abs(lightOf(best) - behind) ? one : best), color);
}

const PLAIN: Fill = { type: 'solid', color: { theme: 'phClr' } };
function fillFor(view: SheetView) {
  const format = formatFor(view, 'fill');
  if (!format) return undefined;
  const fill = format.number ? chosen(format.formats.fills, format.number) : PLAIN, color = colored(view, 'Fill');
  return fill && color && { ...format, fill, color, pattern: format.formats.patterns[format.number - 1] };
}

// MS-VSDX 2.5.3.156. A data graphic supplies its own base color. Only the
// indicated stop's tint and shade apply, not its theme color or transparency.
export function themeCBV(view: SheetView, color: string | number, stop: number): string | number {
  if (!Number.isInteger(stop) || stop < 1 || stop > 10) throw errorOf('#VALUE!');
  const rgb = typeof color === 'number' ? paletteColor(view.page.common.drawing, color) : color;
  if (!rgb) throw errorOf('#VALUE!');
  if (!isThemed(view) || !setting(view, 'ThemeIndex')) return rgb;
  const found = fillFor(view);
  if (!found || found.fill.type !== 'gradient') return rgb;
  const changes = found.fill.stops[stop - 1]?.color.changes?.filter(([name]) => name === 'tint' || name === 'shade');
  if (!changes?.length) return rgb;
  return hex(rgbaIn({ rgb: rgb.slice(1), changes }, found.theme));
}
const stopsOf = (fill: Fill): GradientFill['stops'] => (fill.type === 'gradient' ? fill.stops : fill.type === 'solid' ? [{ at: 0, color: fill.color }, { at: 1, color: fill.color }] : []);

function fillColor(view: SheetView): Rgba | undefined {
  const found = fillFor(view);
  if (!found) return undefined;
  const { fill, theme, color } = found;
  switch (fill.type) {
    case 'solid': return rgbaIn(fill.color, theme, color);
    case 'pattern': return rgbaIn(fill.foreground, theme, color);
    default: return color;
  }
}

function background(view: SheetView): Value | undefined {
  const found = fillFor(view);
  if (!found) return undefined;
  const { fill, theme, color } = found;
  if (fill.type === 'pattern') return hex(rgbaIn(fill.background, theme, color));
  if (found.formats === SIMPLE) return hex(rgbaIn(tint(0.46), theme, color));
  if (found.formats === SIMPLE_CONNECTOR) return '#FFFFFF';
  if (theme.schemes.ColorSchemeIndex < 60) return '#4D4D4D';
  // Add 30 percentage points of HSL lightness without changing hue or
  // saturation. Each channel keeps its position between the extrema.
  const [r, g, b] = color, min = Math.min(r, g, b), max = Math.max(r, g, b);
  const light = (min + max) / 510, next = Math.min(1, light + 0.3);
  if (min === max) return hex([next * 255, next * 255, next * 255, 1]);
  const saturation = (max - min) / Math.min(max + min, 510 - max - min);
  const low = next <= 0.5 ? next * (1 - saturation) : next - saturation * (1 - next);
  const span = 2 * Math.min(next, 1 - next) * saturation;
  const lighter = (channel: number) => (low + span * ((channel - min) / (max - min))) * 255;
  return hex([lighter(r), lighter(g), lighter(b), 1]);
}

function lineFor(view: SheetView) {
  const format = formatFor(view, 'line'), line = format && chosen(format.formats.lines, format.number);
  if (!line) return undefined;
  const color = colored(view, 'Line');
  return color && { line, theme: format.theme, color, look: format.formats.ends[format.number] };
}
function lineColor(view: SheetView): Rgba | undefined {
  const found = lineFor(view), fill = found?.line.fill;
  if (!found) return formatFor(view, 'line') && colored(view, 'Line');
  const first = fill?.type === 'solid' ? fill.color : undefined;
  return first ? rgbaIn(first, found.theme, found.color) : found.color;
}

function lettersFor(view: SheetView) {
  const format = formatFor(view, 'font');
  return format && { ...format, letters: chosen(format.formats.letters, format.number) };
}
function textColor(view: SheetView): Rgba | undefined {
  const color = colored(view, 'Font'), format = lettersFor(view);
  return color && format && (format.letters?.color ? rgbaIn(format.letters.color, format.theme, color) : color);
}

const shadowFor = (view: SheetView) => {
  const format = formatFor(view, 'effect'), effects = format && chosen(format.formats.effects, format.number), shadow = effects?.outerShadow ?? effects?.innerShadow;
  return format && { theme: format.theme, number: format.number, effects, shadow, isInner: !effects?.outerShadow };
};
const effect = (get: (found: NonNullable<ReturnType<typeof shadowFor>>, view: SheetView) => Value | undefined): Ask => (view) => { const found = shadowFor(view); return found?.number ? get(found, view) : undefined; };
const INCH = 72, RADIAN = Math.PI / 180;
const bevel = (get: (depth: Depth) => number): Ask => effect(({ effects }) => {
  const depth = depthOf(effects?.scene3d);
  return depth ? get(depth) : 0;
});
const lightFrom = ['t', 'tr', 'r', 'br', 'b', 'bl', 'l', 'tl'];

// Visio stores the DrawingML angle in radians, clockwise. Solids and
// paths have no linear angle and return the default quarter turn.
const gradientAngle = (fill: Fill | undefined): number => (fill?.type === 'gradient' && !fill.path ? (fill.angle ?? 90) * RADIAN : Math.PI / 2);
function gradientDirection(fill: Fill | undefined): number {
  if (fill?.type !== 'gradient' || !fill.path) return 0;
  if (fill.path === 'shape') return 13;
  const { left = 0.5, top = 0.5 } = fill.focus ?? {}, round = fill.path === 'circle';
  if (left === 0.5 && top === 0.5) return round ? 3 : 10;
  if (round && left === 0.5) return top > 0.5 ? 5 : 4;
  if (left !== 0 && left !== 1 || top !== 0 && top !== 1) return 0;
  if (round) return top === 0 ? 7 - left : 2 - left;
  return top === 0 ? 12 - left : 9 - left;
}

const DASHES: Readonly<Record<string, number>> = { solid: 1, dash: 2, dot: 3, sysDot: 10, sysDash: 9, dashDot: 4, lgDash: 16, lgDashDot: 11, lgDashDotDot: 12, sysDashDot: 11, sysDashDotDot: 12 };
const COMPOUNDS: Readonly<Record<string, number>> = { single: 0, double: 1, thickThin: 2, thinThick: 3, triple: 4 };
const CAPS: Readonly<Record<string, number>> = { round: 0, flat: 1, square: 2 };

const ofLine = (get: (found: NonNullable<ReturnType<typeof lineFor>>) => Value | undefined): Ask => (view) => { const found = lineFor(view); return found && get(found); };
const ofFill = (get: (fill: Fill, theme: VisioTheme, color: Rgba) => Value | undefined): Ask => (view) => { const found = fillFor(view); return found?.number ? get(found.fill, found.theme, found.color) : undefined; };
const end = (key: keyof LineLook): Ask => (view) => {
  if (key !== 'rounding' && view.number('QuickStyleType') !== 3 && (view.number('QuickStyleType') !== 0 || !(view.number('ObjType') & 2))) return undefined;
  return lineFor(view)?.look?.[key];
};
const face = (key: 'latin' | 'eastAsian' | 'complex'): Ask => (view) => themeFor(view, 'FontSchemeIndex')?.font[key];
const plainColor = (number: number): Ask => (view) => { const theme = themeFor(view, 'ColorSchemeIndex'); return theme && hex(numbered(view, theme, number)); };
const painted = (get: (view: SheetView) => Rgba | undefined, name?: 'TextColor' | 'LineColor' | 'FillColor'): Ask => (view) => { const color = get(view); return color && hex(name ? varied(view, name, color) : color); };
// Both the numbered THEMEVAL properties and individual inherited gradient
// rows use the stops of the corresponding quick style.
function stopProperties(kind: 'Line' | 'Fill'): [string, Property][] {
  return Array.from({ length: 10 }, (_, at): [string, Property][] => {
    const stopOf = (get: (stop: GradientFill['stops'][number], theme: VisioTheme, color: Rgba) => Value): Ask => {
      const read = (fill: Fill, theme: VisioTheme, own: Rgba) => { const stop = fill.type === 'gradient' && fill.stops[at]; return stop ? get(stop, theme, own) : undefined; };
      return kind === 'Fill' ? ofFill(read) : ofLine(({ line, theme, color }) => line.fill && read(line.fill, theme, color));
    };
    const name = `${kind}Stop${at + 1}`, cell = `${kind}Gradient.${at}.GradientStop`;
    return [
      [name + 'Color', { value: stopOf(({ color }, theme, own) => hex(rgbaIn(color, theme, own))), cell: cell + 'Color' }],
      [name + 'Transparency', { value: stopOf(({ color }, theme, own) => 1 - rgbaIn(color, theme, own)[3]), cell: cell + 'ColorTrans' }],
      [name + 'Position', { value: stopOf((stop) => stop.at), cell: cell + 'Position' }],
    ];
  }).flat();
}

const LINES: Readonly<Record<string, Property>> = {
  Color: { value: painted(lineColor, 'LineColor'), plain: '#1F477D' },
  Transparency: { value: ofLine(({ line, theme, color }) => (line.fill?.type === 'solid' ? 1 - rgbaIn(line.fill.color, theme, color)[3] : 0)), cell: 'LineColorTrans' },
  Pattern: { value: ofLine(({ line, look }) => look?.pattern ?? (typeof line.dash === 'string' ? entryOf(DASHES, line.dash) : undefined) ?? 1), cell: 'LinePattern' },
  Weight: { value: ofLine(({ line }) => line.fill?.type === 'none' ? undefined : (line.width ?? 0.75) / INCH), cell: 'LineWeight' },
  Rounding: { value: end('rounding'), cell: 'Rounding' },
};
const lines = (prefix: string): [string, Property][] => Object.entries(LINES).map(([name, property]) => [`${prefix}${name}`, property]);

const PROPERTIES: ReadonlyMap<string, Property> = new Map<string, Property>([
  ...[['Dark', '#000000'], ['Light', '#FFFFFF'], ['AccentColor', '#C05046'], ['AccentColor2', '#9DBB61'], ['AccentColor3', '#AB9AC0'], ['AccentColor4', '#4BACC6'], ['AccentColor5', '#F59D56'], ['AccentColor6', '#FFC000'], ['BackgroundColor', '#FFFFFF']]
    .flatMap(([name, plain], number): [string, Property][] => [[name!, { value: plainColor(number), plain: plain! }], [String(number), { value: plainColor(number), plain: plain! }]]),
  ...['#C05046', '#9DBB61', '#AB9AC0', '#4BACC6', '#F59D56', '#FFC000', '#C05046'].map((plain, at): [string, Property] => [`VariantColor${at + 1}`, { value: plainColor(100 + at), plain }]),

  ['TextColor', { value: painted(textColor, 'TextColor'), plain: '#000000' }],
  ['TextStyle', { value: (view) => lettersFor(view)?.letters?.style, cell: 'Character.Style' }],
  ['LatinFont', { value: face('latin'), cell: 'Character.Font' }], ['AsianFont', { value: face('eastAsian'), cell: 'Character.AsianFont' }], ['ComplexFont', { value: face('complex'), cell: 'Character.ComplexScriptFont' }],

  ...lines('Line'), ...lines('Connector'), ['LineColorTrans', LINES['Transparency']!],
  ['LineCap', { value: ofLine(({ line }) => line.fill?.type === 'none' ? undefined : entryOf(CAPS, line.cap ?? 'flat')), cell: 'LineCap' }],
  ['LineCompoundType', { value: ofLine(({ line }) => entryOf(COMPOUNDS, line.compound ?? 'single')), cell: 'CompoundType' }],
  ['LineGradientEnabled', { value: ofLine(({ line }) => line.fill?.type === 'gradient'), cell: 'LineGradientEnabled' }],
  ['LineGradientDir', { value: ofLine(({ line }) => gradientDirection(line.fill)), cell: 'LineGradientDir' }], ['LineGradientAngle', { value: ofLine(({ line }) => gradientAngle(line.fill)), cell: 'LineGradientAngle' }],
  ['ConnectorBegin', { value: end('begin'), cell: 'BeginArrow' }], ['ConnectorEnd', { value: end('end'), cell: 'EndArrow' }], ['ConnectorBeginSize', { value: end('beginSize'), cell: 'BeginArrowSize' }], ['ConnectorEndSize', { value: end('endSize'), cell: 'EndArrowSize' }],

  ['FillColor', { value: painted(fillColor, 'FillColor'), plain: '#96AFCF' }], ['FillColor2', { value: background, plain: '#BFCEE1' }],
  ['FillPattern', { value: (view) => {
    const found = fillFor(view);
    return found && (found.pattern ?? (found.fill.type === 'none' ? 0 : found.fill.type === 'pattern' ? 2 : 1));
  }, cell: 'FillPattern' }],
  ['FillTransparency', { value: ofFill((fill, theme, color) => { const [stop] = stopsOf(fill); return stop ? 1 - rgbaIn(stop.color, theme, color)[3] : 0; }), cell: 'FillForegndTrans' }],
  ['FillTransparencyBkgnd', { value: ofFill((fill, theme, color) => { const stop = stopsOf(fill).at(-1); return stop ? 1 - rgbaIn(stop.color, theme, color)[3] : 0; }), cell: 'FillBkgndTrans' }],
  ['FillGradientEnabled', { value: ofFill((fill) => fill.type === 'gradient'), cell: 'FillGradientEnabled' }],
  ['FillGradientDir', { value: ofFill(gradientDirection), cell: 'FillGradientDir' }], ['FillGradientAngle', { value: ofFill(gradientAngle), cell: 'FillGradientAngle' }],
  ['RotateGradientWithShape', { value: ofFill((fill, theme) => (fill.type === 'gradient' ? fill.rotateWithShape ?? true : theme.index > 0 && theme.index <= 60)), cell: 'RotateGradientWithShape' }], ['UseGroupGradient', { value: () => false, cell: 'UseGroupGradient' }],
  ...stopProperties('Fill'), ...stopProperties('Line'),

  ['ShadowColor', { value: (view) => { const found = shadowFor(view), own = colored(view, 'Shadow'); return found && own && hex(found.shadow ? rgbaIn(found.shadow.color, found.theme, own) : own); }, plain: '#464646' }],
  ['ShadowTransparency', { value: effect(({ shadow, theme }, view) => (shadow ? 1 - rgbaIn(shadow.color, theme, colored(view, 'Shadow') ?? BLACK)[3] : 0)), cell: 'ShdwForegndTrans' }],
  ['ShadowPattern', { value: effect(({ shadow }) => (shadow ? 1 : 0)), cell: 'ShdwPattern' }],
  ['ShadowStyle', { value: effect(({ shadow, isInner }) => (!shadow ? 0 : isInner ? 3 : shadow.skewX || shadow.skewY ? 2 : 1)), cell: 'ShapeShdwType' }],
  ['ShadowXOffset', { value: effect(({ shadow }) => (shadow ? shadow.distance * Math.cos(shadow.direction * RADIAN) / INCH : 0)), cell: 'ShapeShdwOffsetX' }],
  ['ShadowYOffset', { value: effect(({ shadow }) => (shadow ? -shadow.distance * Math.sin(shadow.direction * RADIAN) / INCH : 0)), cell: 'ShapeShdwOffsetY' }],
  ['ShadowMagnification', { value: effect(({ shadow }) => shadow?.skewX ? Math.hypot(Math.tan(shadow.skewX * RADIAN), shadow.scaleY ?? 1) : shadow?.scaleX ?? 1), cell: 'ShapeShdwScaleFactor' }],
  ['ShadowDirection', { value: effect(({ shadow }) => shadow?.skewX ? Math.atan2(-Math.tan(shadow.skewX * RADIAN), shadow.scaleY ?? 1) : 0), cell: 'ShapeShdwObliqueAngle' }],
  ['ShadowBlur', { value: effect(({ shadow }) => (shadow?.blur ?? 0) / INCH), cell: 'ShapeShdwBlur' }],
  ['BevelTopType', { value: bevel((d) => Math.max(0, BEVELS.indexOf(d.bevel?.preset ?? ''))), cell: 'BevelTopType' }],
  ['BevelTopWidth', { value: bevel((d) => (d.bevel?.width ?? 0) / INCH), cell: 'BevelTopWidth' }],
  ['BevelTopHeight', { value: bevel((d) => (d.bevel?.height ?? 0) / INCH), cell: 'BevelTopHeight' }],
  ['BevelContourSize', { value: bevel((d) => d.contour / INCH), cell: 'BevelContourSize' }],
  ['BevelContourColor', { value: effect(({ effects, theme }, view) => {
    const ink = depthOf(effects?.scene3d)?.contourColor;
    return hex(ink ? rgbaIn(ink, theme, colored(view, 'Fill')) : BLACK);
  }), cell: 'BevelContourColor' }],
  ['BevelMaterial', { value: bevel((d) => Math.max(0, MATERIALS.indexOf(d.material))), cell: 'BevelMaterialType' }],
  ['BevelLightingType', { value: bevel((d) => Math.max(0, LIGHTS.indexOf(d.light))), cell: 'BevelLightingType' }],
  ['BevelLightingAngle', { value: bevel((d) => (Math.max(0, lightFrom.indexOf(d.lightFrom)) * 45 + (d.lightTurn?.[2] ?? 0) + 360) % 360), cell: 'BevelLightingAngle' }],
  ['GlowSize', { value: effect(({ effects }) => (effects?.glow?.radius ?? 0) / INCH), cell: 'GlowSize' }],
  ['GlowColor', { value: (view) => {
    const found = shadowFor(view), glow = found?.effects?.glow;
    if (glow) return hex(rgbaIn(glow.color, found.theme, colored(view, 'Shadow')));
    if (found && !view.number('QuickStyleEffectsMatrix')) {
      const own = colored(view, 'Shadow');
      if (own) return hex(own);
    }
    return undefined;
  }, cell: 'GlowColor' }],
  ['GlowColorTrans', { value: effect(({ effects, theme }, view) => (effects?.glow ? 1 - rgbaIn(effects.glow.color, theme, colored(view, 'Shadow'))[3] : 0)), cell: 'GlowColorTrans' }],
  ['SoftEdgesSize', { value: effect(({ effects }) => (effects?.softEdge?.radius ?? 0) / INCH), cell: 'SoftEdgesSize' }],
  ['ReflectionBlur', { value: effect(({ effects }) => (effects?.reflection?.blur ?? 0) / INCH), cell: 'ReflectionBlur' }], ['ReflectionDist', { value: effect(({ effects }) => (effects?.reflection?.distance ?? 0) / INCH), cell: 'ReflectionDist' }],
  ['ReflectionSize', { value: effect(({ effects }) => effects?.reflection?.endAt ?? 0), cell: 'ReflectionSize' }], ['ReflectionTrans', { value: effect(({ effects }) => (effects?.reflection ? 1 - effects.reflection.startOpacity : 0)), cell: 'ReflectionTrans' }],
]);

// Visio writes both AccentColor2 and Accentcolor2, sometimes in the
// same document. Keep exact lookups on the common path.
const folded = new Map([...PROPERTIES].map(([name, value]) => [name.toLowerCase(), value]));

// ---- cells ----

// Which of them a cell stands for. Arrows and the like have their name from lines that connect.
const OF_CELL: ReadonlyMap<string, string> = new Map([
  ...[...PROPERTIES].flatMap(([name, { cell }]): [string, string][] => (cell ? [[cell, name]] : [])).reverse(),
  ['LineColor', 'LineColor'], ['FillForegnd', 'FillColor'], ['FillBkgnd', 'FillColor2'], ['ShdwForegnd', 'ShadowColor'], ['Character.Color', 'TextColor'],
]);

const rowless = ({ section, row, cell }: CellPlace): string => (section === undefined ? cell : section === 'Character' ? `${section}.${cell}` : `${section}.${row}.${cell}`);

// The value that the first of all styles has for a cell: that is how things look without a theme.
function ofFirstStyle(view: SheetView, place: CellPlace): Value | undefined {
  const style = view.page.common.styles.get('0'), row = place.section === 'Character' || place.section === 'Paragraph' ? '0' : place.row ?? '0'; // it has one row for all letters
  const rows = place.section && entryOf(style?.sections, place.section)?.rows;
  const source = rows && (entryOf(rows, row) ?? (place.section === 'FillGradient' || place.section === 'LineGradient' ? entryOf(rows, '0') : undefined));
  const cell = place.section === undefined ? entryOf(style?.cells, place.cell) : source ? entryOf(source.cells, place.cell) : undefined;
  return cell?.value === 'Themed' ? undefined : cell?.value;
}

// What a cell that follows the theme has from it.
export function themeValue(view: SheetView, place: CellPlace): Value | undefined {
  const name = OF_CELL.get(rowless(place));
  return (name === undefined ? undefined : PROPERTIES.get(name)!.value(view)) ?? ofFirstStyle(view, place);
}

const placeFrom = (cell: string): CellPlace => { const [section, row, name] = cell.split('.'); return row === undefined ? placeOf(cell) : name === undefined ? placeOf(row, section, '0') : placeOf(name, section, row); };

export function themeProperty({ view, place }: Place, name: string | undefined, usual?: () => Value): Value {
  if (name === undefined) {
    const value = themeValue(view, place);
    if (value === undefined) throw unknown();
    return value;
  }
  const property = PROPERTIES.get(name) ?? folded.get(name.toLowerCase()) ?? (/^[12]\d\d$/.test(name) ? { value: plainColor(Number(name)), plain: PROPERTIES.get(`VariantColor${Number(name) % 100 + 1}`)?.plain ?? '#000000' } : undefined);
  if (!property) throw unknown();
  const value = property.value(view) ?? (usual ? usual() : property.plain ?? (property.cell && ofFirstStyle(view, placeFrom(property.cell))));
  if (value === undefined) throw unknown();
  return value;
}


// The stops of a gradient that the theme gives, or undefined if it gives none.
export function themeStops(view: SheetView, kind: 'Fill' | 'Line'): GradientFill['stops'] | undefined {
  const found = kind === 'Fill' ? fillFor(view) : lineFor(view), fill = found && ('fill' in found ? found.fill : found.line.fill);
  return found && fill?.type === 'gradient' ? fill.stops.map(({ at, color }) => { const [red, green, blue, alpha] = rgbaIn(color, found.theme, found.color); return { at, color: { rgb: toHex([red, green, blue, 1]), ...(alpha < 1 && { changes: [['alpha', alpha]] as const }) } }; }) : undefined;
}
