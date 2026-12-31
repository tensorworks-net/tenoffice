// What CSS says about how text looks, in the words of our model. Only what the page says itself is here; what goes without
// saying is not. Properties that begin with `mso-` are Word's own, for what CSS has no words for.
import { resolveColor, toHex, WHITE, type Color, type Rgba } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { split, wordsOf } from '../../core/html/css.ts';
import type { Style } from '../../core/html/style.ts';
import { cssColor, cssFonts, cssLength, cssPercent, isTransparent, unquote } from '../../core/html/values.ts';
import { languageId, languageTag } from '../../core/text/languages.ts';
import type { Alignment, BorderLine, CharacterProps, LineSpacing, ParagraphProps, Shading, Spacing, TabStop, UnderlineStyle } from '../../core/text/properties.ts';

export type Mutable<T> = { -readonly [K in keyof T]: T[K] };

// ---- colors ----

// Nothing on a page of ours can be seen through: what is, is mixed with the white behind it.
export function colorOf(text: string | undefined): Color | undefined {
  const color = cssColor(text);
  if (!color?.changes) return color;
  const [red, green, blue, alpha] = resolveColor(color), mix = (part: number, i: number): number => part * alpha + WHITE[i]! * (1 - alpha);
  return { rgb: toHex([red, green, blue].map(mix).concat(1) as unknown as Rgba) };
}
export const isWhite = (color: Color): boolean => 'rgb' in color && color.rgb === 'FFFFFF';

// A color behind text. White is what is there anyway, unless there is another around it.
export function shadingOf(own: Style, around?: Shading): Shading | undefined {
  const text = own['background-color'];
  if (text === undefined || isTransparent(text)) return undefined;
  const fill = colorOf(text);
  return fill && !('auto' in fill) && (around || !isWhite(fill)) ? { fill } : undefined;
}
// Of things in each other, the innermost first: what the first that says anything says, white too.
export const groundOf = (...owns: readonly Style[]): Shading | undefined => {
  for (const own of owns) { const found = shadingOf(own, {}); if (found) return found; }
  return undefined;
};

// Those that Word has pens for.
const PENS = new Set(['FFFF00', '00FF00', '00FFFF', 'FF00FF', '0000FF', 'FF0000', '000080', '008080', '008000', '800080', '800000', '808000', '808080', 'C0C0C0', '000000']);

// ---- characters ----

const LINES: Readonly<Record<string, UnderlineStyle>> = { double: 'double', dotted: 'dotted', dashed: 'dash', wavy: 'wave' };
const MSO_LINES: Readonly<Record<string, UnderlineStyle>> = {
  words: 'words', thick: 'thick', dash: 'dash', 'long-dash': 'dashLong', 'dot-dash': 'dotDash', 'dot-dot-dash': 'dotDotDash', wave: 'wave', 'dotted-heavy': 'dottedHeavy',
  'dash-heavy': 'dashedHeavy', 'long-dash-heavy': 'dashLongHeavy', 'dot-dash-heavy': 'dashDotHeavy', 'dot-dot-dash-heavy': 'dashDotDotHeavy', 'wave-heavy': 'wavyHeavy', 'wave-double': 'wavyDouble',
};
const CAPS: Readonly<Record<string, CharacterProps['caps']>> = { 'small-caps': 'small', 'all-small-caps': 'small', uppercase: 'all' };
const SYSTEM_FONTS = /^(?:-apple-system|blinkmacsystemfont|system-ui|ui-\S+)$/i, COMPLEX = /^(?:ar|dv|fa|he|ks|ku|ps|sd|syr|ug|ur|yi|th|lo|km|my|hi|bn|gu|kn|ml|mr|ne|or|pa|sa|ta|te|si|bo)\b/i, EAST_ASIAN = /^(?:zh|ja|ko)\b/i;

// The first that is a font: those of the system come first in many pages, but have no name.
export function fontOf(text: string | undefined): string | undefined {
  if (text === undefined || /^(?:inherit|initial|unset)$/i.test(text)) return undefined;
  const named = split(text, ',').map((part) => part.trim()).filter((part) => part && !SYSTEM_FONTS.test(part));
  return cssFonts(named[0] ?? text)[0];
}

const isBold = (weight: string): boolean => /^bold(?:er)?$/i.test(weight) || Number(weight) >= 600;
const isSlanted = (style: string): boolean => /^(?:italic|oblique)/i.test(style);

// What one element says about its text and all within it, over `around`, what those around it have said.
export function characterOf(own: Style, size: number, around: CharacterProps): CharacterProps {
  const props: Mutable<CharacterProps> = {}, has = (name: string): string | undefined => entryOf(own, name);

  // Word also says which of its theme's fonts these are, but not what that theme is.
  const latin = fontOf(has('font-family')), eastAsian = fontOf(has('mso-fareast-font-family')), complex = fontOf(has('mso-bidi-font-family'));
  if (latin ?? eastAsian ?? complex) {
    const symbol = has('mso-char-type') === 'symbol' ? fontOf(has('mso-symbol-font-family')) : undefined;
    const bidi = complex ?? latin;
    props.font = {
      ...around.font, ...(latin !== undefined && { latin, other: latin }), ...(eastAsian !== undefined && { eastAsian }), ...(bidi !== undefined && { complex: bidi }), ...(symbol !== undefined && { symbol }),
    };
  }
  if (has('font-size') !== undefined && size > 0) {
    props.size = Math.round(size * 2) / 2 || 0.5;
    props.sizeComplex = cssLength(has('mso-bidi-font-size')) ?? props.size;
  }
  const weight = has('font-weight'), slant = has('font-style');
  if (weight !== undefined) { props.bold = isBold(weight); props.boldComplex = isBold(has('mso-bidi-font-weight') ?? weight); }
  if (slant !== undefined) { props.italic = isSlanted(slant); props.italicComplex = isSlanted(has('mso-bidi-font-style') ?? slant); }

  const color = colorOf(has('color'));
  if (color) props.color = color;
  underline(own, around, props);

  const caps = entryOf(CAPS, has('font-variant') ?? '') ?? entryOf(CAPS, has('font-variant-caps') ?? '') ?? entryOf(CAPS, has('text-transform') ?? '');
  if (caps) props.caps = caps;
  else if ((has('font-variant') ?? has('font-variant-caps')) === 'normal' || has('text-transform') === 'none') props.caps = 'none';

  const mark = colorOf(has('mso-highlight')), behind = shadingOf(own, around.shading);
  if (mark) props.highlight = mark;
  else if (behind) {
    const { fill } = behind;
    if (fill && 'rgb' in fill && PENS.has(fill.rgb)) props.highlight = fill;
    else props.shading = behind;
  }

  const spacing = cssLength(has('letter-spacing')), scale = cssPercent(has('mso-font-width') ?? has('font-stretch')), kerning = cssLength(has('mso-font-kerning')), raise = cssLength(has('mso-text-raise'));
  if (spacing !== undefined) props.spacing = Math.round(spacing * 20) / 20;
  else if (has('letter-spacing') === 'normal' && around.spacing) props.spacing = 0;
  if (scale !== undefined && scale > 0) props.scale = scale;
  if (kerning !== undefined) props.kerning = kerning;
  if (has('display') === 'none' || has('mso-hide') === 'all' || /^(?:hidden|collapse)$/.test(has('visibility') ?? '')) props.hidden = true;
  if (has('mso-no-proof') === 'yes') props.noProof = true;

  const aligned = has('vertical-align'), height = cssLength(aligned, { em: size, whole: size });
  if (raise !== undefined) props.raise = raise;
  else if (aligned === 'super' || aligned === 'sub') props.script = aligned;
  else if (aligned === 'baseline' && around.script) props.script = 'normal';
  else if (height) props.raise = Math.round(height * 2) / 2;

  const line = lineOf(own, 'top');
  if (line && line.style !== 'none' && lineOf(own, 'left')) props.border = line;
  if (has('direction') === 'rtl') props.rtl = true;
  else if (has('direction') === 'ltr' && around.rtl) props.rtl = false;
  return props;
}

function underline(own: Style, around: CharacterProps, props: Mutable<CharacterProps>): void {
  const lines = own['text-decoration-line'], style = own['text-decoration-style'], color = colorOf(own['text-decoration-color']), mso = entryOf(MSO_LINES, own['text-underline'] ?? own['mso-text-underline'] ?? '');
  if (lines !== undefined) {
    if (lines.includes('underline')) props.underline = entryOf(LINES, style ?? '') ?? 'single';
    if (lines.includes('line-through')) props.strike = style === 'double' ? 'double' : 'single';
    // A line of an element around goes on below this one, but a link can do without its own.
    if (lines === 'none' && !around.underline) props.underline = 'none';
  } else if (style !== undefined && around.underline && around.underline !== 'none') props.underline = entryOf(LINES, style) ?? 'single';
  if (mso) props.underline = mso;
  if (color && !('auto' in color)) props.underlineColor = color;
}

export function languageOf(tag: string | undefined): CharacterProps {
  if (!tag || !/^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(tag)) return {};
  // 'EN-GB' of Word is en-GB, and its 'PL' pl-PL.
  const id = languageId(tag), known = id === undefined ? undefined : languageTag(id), isKnown = tag.toLowerCase() === known?.toLowerCase() || /^[A-Z]+$/.test(tag), language = isKnown && known !== undefined ? known : tag;
  return COMPLEX.test(language) ? { languageComplex: language } : EAST_ASIAN.test(language) ? { languageEastAsian: language } : { language };
}

// ---- borders ----

const LINE_STYLES: Readonly<Record<string, string>> = {
  solid: 'single', double: 'double', dotted: 'dotted', dashed: 'dashed', groove: 'threeDEngrave', ridge: 'threeDEmboss', inset: 'inset', outset: 'outset', none: 'none', hidden: 'none', wave: 'wave', 'double-wave': 'doubleWave',
  'dot-dash': 'dotDash', 'dot-dot-dash': 'dotDotDash', triple: 'triple', 'dash-small-gap': 'dashSmallGap', 'dot-dash-slanted': 'dashDotStroked',
  'thin-thick-small-gap': 'thinThickSmallGap', 'thick-thin-small-gap': 'thickThinSmallGap', 'thin-thick-thin-small-gap': 'thinThickThinSmallGap', 'thin-thick-medium-gap': 'thinThickMediumGap',
  'thick-thin-medium-gap': 'thickThinMediumGap', 'thin-thick-large-gap': 'thinThickLargeGap', 'thick-thin-large-gap': 'thickThinLargeGap',
};
const WIDTHS: Readonly<Record<string, number>> = { thin: 0.75, medium: 2.25, thick: 3.75 };
export type CssSide = 'top' | 'right' | 'bottom' | 'left';
// '1.0pt 4.0pt', from the top on around.
export function sidesOf(text: string | undefined): Readonly<Record<CssSide, number>> | undefined {
  const [top, right = top, bottom = top, left = right] = text?.trim().split(/\s+/).map((part) => cssLength(part)) ?? [];
  return top === undefined ? undefined : { top, right: right!, bottom: bottom!, left: left! };
}

// Word gives browsers lines that they can draw, and its own beside them.
export function lineOf(own: Style, side: CssSide): BorderLine | undefined {
  const mso = own[`mso-border-${side}-alt`] ?? own['mso-border-alt'], style = own[`border-${side}-style`];
  if (mso !== undefined) {
    const line = wordsLine(mso), space = sidesOf(own['mso-padding-alt'])?.[side] ?? cssLength(own[`padding-${side}`]);
    return { ...line, ...(space && line.style !== 'none' && { space: Math.min(31, Math.round(space)) }) };
  }
  if (style === undefined) return undefined;
  const kind = entryOf(LINE_STYLES, style.toLowerCase()) ?? 'single', text = own[`border-${side}-width`] ?? 'medium', width = entryOf(WIDTHS, text) ?? cssLength(text) ?? 0.75, color = colorOf(own[`border-${side}-color`]);
  if (kind === 'none' || width <= 0) return { style: 'none', width: 0 };
  const space = cssLength(own[`padding-${side}`]);
  return { style: kind, width: Math.max(0.25, Math.round(width * 8) / 8), ...(color && !('auto' in color) && { color }), ...(space && { space: Math.min(31, Math.round(space)) }) };
}
function wordsLine(text: string): BorderLine {
  const words = wordsOf(text), width = words.map((word) => entryOf(WIDTHS, word) ?? cssLength(word)).find((points) => points !== undefined) ?? 0.5, color = words.map(colorOf).find((found) => found && !('auto' in found));
  const style = words.map((word) => entryOf(LINE_STYLES, word)).find((found) => found !== undefined) ?? 'single';
  return style === 'none' ? { style, width: 0 } : { style, width, ...(color && { color }) };
}

// ---- paragraphs ----

const ALIGNMENTS: Readonly<Record<string, Alignment>> = { center: 'center', justify: 'justify', start: 'start', end: 'end', '-webkit-center': 'center', '-moz-center': 'center', middle: 'center' };
export const isForced = (value: string | undefined): boolean => value !== undefined && /^(?:always|page|left|right|recto|verso)$/.test(value);
const isAvoided = (value: string | undefined): boolean => value !== undefined && /^avoid(?:-page)?$/.test(value);

export const marginOf = (own: Style, side: 'top' | 'bottom'): Spacing | undefined => {
  if (own[`mso-margin-${side}-alt`] === 'auto') return 'auto';
  const points = cssLength(own[`margin-${side}`]);
  return points === undefined ? undefined : Math.max(0, Math.round(points * 20) / 20);
};

// A font's own lines are about 1.2 times its size, which is what a number in CSS is a multiple of. Word and others that
// give a percentage mean lines.
const LINE = 1.2;
export function lineSpacingOf(own: Style): LineSpacing | undefined {
  const text = own['line-height'];
  if (text === undefined) return undefined;
  const percent = cssPercent(text), points = cssLength(text), rule = own['mso-line-height-rule'];
  if (text === 'normal') return { multiple: 1 };
  if (percent !== undefined) return percent > 0 ? { multiple: percent } : undefined;
  if (/^[\d.]+$/.test(text)) return Number(text) > 0 ? { multiple: Math.round((Number(text) / LINE) * 240) / 240 } : undefined;
  return points ? (rule === 'exactly' ? { exactly: points } : { atLeast: points }) : undefined;
}

function alignmentOf(text: string | undefined, isRtl: boolean): Alignment | undefined {
  const side = /^(?:-webkit-)?(left|right)$/i.exec(text ?? '')?.[1]?.toLowerCase();
  return side ? ((side === 'right') !== isRtl ? 'end' : 'start') : entryOf(ALIGNMENTS, text?.toLowerCase() ?? '');
}

// But for margins and borders, which depend on what is around.
export function paragraphOf(own: Style, isRtl = false): ParagraphProps {
  const props: Mutable<ParagraphProps> = {}, align = alignmentOf(own['text-align'], own.direction ? own.direction === 'rtl' : isRtl), first = cssLength(own['mso-text-indent-alt'] ?? own['text-indent']), lineSpacing = lineSpacingOf(own);
  if (own.direction === 'rtl') props.rtl = true;
  else if (own.direction === 'ltr') props.rtl = false;
  if (align) props.align = align;
  if (first !== undefined) props.indentFirst = Math.round(first * 20) / 20;
  if (lineSpacing) props.lineSpacing = lineSpacing;
  if (isForced(own['page-break-before'] ?? own['break-before'])) props.pageBreakBefore = true;
  if (isAvoided(own['page-break-after'] ?? own['break-after'])) props.keepWithNext = true;
  if (isAvoided(own['page-break-inside'] ?? own['break-inside'])) props.keepLines = true;
  if (own['mso-pagination'] !== undefined) props.widowControl = own['mso-pagination'].includes('widow-orphan');
  else if (own.widows !== undefined || own.orphans !== undefined) {
    for (const key of ['widows', 'orphans'] as const) {
      const count = Number(own[key]);
      if (Number.isSafeInteger(count) && count > 0 && /^\+?\d+$/.test(own[key]!)) props[key] = count;
    }
    if (props.widows !== undefined || props.orphans !== undefined) props.widowControl = Math.max(props.widows ?? 2, props.orphans ?? 2) > 1;
  }
  if (own['mso-pagination']?.includes('lines-together')) props.keepLines = true;
  if (own['mso-add-space'] !== undefined) props.contextualSpacing = true;
  const outline = /^level(\d)$/.exec(own['mso-outline-level'] ?? '')?.[1], tabs = tabsOf(own['tab-stops']);
  if (outline) props.outlineLevel = Number(outline) - 1;
  if (tabs) props.tabs = tabs;
  return props;
}

// 'center 3.25in right dotted 6.5in'
const TAB_ALIGN: Readonly<Record<string, TabStop['align']>> = { left: 'start', center: 'center', right: 'end', decimal: 'decimal', blank: 'bar' };
const TAB_LEADERS: Readonly<Record<string, TabStop['leader']>> = { dotted: 'dot', dashed: 'hyphen', lined: 'underscore', 'middot': 'middleDot', heavy: 'heavy' };
function tabsOf(text: string | undefined): readonly TabStop[] | undefined {
  if (text === undefined) return undefined;
  const tabs: TabStop[] = [];
  let align: TabStop['align'], leader: TabStop['leader'], isList = false;
  for (const word of wordsOf(text)) {
    const at = cssLength(word);
    if (word === 'list') isList = true;
    else if (at === undefined) [align, leader] = [entryOf(TAB_ALIGN, word) ?? align, entryOf(TAB_LEADERS, word) ?? leader];
    else {
      if (!isList) tabs.push({ at, ...(align && { align }), ...(leader && { leader }) });
      [align, leader, isList] = [undefined, undefined, false];
    }
  }
  return tabs.length ? tabs : undefined;
}

export const nameOf = (text: string | undefined): string | undefined => (text === undefined ? undefined : unquote(text.trim()) || undefined);
