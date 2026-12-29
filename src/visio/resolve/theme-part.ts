// Themes as Visio has them: those of Office, with more in their extensions. There are colors of a background and of four
// variants, formats for connectors beside those for all other shapes, and what lines and letters look like in each format.
import { resolveColor, toHex, type Color, type Rgba } from '../../core/color.ts';
import type { ReadContext } from '../../core/drawing/ooxml/context.ts';
import { readColor } from '../../core/drawing/ooxml/color.ts';
import { readTheme } from '../../core/drawing/ooxml/theme.ts';
import type { EffectStyle, Theme } from '../../core/drawing/theme.ts';
import type { Fill, Line } from '../../core/drawing/model.ts';
import { DamagedError } from '../../core/error.ts';
import { attribute, child, elements, parseXml, type XmlElement } from '../../core/package/xml.ts';
import type { ThemePart } from '../model.ts';

export interface VisioTheme {
  readonly name: string;
  readonly index: number;                  // what cells call it
  readonly colors: Theme['colors'];
  readonly font: { readonly latin: string; readonly eastAsian: string; readonly complex: string };
  readonly background: string;
  readonly variants: readonly { readonly colors: readonly Color[]; readonly styles: readonly VariantStyle[]; readonly isMonotone: boolean; readonly embellishment: number }[];
  readonly shapes: Formats;
  readonly connectors: Formats;
}

// Which of the formats a variant means by its first to fourth style.
export interface VariantStyle { readonly fill: number; readonly line: number; readonly effect: number; readonly font: number }

export interface Formats {
  readonly fills: readonly Fill[];
  readonly lines: readonly Line[];
  readonly effects: readonly EffectStyle[];
  readonly ends: readonly LineLook[];      // with one more in front, for no format
  readonly letters: readonly { readonly style: number; readonly color?: Color }[];
}

export interface LineLook { readonly rounding: number; readonly begin: number; readonly beginSize: number; readonly end: number; readonly endSize: number; readonly pattern?: number }

const EMU = 914_400;
const whole = (element: XmlElement | undefined, name: string, usual = 0): number => { const value = Number(attribute(element, name) ?? usual); return Number.isFinite(value) ? value : usual; };

// A theme's pictures are not read: Visio's cells have no place for them. So what it leads to is not there.
const NOTHING: Pick<ReadContext, 'package' | 'source' | 'media'> = { package: { relationship: () => undefined } as unknown as ReadContext['package'], source: '', media: { read: () => undefined } as unknown as ReadContext['media'] };

function formatsOf(theme: Theme, looks: XmlElement | undefined, letters: XmlElement | undefined): Formats {
  return {
    fills: theme.fills, lines: theme.lines, effects: theme.effects,
    ends: elements(looks, 'vist:lineStyle').map((style): LineLook => {
      const line = child(style, 'vist:lineEx'), pattern = attribute(line, 'pattern');
      return { rounding: whole(line, 'rndg') / EMU, begin: whole(line, 'start'), beginSize: whole(line, 'startSize', 2), end: whole(line, 'end'), endSize: whole(line, 'endSize', 2), ...(pattern !== undefined && { pattern: Number(pattern) }) };
    }),
    letters: elements(letters, 'vist:fontProps').map((one) => { const color = readColor(child(one, 'vist:color')); return { style: whole(one, 'style'), ...(color && { color }) }; }),
  };
}

function read({ xml }: ThemePart): VisioTheme | undefined {
  let root: XmlElement;
  try {
    root = parseXml(xml);
  } catch (error) {
    if (error instanceof DamagedError) return undefined;
    throw error;
  }
  const all = child(root, 'a:themeElements'), schemes = child(all, 'a:clrScheme'), theme = readTheme(root, NOTHING as ReadContext);
  // Each extension is an element in an a:ext, wherever that is
  const extensions = new Map([...elements(child(all, 'a:extLst'), 'a:ext'), ...elements(child(schemes, 'a:extLst'), 'a:ext')].flatMap((one) => elements(one)).map((one) => [one.name, one] as const));
  const looks = extensions.get('vist:lineStyles'), letters = extensions.get('vist:fontStylesGroup'), connectors = extensions.get('vist:fmtConnectorScheme');
  const styles = elements(extensions.get('vist:variationStyleSchemeLst'), 'vist:variationStyleScheme');
  const background = readColor(extensions.get('vist:bkgnd'));
  return {
    name: theme.name, index: whole(elements(child(schemes, 'a:extLst'), 'a:ext').map((one) => child(one, 'vist:schemeID')).find(Boolean), 'schemeEnum', -1),
    colors: theme.colors, font: theme.minor,
    background: `#${background ? toHex(resolveColor(background, { theme: theme.colors })) : 'FFFFFF'}`,
    variants: elements(extensions.get('vist:variationClrSchemeLst'), 'vist:variationClrScheme').map((one, at) => ({
      colors: elements(one).map((color) => readColor(color) ?? { rgb: '000000' }), isMonotone: ['1', 'true'].includes(attribute(one, 'monotone') ?? ''), embellishment: whole(styles[at], 'embellishment'),
      styles: elements(styles[at], 'vist:varStyle').map((style) => ({ fill: whole(style, 'fillIdx'), line: whole(style, 'lineIdx'), effect: whole(style, 'effectIdx'), font: whole(style, 'fontIdx') })),
    })),
    shapes: formatsOf(theme, child(looks, 'vist:fmtSchemeLineStyles'), child(letters, 'vist:fontStyles')),
    connectors: formatsOf(connectors ? readTheme({ name: 'a:theme', attributes: {}, children: [{ ...connectors, name: 'a:fmtScheme' }] }, NOTHING as ReadContext) : theme,
      child(looks, 'vist:fmtConnectorSchemeLineStyles'), child(letters, 'vist:connectorFontStyles')),
  };
}

const known = new WeakMap<ThemePart, VisioTheme | { readonly missing: true }>();
export function themeOf(part: ThemePart): VisioTheme | undefined {
  let theme = known.get(part);
  if (!theme) known.set(part, theme = read(part) ?? { missing: true });
  return 'missing' in theme ? undefined : theme;
}

export const rgbaIn = (color: Color, { colors }: VisioTheme, placeholder?: Rgba): Rgba => resolveColor(color, { theme: colors, ...(placeholder && { placeholder }) });
