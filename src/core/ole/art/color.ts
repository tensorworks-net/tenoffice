// Colors of the binary drawings (OfficeArtCOLORREF, MS-ODRAW 2.2.2): an RGB value, or a number in the application's
// color scheme, of a system color, or of another color of the same shape; the last two can be changed by a parameter.
import type { Color, ColorChange } from '../../color.ts';
import { SYSTEM_COLORS } from '../../color-names.ts';
import { entryOf } from '../../entries.ts';
import type { ArtProps } from './properties.ts';

export type SchemeColor = (index: number) => Color | undefined;

const PALETTE = 1, SCHEME = 8, SYSTEM = 16, NONE = 0xff;

const SYSTEM_NAMES: readonly (string | undefined)[] = ['scrollBar', 'background', 'activeCaption', 'inactiveCaption', 'menu', 'window', 'windowFrame', 'menuText',
  'windowText', 'captionText', 'activeBorder', 'inactiveBorder', 'appWorkspace', 'highlight', 'highlightText', 'btnFace', 'btnShadow', 'grayText', 'btnText',
  'inactiveCaptionText', 'btnHighlight', '3dDkShadow', '3dLight', 'infoText', 'infoBk', undefined, 'hotLight', 'gradientActiveCaption', 'gradientInactiveCaption',
  'menuHighlight', 'menuBar'];

type ColorName = 'fillColor' | 'fillBackColor' | 'lineColor' | 'lineBackColor' | 'shadowColor' | 'shadowHighlight' | 'pictureRecolor' | 'pictureTransparent' | 'c3DExtrusionColor';

// What the numbers from 0xF0 mean: other colors of the shape.
const OF_SHAPE: readonly ((props: ArtProps) => ColorName)[] = [
  () => 'fillColor', ({ fLine }) => (fLine === false ? 'fillColor' : 'lineColor'), () => 'lineColor', () => 'shadowColor', () => 'fillColor',
  () => 'fillBackColor', () => 'lineBackColor', ({ fFilled }) => (fFilled === false ? 'lineColor' : 'fillColor'),
];
const DEFAULTS: Readonly<Record<ColorName, number>> = {
  fillColor: 0xffffff, fillBackColor: 0xffffff, lineColor: 0, lineBackColor: 0xffffff, shadowColor: 0x808080, shadowHighlight: 0xcbcbcb,
  pictureRecolor: 0xffffff, pictureTransparent: 0xffffff, c3DExtrusionColor: 0x10f0,
};

// Between gamma and invGamma changes are of the values as they are written, which is how these were meant.
const plainly = (...changes: readonly ColorChange[]): ColorChange[] => [['gamma', 0], ...changes, ['invGamma', 0]];
const gray = (by: number): ColorChange[] => plainly(['redOff', by], ['greenOff', by], ['blueOff', by]);
const MODIFIERS: Readonly<Record<number, (by: number) => readonly ColorChange[]>> = {
  1: (by) => plainly(['shade', by]),
  2: (by) => plainly(['tint', by]),
  3: gray,
  4: (by) => gray(-by),
  5: (by) => [...plainly(['inv', 0]), ...gray(by - 1)],
};
const INVERT = 0x2000, INVERT_HIGH = 0x4000, GRAY = 0x8000;

export function readColor(value: number, scheme: SchemeColor, props: ArtProps = {}, depth = 0): Color | undefined {
  const flags = value >>> 24, [red, green, blue] = [value & 255, (value >> 8) & 255, (value >> 16) & 255];
  if (flags === NONE) return undefined;
  if (flags & SCHEME) return scheme(red);
  if (flags & PALETTE) return scheme(value & 0xffff);
  if (!(flags & SYSTEM)) return { rgb: hex(red) + hex(green) + hex(blue) };
  let base: Color | undefined;
  if (red >= 0xf0) {
    const name = OF_SHAPE[red - 0xf0]?.(props);
    base = name && depth < 4 ? colorOf(name, props, scheme, depth + 1) : { rgb: '000000' };
  } else {
    const system = SYSTEM_NAMES[red] ?? 'windowText';
    base = { system, rgb: entryOf(SYSTEM_COLORS, system.toLowerCase()) ?? '000000' };
  }
  const how = value & 0xff00;
  const changes = [
    ...(how & GRAY ? [['gray', 0] as const] : []), ...(MODIFIERS[(how >> 8) & 15]?.(blue / 255) ?? []),
    ...(how & (INVERT | INVERT_HIGH) ? plainly(['inv', 0]) : []),
  ];
  return base && withChanges(base, changes);
}

// The color a shape has under a name. The newer properties beside it tell which color of the theme it was made from.
export function colorOf(name: ColorName, props: ArtProps, scheme: SchemeColor, depth = 0): Color {
  const base = props[`${name}Ext`], change = props[`${name}ExtMod`] ?? 0;
  const themed = base === undefined ? undefined : readColor(base, scheme, props, depth);
  if (themed && !('rgb' in themed)) return withChanges(themed, MODIFIERS[(change >> 8) & 3]?.(((change >> 16) & 255) / 255) ?? []);
  return readColor(props[name] ?? DEFAULTS[name], scheme, props, depth) ?? { rgb: '000000' };
}

const withChanges = (color: Color, changes: readonly ColorChange[]): Color =>
  (changes.length ? { ...color, changes: [...(color.changes ?? []), ...changes] } : color);

export const withOpacity = (color: Color, opacity: number | undefined): Color =>
  (opacity === undefined || opacity >= 1 ? color : withChanges(color, [['alpha', Math.max(0, Math.round(opacity * 1000) / 1000)]]));

const hex = (value: number): string => value.toString(16).toUpperCase().padStart(2, '0');

// ---- writing ----

// `scheme` gives the number of a theme color that has no changes, if the application can write one.
export function writeColor([red, green, blue]: readonly number[], schemeIndex?: number): number {
  return schemeIndex === undefined ? Math.round(red ?? 0) | (Math.round(green ?? 0) << 8) | (Math.round(blue ?? 0) << 16) : 0x08000000 | schemeIndex;
}
