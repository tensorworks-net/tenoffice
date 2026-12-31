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

export const SCHEMES = ['ColorSchemeIndex', 'EffectSchemeIndex', 'ConnectorSchemeIndex', 'FontSchemeIndex', 'ThemeIndex'] as const;
export type Scheme = typeof SCHEMES[number];

export interface VisioTheme {
  readonly name: string;
  readonly index: number;                  // the primary theme
  readonly schemes: Readonly<Record<Scheme, number>>;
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
  readonly patterns: readonly (number | undefined)[];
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

function formatsOf(theme: Theme, looks: XmlElement | undefined, letters: XmlElement | undefined, fills?: XmlElement): Formats {
  return {
    fills: theme.fills, lines: theme.lines, effects: theme.effects,
    patterns: elements(fills, 'vist:fillProps').map((one) => attribute(one, 'pattern') === undefined ? undefined : whole(one, 'pattern')),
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
  // MS-VSDX 2.2.7.4.2. A single part can supply the colors of one
  // theme, the effects of a second and the connector styles of a third.
  const schemeIn = (name: string, usual: number) => whole(elements(child(child(all, name), 'a:extLst'), 'a:ext')
    .map((one) => child(one, 'vist:schemeID')).find(Boolean), 'schemeEnum', usual);
  const schemeOf = (name: string, usual: number) => whole(child(extensions.get(name), 'vist:schemeID'), 'schemeEnum', usual);
  const index = schemeOf('vist:themeScheme', schemeIn('a:clrScheme', -1));
  return {
    name: theme.name, index,
    schemes: {
      ThemeIndex: index, ColorSchemeIndex: schemeIn('a:clrScheme', index), FontSchemeIndex: schemeIn('a:fontScheme', index),
      EffectSchemeIndex: schemeOf('vist:fmtSchemeEx', index), ConnectorSchemeIndex: schemeOf('vist:fmtConnectorSchemeEx', index),
    },
    colors: theme.colors, font: theme.minor,
    background: `#${background ? toHex(resolveColor(background, { theme: theme.colors, clipChanges: true })) : 'FFFFFF'}`,
    variants: elements(extensions.get('vist:variationClrSchemeLst'), 'vist:variationClrScheme').map((one, at) => ({
      colors: elements(one).map((color) => readColor(color) ?? { rgb: '000000' }), isMonotone: ['1', 'true'].includes(attribute(one, 'monotone') ?? ''), embellishment: whole(styles[at], 'embellishment'),
      styles: elements(styles[at], 'vist:varStyle').map((style) => ({ fill: whole(style, 'fillIdx'), line: whole(style, 'lineIdx'), effect: whole(style, 'effectIdx'), font: whole(style, 'fontIdx') })),
    })),
    shapes: formatsOf(theme, child(looks, 'vist:fmtSchemeLineStyles'), child(letters, 'vist:fontStyles'), extensions.get('vist:fillStyles')),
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

// Looking up all five components for every stroke, gradient stop and text
// run would otherwise scan the theme parts over and over again.
const available = new WeakMap<readonly ThemePart[], ReadonlyMap<Scheme, ReadonlyMap<number, VisioTheme>>>();
export function schemeFrom(parts: readonly ThemePart[], scheme: Scheme, index: number): VisioTheme | undefined {
  if (index < 0) return parts[0] && themeOf(parts[0]);
  let catalog = available.get(parts);
  if (!catalog) {
    const all = new Map(SCHEMES.map((name) => [name, new Map<number, VisioTheme>()]));
    for (const part of parts) {
      const theme = themeOf(part);
      if (!theme) continue;
      for (const [name, choices] of all) {
        // A later part can replace an earlier scheme under the same ID.
        choices.set(theme.schemes[name], theme);
      }
    }
    available.set(parts, catalog = all);
  }
  return catalog.get(scheme)?.get(index) ?? catalog.get('ThemeIndex')?.get(index);
}

export const rgbaIn = (color: Color, { colors }: VisioTheme, placeholder?: Rgba): Rgba => resolveColor(color, { theme: colors, clipChanges: true, ...(placeholder && { placeholder }) });
