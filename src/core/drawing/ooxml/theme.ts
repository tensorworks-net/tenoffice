// Themes: a:theme, the a:themeOverride that slides and charts may have, and the map from "text 1" and "background 1" to
// the theme's colors.
import type { Color, ThemeColorName } from '../../color.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../package/xml.ts';
import type { FontLooks } from '../../text/properties.ts';
import type { Fill } from '../model.ts';
import { OFFICE_THEME } from '../office-theme.ts';
import type { ColorMap, EffectStyle, Theme, ThemeFont, ThemeSlot } from '../theme.ts';
import { readColor, writeColor } from './color.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { readEffects, writeEffects } from './effects.ts';
import { leftover, withExtra } from './extra.ts';
import { readFill, writeFill } from './fill.ts';
import { readFace, writeFace } from './fonts.ts';
import { readLine, writeLine } from './line.ts';
import { readScene, writeScene } from './scene.ts';
import { defined } from './values.ts';

const SLOTS: readonly ThemeSlot[] = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
const FONT_NAMES = { latin: 'a:latin', eastAsian: 'a:ea', complex: 'a:cs' } as const, FONT_KEYS = ['latin', 'eastAsian', 'complex'] as const;

// What the theme lacks is taken from Office's own.
export function readTheme(element: XmlElement, context: ReadContext): Theme {
  const extra = leftover(element, context);
  return {
    ...OFFICE_THEME,
    ...readSchemes(child(element, 'a:themeElements') ?? element, context),
    name: attribute(element, 'name') ?? '',
    ...(extra && { extra }),
  };
}

// a:themeOverride, or whatever else holds a color, font or format scheme: what it has of them.
export function readSchemes(element: XmlElement, context: ReadContext): Partial<Theme> {
  const colors = child(element, 'a:clrScheme'), fonts = child(element, 'a:fontScheme'), formats = child(element, 'a:fmtScheme');
  return defined<Partial<Theme>>({
    ...(colors && {
      colorsName: attribute(colors, 'name') || undefined,
      colors: Object.fromEntries(SLOTS.map((slot) => [slot, readColor(child(colors, `a:${slot}`)) ?? OFFICE_THEME.colors[slot]])) as Record<ThemeSlot, Color>,
    }),
    ...(fonts && {
      fontsName: attribute(fonts, 'name') || undefined,
      major: readFont(child(fonts, 'a:majorFont'), context),
      minor: readFont(child(fonts, 'a:minorFont'), context),
    }),
    ...(formats && {
      formatsName: attribute(formats, 'name') || undefined,
      fills: readFills(child(formats, 'a:fillStyleLst'), context),
      lines: [...elements(child(formats, 'a:lnStyleLst'), 'a:ln')].map((line) => readLine(line, context)),
      effects: [...elements(child(formats, 'a:effectStyleLst'), 'a:effectStyle')].map((style) =>
        defined<EffectStyle>({ ...readEffects(style, context), scene3d: readScene(style) })),
      backgrounds: readFills(child(formats, 'a:bgFillStyleLst'), context),
    }),
  });
}

// One for one, for they are counted.
const readFills = (list: XmlElement | undefined, context: ReadContext): Fill[] =>
  [...elements(list)].map((fill) => readFill({ name: 'x', attributes: {}, children: [fill] }, context) ?? { type: 'none' });

function readFont(element: XmlElement | undefined, context: ReadContext): ThemeFont {
  const face = (name: string): string => attribute(child(element, name), 'typeface') ?? '';
  const looks = defined<FontLooks>(Object.fromEntries(FONT_KEYS.map((key) => [key, readFace(child(element, FONT_NAMES[key]), context)])));
  const scripts = [...elements(element, 'a:font')].map((font) => [attribute(font, 'script') ?? '', attribute(font, 'typeface') ?? ''] as const);
  return { latin: face(FONT_NAMES.latin), eastAsian: face(FONT_NAMES.eastAsian), complex: face(FONT_NAMES.complex), ...(scripts.length && { scripts: Object.fromEntries(scripts) }),
    ...(Object.keys(looks).length && { looks }) };
}

export const writeTheme = (theme: Theme, context: WriteContext): XmlElement =>
  withExtra(xml('a:theme', { name: theme.name }, xml('a:themeElements', null, writeSchemes(theme, context))), theme.extra, context);

export const writeThemeOverride = (theme: Partial<Theme>, context: WriteContext): XmlElement => xml('a:themeOverride', null, writeSchemes(theme, context));

function writeSchemes(theme: Partial<Theme>, context: WriteContext): (XmlElement | undefined)[] {
  const { colors, major, minor, fills, lines, effects, backgrounds, name = 'Office' } = theme;
  const formats = fills && lines && effects && backgrounds;
  return [
    colors && xml('a:clrScheme', { name: theme.colorsName ?? name }, SLOTS.map((slot) => xml(`a:${slot}`, null, writeColor(colors[slot])))),
    major && minor && xml('a:fontScheme', { name: theme.fontsName ?? name }, writeFont('a:majorFont', major), writeFont('a:minorFont', minor)),
    formats && xml('a:fmtScheme', { name: theme.formatsName ?? name },
      xml('a:fillStyleLst', null, fills.map((fill) => writeFill(fill, context))),
      xml('a:lnStyleLst', null, lines.map((line) => writeLine(line, 'a:ln', context))),
      xml('a:effectStyleLst', null, effects.map(({ scene3d, ...own }) => xml('a:effectStyle', null, writeEffects(own, context), writeScene(scene3d)))),
      xml('a:bgFillStyleLst', null, backgrounds.map((fill) => writeFill(fill, context)))),
  ];
}

const writeFont = (name: string, font: ThemeFont): XmlElement => xml(name, null,
  FONT_KEYS.map((key) => writeFace(FONT_NAMES[key], font[key], font.looks?.[key])),
  Object.entries(font.scripts ?? {}).map(([script, typeface]) => xml('a:font', { script, typeface })));

// ---- the color map ----

const MAPPED: readonly ThemeColorName[] = ['bg1', 'tx1', 'bg2', 'tx2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];

// p:clrMap or a:overrideClrMapping
export const readColorMap = (element: XmlElement): ColorMap => Object.fromEntries(MAPPED.flatMap((name) => {
  const slot = attribute(element, name) as ThemeSlot | undefined;
  return slot && SLOTS.includes(slot) ? [[name, slot]] : [];
}));

const USUAL: ColorMap = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
export const writeColorMap = (map: ColorMap, name: string): XmlElement =>
  xml(name, Object.fromEntries(MAPPED.map((color) => [color, map[color] ?? USUAL[color] ?? color])));
