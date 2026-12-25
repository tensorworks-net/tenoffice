// The old formats know no themes: what a shape has from its style is laid into it before it is written.
import { resolveColor, toHex, type Color, type ColorContext, type ThemeColorName } from '../../color.ts';
import type { Drawing, ShapeLook } from '../../drawing/model.ts';
import { overStyle, themeFill } from '../../drawing/paint/look.ts';
import type { Theme } from '../../drawing/theme.ts';

type SchemeColor = Color & { readonly theme: ThemeColorName };

// The same with other colors in the place of those that a theme gives. Diagrams stay: their colors are in files of their own, and
// a diagram that is not what these say counts as edited.
function replaced<T>(value: T, by: (color: SchemeColor) => Color): T {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return value.map((each: unknown) => replaced(each, by)) as T;
  if ('type' in value && value.type === 'diagram') return value;
  if ('theme' in value && typeof value.theme === 'string') return by(value as unknown as SchemeColor) as T;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, replaced(each, by)])) as T;
}

const OPEN = 'phClr';                      // the theme leaves open which it is

export const withColor = <T>(value: T, color: Color | undefined): T => (!color ? value : replaced(value, (own) => {
  const changes = [...(color.changes ?? []), ...(own.changes ?? [])];
  return own.theme !== OPEN ? own : { ...color, ...(changes.length && { changes }) };
}));

// With all in it that the theme says, for a file that has none. The style stays for those who change the shape. Charts take
// colors and fonts from the theme that they do not mention, so they get it as their own.
export function withoutTheme(drawing: Drawing, theme: Theme, colors: ColorContext): Drawing {
  const plain = (one: Drawing): Drawing => {
    if (one.type === 'group') return { ...one, children: one.children.map(plain) };
    if (one.type === 'chart') return { ...one, chart: { ...one.chart, theme: { ...theme, ...one.chart.theme }, ...((one.chart.colorMap ?? colors.map) && { colorMap: one.chart.colorMap ?? colors.map }) } };
    return one.type === 'shape' || one.type === 'picture' ? { ...withoutStyle(one, theme), ...(one.style && { style: one.style }) } : one;
  };
  return replaced(plain(drawing), (own) => {
    const rgba = resolveColor(own, colors);
    return own.theme === OPEN ? own : { rgb: toHex(rgba), ...(rgba[3] < 1 && { changes: [['alpha', rgba[3]]] }) };
  });
}

export function withoutStyle<D extends Drawing>(drawing: D, theme: Theme): D {
  if (drawing.type !== 'shape' && drawing.type !== 'picture') return drawing;
  const { style, fill, line, effects } = drawing satisfies ShapeLook;
  if (!style) return drawing;
  const { style: _, ...rest } = drawing;
  const styleFill = overStyle(fill, style.fill && withColor(themeFill(style.fill, { theme }), style.fill.color));
  const styleLine = style.line && withColor(theme.lines[style.line.index - 1], style.line.color), whole = styleLine || line ? { ...styleLine, ...line } : undefined;
  const styleEffects = effects ?? (style.effect && withColor(theme.effects[style.effect.index - 1], style.effect.color));
  return { ...rest, ...(styleFill && { fill: styleFill }), ...(whole && { line: whole }), ...(styleEffects && { effects: styleEffects }) } as unknown as D;
}
