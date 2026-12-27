// Colors in DrawingML: a:srgbClr, a:schemeClr and the others, with the changes that are made to them.
import { fromHsl, fromLight, resolveColor, toHex, type Color, type ColorChange, type ThemeColorName } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import { elements, xml, type XmlElement } from '../../package/xml.ts';
import { angle, fraction, localName, toAngle, toFraction } from './values.ts';

const THEME_COLORS: ReadonlySet<string> = new Set<ThemeColorName>([
  'dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink', 'tx1', 'bg1', 'tx2', 'bg2', 'phClr',
]);
const ANGLES: ReadonlySet<string> = new Set(['hue', 'hueOff']);
const WITHOUT_VALUE: ReadonlySet<string> = new Set(['comp', 'inv', 'gray', 'gamma', 'invGamma']);

// Beside a number of the old palette Excel writes the color as it is seen, and yet the changes that made it from the one of that
// number, from gamma to invGamma.
const OF_PALETTE = 'a14:legacySpreadsheetColorIndex';

type Base = (attributes: Readonly<Record<string, string>>) => Color | undefined;
const BASES: Readonly<Record<string, Base>> = {
  srgbClr: ({ val = '' }) => (/^[\da-f]{6}$/i.test(val) ? { rgb: val.toUpperCase() } : undefined),
  schemeClr: ({ val = '' }) => (THEME_COLORS.has(val) ? { theme: val as ThemeColorName } : undefined),
  sysClr: ({ val = 'windowText', lastClr }) => ({ system: val, rgb: lastClr?.toUpperCase() ?? (/^window$|light|face/i.test(val) ? 'FFFFFF' : '000000') }),
  prstClr: ({ val }) => (val ? { preset: val } : undefined),
  scrgbClr: ({ r, g, b }) => ({ rgb: toHex(fromLight([fraction(r) ?? 0, fraction(g) ?? 0, fraction(b) ?? 0])) }),
  hslClr: ({ hue, sat, lum }) => {
    const [r, g, b] = fromHsl([angle(hue) ?? 0, fraction(sat) ?? 0, fraction(lum) ?? 0]);
    return { rgb: toHex([r * 255, g * 255, b * 255, 1]) };
  },
};

// The color that is the parent's child, or undefined if it has none that can be read.
export function readColor(parent: XmlElement | undefined): Color | undefined {
  return readColors(parent)[0];
}

export function readColors(parent: XmlElement | undefined): Color[] {
  const colors: Color[] = [];
  for (const element of elements(parent)) {
    const base = entryOf(BASES, localName(element))?.(element.attributes);
    if (base) colors.push(element.children.length ? changed(base, element) : base);
  }
  return colors;
}

function changed(base: Color, element: XmlElement): Color {
  const all = elements(element).flatMap((change): ColorChange[] => {
    const name = localName(change), text = change.attributes['val'];
    const value = WITHOUT_VALUE.has(name) ? 0 : ANGLES.has(name) ? angle(text) : fraction(text);
    return value === undefined ? [] : [[name, value]];
  });
  const changes = OF_PALETTE in element.attributes ? all.slice(all.findIndex(([name]) => name === 'invGamma') + 1) : all;
  return changes.length ? { ...base, changes } : base;
}

export function writeColor(color: Color): XmlElement {
  const changes = (color.changes ?? []).flatMap(([name, value]) => {
    // SpreadsheetML's and Word's ways to say what lumMod and lumOff say here
    if (name === 'tintShade') return value < 0 ? luminance(1 + value, 0) : luminance(1 - value, value);
    if (name === 'themeTint') return luminance(value, 1 - value);
    if (name === 'themeShade') return luminance(value, 0);
    if (name === 'alpha') return [xml('a:alpha', { val: toFraction(Math.max(0, Math.min(1, value))) })];
    return [xml(`a:${name}`, WITHOUT_VALUE.has(name) ? null : { val: ANGLES.has(name) ? toAngle(value) : toFraction(value) })];
  });
  if ('system' in color) return xml('a:sysClr', { val: color.system, lastClr: color.rgb }, changes);
  if ('rgb' in color) return xml('a:srgbClr', { val: color.rgb }, changes);
  if ('theme' in color) return xml('a:schemeClr', { val: color.theme }, changes);
  if ('preset' in color) return xml('a:prstClr', { val: color.preset }, changes);
  // Neither a palette nor automatic colors exist here
  return 'indexed' in color ? xml('a:srgbClr', { val: toHex(resolveColor({ indexed: color.indexed })) }, changes) : xml('a:schemeClr', { val: 'tx1' }, changes);
}

const luminance = (scale: number, offset: number): XmlElement[] => [
  xml('a:lumMod', { val: toFraction(scale) }),
  ...(offset ? [xml('a:lumOff', { val: toFraction(offset) })] : []),
];
