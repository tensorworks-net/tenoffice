// The old formats know no themes: what a shape has from its style is laid into it before it is written.
import type { Color } from '../../color.ts';
import type { Drawing, ShapeLook } from '../../drawing/model.ts';
import { themeFill } from '../../drawing/paint/look.ts';
import type { Theme } from '../../drawing/theme.ts';

// The same with `color` wherever the theme leaves open which it is ('phClr').
export function withColor<T>(value: T, color: Color | undefined): T {
  if (!color || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((each: unknown) => withColor(each, color)) as T;
  if ('theme' in value && value.theme === 'phClr') {
    const changes = [...(color.changes ?? []), ...('changes' in value && Array.isArray(value.changes) ? value.changes : [])];
    return { ...color, ...(changes.length && { changes }) } as T;
  }
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, withColor(each, color)])) as T;
}

export function withoutStyle<D extends Drawing>(drawing: D, theme: Theme): D {
  if (drawing.type !== 'shape' && drawing.type !== 'picture') return drawing;
  const { style, fill, line, effects } = drawing satisfies ShapeLook;
  if (!style) return drawing;
  const { style: _, ...rest } = drawing;
  const styleFill = fill ?? (style.fill && withColor(themeFill(style.fill, { theme }), style.fill.color));
  const styleLine = style.line && withColor(theme.lines[style.line.index - 1], style.line.color), whole = styleLine || line ? { ...styleLine, ...line } : undefined;
  const styleEffects = effects ?? (style.effect && withColor(theme.effects[style.effect.index - 1], style.effect.color));
  return { ...rest, ...(styleFill && { fill: styleFill }), ...(whole && { line: whole }), ...(styleEffects && { effects: styleEffects }) } as unknown as D;
}
