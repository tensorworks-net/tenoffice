// How text looks in the words of CSS: the way back from look.ts. What is written of an element is only what is different
// from what it takes over from around it.
import { resolveColor, toHex, type Color, type ColorContext } from '../../core/color.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { cssString } from '../../core/html/write.ts';
import type { TextStyle } from '../../core/text/layout.ts';
import type { BorderLine, CharacterProps, LineSpacing, ParagraphProps, Spacing, UnderlineStyle } from '../../core/text/properties.ts';
import type { TableBorders } from '../model.ts';
import type { ResolvedRun } from '../resolve/index.ts';
import { shadingColor } from '../resolve/index.ts';

export type Css = Readonly<Record<string, string>>;

export const points = (value: number): string => { const rounded = Math.round(value * 100) / 100; return rounded === 0 ? '0' : `${rounded}pt`; };
export const colorText = (color: Color, colors: ColorContext): string => `#${toHex(resolveColor(color, colors)).toLowerCase()}`;
const known = (color: Color | undefined): color is Color => color !== undefined && !('auto' in color);

// 'margin:0 12pt'
export const written = (css: Css): string => Object.entries(css).map(([name, value]) => `${name}:${value}`).join(';');

// What is said where it applies: text takes all of this over from around it, and so has to take back what is not its own.
export const USUAL_TEXT: Css = { 'font-weight': 'normal', 'font-style': 'normal', color: '#000000', 'letter-spacing': 'normal', 'text-transform': 'none', 'font-variant': 'normal' };
const USUAL: Css = { ...USUAL_TEXT, 'text-align': 'start', 'text-indent': '0', 'line-height': 'normal', direction: 'ltr', 'white-space': 'normal' };
export function different(css: Css, around: Css, usual = USUAL): Css {
  const result: Record<string, string> = {};
  for (const name in css) if (entryOf(css, name) !== (entryOf(around, name) ?? entryOf(USUAL, name))) setEntry(result, name, entryOf(css, name)!);
  for (const name in around) if (entryOf(css, name) === undefined && entryOf(usual, name) !== undefined && entryOf(around, name) !== entryOf(usual, name)) setEntry(result, name, entryOf(usual, name)!);
  return result;
}

// Browsers have a font and size of their own for code, so what it has is always said.
export const fontOfCode = (css: Css): Css => Object.fromEntries(['font-family', 'font-size'].flatMap((name) => (entryOf(css, name) === undefined ? [] : [[name, entryOf(css, name)!]])));

// ---- characters ----

const GENERIC: Readonly<Record<string, string>> = { serif: 'serif', sans: 'sans-serif', mono: 'monospace' };
const kindOf = (font: string): string => (/mono|courier|consol|menlo|code|typewriter/i.test(font) ? GENERIC['mono']! : /times|georgia|garamond|cambria|roman|book|palatino|serif(?<!sans.?serif)|song|sun|ming|mincho|batang/i.test(font) ? GENERIC['serif']! : GENERIC['sans']!);
const quoted = (font: string): string => (/^[a-z][a-z-]*(?: [a-z][a-z-]*)*$/i.test(font) ? font : cssString(font));
const EAST_ASIAN = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

export function fontText({ font, complex, rtl }: TextStyle, text = ''): string {
  const latin = (complex || rtl) && font.complex ? font.complex : font.latin, eastAsian = EAST_ASIAN.test(text) && font.eastAsian && font.eastAsian !== latin ? [font.eastAsian] : [];
  return [...new Set([latin, ...eastAsian])].map(quoted).concat(kindOf(latin)).join(',');
}

// What text takes over from around it. Lines, places and backgrounds are for text.ts, which has elements for some.
export function characterCss({ props, style }: ResolvedRun, colors: ColorContext, text?: string): Css {
  const isComplex = style.complex || style.rtl;
  return {
    'font-family': fontText(style, text), 'font-size': points(isComplex ? style.sizeComplex ?? style.size : style.size),
    ...((isComplex ? style.boldComplex ?? style.bold : style.bold) && { 'font-weight': 'bold' }), ...((isComplex ? style.italicComplex ?? style.italic : style.italic) && { 'font-style': 'italic' }),
    ...(known(props.color) && { color: colorText(props.color, colors) }), ...(style.spacing && { 'letter-spacing': points(style.spacing) }),
    ...(style.caps === 'all' && { 'text-transform': 'uppercase' }), ...(style.caps === 'small' && { 'font-variant': 'small-caps' }),
  };
}

const LINES: Partial<Readonly<Record<UnderlineStyle, string>>> = {
  double: 'double', wavyDouble: 'wavy', wave: 'wavy', wavyHeavy: 'wavy', dotted: 'dotted', dottedHeavy: 'dotted', dash: 'dashed', dashedHeavy: 'dashed', dashLong: 'dashed', dashLongHeavy: 'dashed', dotDash: 'dashed', dashDotHeavy: 'dashed',
  dotDotDash: 'dashed', dashDotDotHeavy: 'dashed',
};
// What an underline has beyond that it is there.
export function underlineCss({ underline = 'none', underlineColor }: CharacterProps, colors: ColorContext): Css {
  return { ...(LINES[underline] && { 'text-decoration-style': LINES[underline] }), ...(known(underlineColor) && { 'text-decoration-color': colorText(underlineColor, colors) }) };
}

export function behindCss({ highlight, shading, border, raise, script }: CharacterProps, colors: ColorContext): Css {
  const fill = known(highlight) ? `#${toHex(resolveColor(highlight, colors)).toLowerCase()}` : undefined, painted = fill === undefined ? shadingColor(shading, colors) : undefined, line = border && lineText(border, colors);
  return {
    ...((fill !== undefined || painted) && { 'background-color': fill ?? `#${toHex(painted!).toLowerCase()}` }), ...(line && line !== 'none' && { border: line }), ...(raise && (!script || script === 'normal') && { 'vertical-align': points(raise) }),
  };
}

// ---- borders ----

const LINE_STYLES: Readonly<Record<string, string>> = {
  none: 'none', nil: 'none', double: 'double', triple: 'double', dotted: 'dotted', dashed: 'dashed', dashSmallGap: 'dashed', dotDash: 'dashed', dotDotDash: 'dashed', dashDotStroked: 'dashed', threeDEmboss: 'ridge', threeDEngrave: 'groove', inset: 'inset',
  outset: 'outset',
};
export function lineText({ style, width, color }: BorderLine, colors: ColorContext): string {
  const kind = entryOf(LINE_STYLES, style) ?? (/gap$/i.test(style) || style === 'doubleWave' ? 'double' : 'solid');
  // Lines thinner than a pixel are not drawn by every program, and double ones need room for two.
  return kind === 'none' ? 'none' : `${points(Math.max(kind === 'double' ? 2.25 : 0.5, width))} ${kind} ${known(color) ? colorText(color, colors) : '#000000'}`;
}

// The shortest way to say something of four sides.
export function sides(name: string, [top, right, bottom, left]: readonly [string | undefined, string | undefined, string | undefined, string | undefined], usual?: string): Css {
  const named = { [`${name}-top`]: top, [`${name}-right`]: right, [`${name}-bottom`]: bottom, [`${name}-left`]: left }, said = Object.entries(named).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== usual);
  if (said.length === 4 && new Set(said.map(([, value]) => value)).size === 1) return { [name]: top! };
  if (said.length < 3 || name === 'border') return Object.fromEntries(said);
  const [t, r, b, l] = [top, right, bottom, left].map((value) => value ?? usual ?? '0');
  return { [name]: l === r ? (t === b ? (t === r ? t! : `${t} ${r}`) : `${t} ${r} ${b}`) : `${t} ${r} ${b} ${l}` };
}

export function cellBorders({ top, bottom, start, end }: TableBorders, isRtl: boolean, colors: ColorContext): Css {
  const text = (line: BorderLine | undefined): string | undefined => (line && line.style !== 'none' && line.style !== 'nil' ? lineText(line, colors) : undefined);
  return sides('border', [text(top), text(isRtl ? start : end), text(bottom), text(isRtl ? end : start)]);
}

// ---- paragraphs ----

const LINE = 1.2; // see look.ts
export function lineSpacingCss(spacing: LineSpacing | undefined): Css {
  if (!spacing || ('multiple' in spacing && spacing.multiple === 1)) return {};
  if ('multiple' in spacing) return { 'line-height': String(Math.round(spacing.multiple * LINE * 1000) / 1000) };
  return 'atLeast' in spacing ? { 'line-height': points(spacing.atLeast) } : { 'line-height': points(spacing.exactly), 'mso-line-height-rule': 'exactly' };
}

export function alignCss({ align = 'start', rtl = false }: ParagraphProps): Css {
  if (align === 'start' || align === (rtl ? 'right' : 'left')) return {};
  return { 'text-align': align === 'center' ? 'center' : align === 'end' || align === 'left' || align === 'right' ? (rtl ? 'left' : 'right') : 'justify' };
}

export const inheritedCss = (props: ParagraphProps): Css => ({
  ...alignCss(props), ...lineSpacingCss(props.lineSpacing), ...(props.rtl && { direction: 'rtl' }), ...(props.indentFirst && { 'text-indent': points(props.indentFirst) }),
});

const LINES_HIGH = 12;
export const spaceOf = (space: Spacing | undefined): number | 'auto' => (space === undefined ? 0 : typeof space === 'object' ? space.lines * LINES_HIGH : space);
