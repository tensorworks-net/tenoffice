// Text of shapes and tables made ready for layout: list styles laid over one another, the bullets and numbers, colors
// and theme fonts looked up. For slides, sheets and charts; Word has styles of its own.
import { resolveColor, type Color } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import { mergeCharacter, mergeParagraph } from '../list-style.ts';
import type { Line, ListStyle, TextField, TextMath } from '../model.ts';
import { themeFace, type ThemeFont } from '../theme.ts';
import type { EquationsSet } from '../../math/in-text.ts';
import { isSymbolFont } from '../../fonts/symbols.ts';
import { equationLetters } from '../../math/letters.ts';
import { solid, type Paint, type Rect } from '../../paint/scene.ts';
import type { BlockParagraph, LayoutInline, LayoutLabel, LayoutParagraph, TextStyle } from '../../text/layout.ts';
import type { Bullet, CharacterProps, FontNames, ParagraphProps } from '../../text/properties.ts';
import { graphemes } from '../../text/layout/characters.ts';
import { isParagraph, OPTIONAL_HYPHEN, type Embed, type Paragraph, type RichText } from '../../text/text.ts';
import { innerEffects, outerEffects } from './effects.ts';
import type { DrawingEnvironment, PaintEnvironment } from './environment.ts';
import { fillPaint } from './fill.ts';
import { lineStroke } from './line.ts';
import { bulletNumber } from './numbering.ts';

export interface ParagraphOptions {
  readonly styles: readonly (ListStyle | undefined)[]; // the weakest first
  readonly box?: Rect;                     // what gradients and pictures in letters span
  readonly field?: (field: TextField) => string; // what it shows now; absent: what it showed when saved
  readonly width?: number;                 // of the lines, for equations that are placed in them. Absent: they have no end
}

// What holds where no style says anything.
const DEEPEST = 9;                         // level, in OpenDocument; PowerPoint has one less
const DEFAULT_SIZE = 18, DEFAULT_TAB = 72, FONTS: FontNames = { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' };
const DEFAULT_COLOR: Color = { theme: 'tx1' };
const RAISED_SCALE = 2 / 3;                // of superscripts and subscripts

// Defaults that a shape's style or a table's style gives, as a list style to put among the others.
export const asListStyle = (character: CharacterProps): ListStyle => ({ base: { character }, levels: [] });

export function shapeParagraphs({ blocks }: RichText, options: ParagraphOptions, environment: DrawingEnvironment): BlockParagraph[] {
  const count = numbers();
  const paragraphs = blocks.filter(isParagraph).map((paragraph): BlockParagraph => {
    const level = Math.min(DEEPEST, Math.max(0, Math.trunc(paragraph.props.level ?? 0))), props = cascadeParagraph(options.styles, level, paragraph.props);
    const inherited = cascadeCharacter(options.styles, level);
    const style = (own: CharacterProps | undefined): TextStyle => textStyle(mergeCharacter(inherited, own), options.box, environment);
    const content = paragraph.content.map((inline): LayoutInline => {
      const look = style(inline.props), text = props.lineHeight === 'fonts' ? inline.text ?? '' : inline.text?.replaceAll(OPTIONAL_HYPHEN, '-') ?? ''; // which PowerPoint shows wherever it stands
      return inline.embed ? embedInline(inline.embed, look, options) : { text, style: directed(look, text) };
    });
    const { inlines, alone = false } = withEquations(content, props, style, options, environment);
    const mark = style(paragraph.mark), label = labelOf(props, level, paragraph, inlines[0]?.style ?? mark, count, environment);
    return {
      paragraph: layoutProps(alone ? { ...props, indentFirst: 0 } : props, inlines, mark, label),
      ...(props.spaceBefore !== undefined && { before: props.spaceBefore }),
      ...(props.spaceAfter !== undefined && { after: props.spaceAfter }),
    };
  });
  return environment.paragraphSpace === 'larger' ? paragraphs.map((paragraph, i) => overlapping(paragraph, paragraphs[i - 1]?.after)) : paragraphs;
}

// Without the part of the space above that the space below the paragraph before already gives.
const overlapping = (paragraph: BlockParagraph, above: BlockParagraph['after']): BlockParagraph =>
  (typeof paragraph.before === 'number' && typeof above === 'number' && above > 0 ? { ...paragraph, before: Math.max(0, paragraph.before - above) } : paragraph);

// ---- styles over styles ----

export function cascadeCharacter(styles: readonly (ListStyle | undefined)[], level: number): CharacterProps {
  return styles.reduce<CharacterProps>((props, style) => mergeCharacter(mergeCharacter(props, style?.base?.character), style?.levels[level]?.character), {});
}

export function cascadeParagraph(styles: readonly (ListStyle | undefined)[], level: number, own: ParagraphProps): ParagraphProps {
  return mergeParagraph(styles.reduce<ParagraphProps>((props, style) => mergeParagraph(mergeParagraph(props, style?.base?.paragraph), style?.levels[level]?.paragraph), {}), own);
}

// ---- characters ----

export function textStyle(props: CharacterProps, box: Rect | undefined, environment: DrawingEnvironment): TextStyle {
  const { colors, theme } = environment, color = (value: Color): Paint => solid(resolveColor(value, colors));
  const size = props.size ?? DEFAULT_SIZE;
  const outline = props.outline === true ? { fill: { type: 'solid', color: props.color ?? DEFAULT_COLOR } } as const satisfies Line : props.outline;
  const { fill: own, ...look } = letterLook({ ...props, outline }, box, environment), fill = own ?? color(props.link && props.link.color !== 'text' ? { theme: 'hlink' } : props.color ?? DEFAULT_COLOR);
  const raised = props.baseline ?? (props.script === 'super' ? 0.3 : props.script === 'sub' ? -0.25 : 0);
  const underline = props.underline ?? (props.link ? 'single' : 'none');
  return {
    font: themeFonts({ ...FONTS, ...props.font }, theme, props.language), size, fill, ...look,
    ...(props.sizeComplex !== undefined && { sizeComplex: props.sizeComplex }),
    ...(props.bold && { bold: true }),
    ...(props.italic && { italic: true }),
    ...(props.boldComplex !== undefined && { boldComplex: props.boldComplex }),
    ...(props.italicComplex !== undefined && { italicComplex: props.italicComplex }),
    ...(underline !== 'none' && { underline: { style: underline, ...(props.underlineColor && { paint: color(props.underlineColor) }) } }),
    ...(props.strike && props.strike !== 'none' && { strike: props.strike }),
    ...(props.highlight && { background: color(props.highlight) }),
    ...(props.caps && props.caps !== 'none' && { caps: props.caps }),
    ...(raised && { shift: { raise: raised * size, scale: RAISED_SCALE } }),
    ...(props.spacing && { spacing: props.spacing }),
    ...(props.kerning !== undefined && { kerning: props.kerning > 0 && size >= props.kerning }),
    ...(props.rtl !== undefined && { rtl: props.rtl }),
    ...(props.language && { language: props.language }),
    ...((props.link?.url ?? props.link?.anchor) !== undefined && { link: { ...(props.link!.url && { url: props.link!.url }), ...(props.link!.anchor && { anchor: props.link!.anchor }) } }),
  };
}

// Letters that are filled, outlined and lit like a shape. Without a box a gradient has its place with `fillAt` only.
export function letterLook(
  { fill, outline, effects }: Pick<CharacterProps, 'fill' | 'effects'> & { readonly outline?: Line | undefined }, box: Rect | undefined, environment: PaintEnvironment,
): Pick<TextStyle, 'fillAt' | 'stroke' | 'effects'> & { readonly fill?: Paint } {
  const own = fill && (fill.type === 'none' ? solid([0, 0, 0, 0]) : fillPaint(fill, box ?? { x: 0, y: 0, width: 1, height: 1 }, environment));
  const stroke = outline && lineStroke(outline, environment, box);
  return {
    ...(own && { fill: own }), ...(stroke && { stroke }),
    ...(own && fill?.type === 'gradient' && { fillAt: (place: Rect) => fillPaint(fill, place, environment) ?? own }),
    ...(effects && { effects: (place: Rect) => [...innerEffects(effects, place, environment), ...outerEffects(effects, place, environment)] }),
  };
}

// Marks and spaces of a run that is Hebrew or the like go along with its letters, whatever the paragraph's direction
// (tdf98603.pptx has a quotation in one that runs from left to right).
const directed = (look: TextStyle, text: string): TextStyle =>
  (look.rtl === undefined && look.language && RTL_LANGUAGE.test(look.language) && RTL_LETTER.test(text) && !LATIN_LETTER.test(text) ? { ...look, rtl: true } : look);
const RTL_LANGUAGE = /^(?:ar|he|fa|ur|yi|ps|sd|ug|ckb|dv|syr)\b/i, RTL_LETTER = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/, LATIN_LETTER = /\p{Script=Latin}/u;

const ROLES: Readonly<Record<string, readonly ['major' | 'minor', keyof Pick<ThemeFont, 'latin' | 'eastAsian' | 'complex'>]>> = {
  '+mj-lt': ['major', 'latin'], '+mj-ea': ['major', 'eastAsian'], '+mj-cs': ['major', 'complex'],
  '+mn-lt': ['minor', 'latin'], '+mn-ea': ['minor', 'eastAsian'], '+mn-cs': ['minor', 'complex'],
};

// Without the names that say nothing. A theme often leaves the font for other letters to the language of the text.
export function themeFonts(names: FontNames, theme: DrawingEnvironment['theme'], language?: string): TextStyle['font'] {
  const named = (name: string | undefined): string | undefined => {
    const [font, slot] = (name !== undefined && entryOf(ROLES, name)) || [];
    if (!font || !slot) return name || undefined;
    return (theme && (slot === 'latin' ? theme[font].latin : themeFace(theme[font], slot, language))) || undefined;
  };
  const eastAsian = named(names.eastAsian), complex = named(names.complex), symbol = named(names.symbol);
  return { latin: named(names.latin) ?? 'Calibri', ...(eastAsian && { eastAsian }), ...(complex && { complex }), ...(symbol && { symbol }) };
}

function embedInline(embed: Embed, style: TextStyle, { field }: ParagraphOptions): LayoutInline {
  if (embed.type === 'field') return { embed, style, shows: field ? field(embed as TextField) : (embed as TextField).text };
  return embed.type === 'math' ? { embed, style, shows: equationLetters((embed as TextMath).omml) } : { embed, style };
}

function withEquations(
  inlines: readonly LayoutInline[], { indentStart = 0, indentEnd = 0 }: ParagraphProps, styleOf: (own: CharacterProps) => TextStyle,
  { width }: ParagraphOptions, { equations, fonts }: DrawingEnvironment,
): EquationsSet {
  if (!equations || !inlines.some((inline) => 'embed' in inline && inline.embed.type === 'math')) return { inlines };
  return equations(inlines, { fonts, styleOf, ...(width !== undefined && { width: Math.max(0, width - indentStart - indentEnd) }) });
}

// ---- paragraphs ----

const layoutProps = (props: ParagraphProps, inlines: readonly LayoutInline[], mark: TextStyle, label: LayoutLabel | undefined): LayoutParagraph => ({
  inlines, mark,
  compatibility: { ...(props.lineHeight === 'fonts' ? { lineHeight: 'cells', breaks: 'unicode' } as const : { lineHeight: 'slides' } as const) },
  defaultTabSize: props.defaultTabSize ?? DEFAULT_TAB,
  ...(label && { label }),
  ...(props.align && { align: props.align }),
  ...(props.rtl && { rtl: true }),
  ...(props.indentStart && { indentStart: props.indentStart }),
  ...(props.indentEnd && { indentEnd: props.indentEnd }),
  ...(props.indentFirst && { indentFirst: Math.max(props.indentFirst, -(props.indentStart ?? 0)) }),
  ...(props.lineSpacing && { lineSpacing: props.lineSpacing }),
  ...(props.tabs?.length && { tabs: props.tabs }),
  ...(props.verticalAlign && { verticalAlign: props.verticalAlign }),
  ...(props.eastAsianLineBreak !== undefined && { eastAsianLineBreak: props.eastAsianLineBreak }),
  ...(props.wordWrap !== undefined && { wordWrap: props.wordWrap }),
  ...(props.hangingPunctuation !== undefined && { hangingPunctuation: props.hangingPunctuation }),
});

// Counts by level. A paragraph on a higher level, or one there without a number, starts those below it over.
function numbers(): (level: number, bullet: Bullet | undefined) => number {
  const counters: ({ readonly scheme: string; readonly start: number; value: number } | undefined)[] = [];
  return (level, bullet) => {
    counters.length = Math.min(counters.length, level + 1);
    if (bullet?.type !== 'number') { counters[level] = undefined; return 0; }
    const { scheme = 'arabicPeriod', start = 1 } = bullet, counter = counters[level];
    if (counter?.scheme === scheme && counter.start === start) return ++counter.value;
    counters[level] = { scheme, start, value: start };
    return start;
  };
}

const MIDDLE = 0.35;                       // of the size: how far the middle of a line is above the baseline

function labelOf(
  props: ParagraphProps, level: number, { content }: Paragraph, text: TextStyle, count: ReturnType<typeof numbers>,
  { colors, theme, images }: DrawingEnvironment,
): LayoutLabel | undefined {
  const { bullet, lineHeight } = props;
  if (!content.length) return undefined;   // no bullet before nothing, and it is not counted
  const number = count(level, bullet);
  if (!bullet?.type || bullet.type === 'none') return undefined;
  const size = !bullet.size ? text.size : 'points' in bullet.size ? bullet.size.points : text.size * bullet.size.relative;
  const { underline: _, strike: __, background: ___, link: ____, shift: _____, caps: ______, ...plain } = text;
  const style: TextStyle = {
    ...plain, size,
    // Numbers do not show in a font of signs, where a digit is a picture: they are the text's, as in PowerPoint.
    ...(bullet.font && !(bullet.type === 'number' && isSymbolFont(bullet.font)) && { font: { ...themeFonts({ latin: bullet.font }, theme), symbol: bullet.font } }),
    ...(bullet.color && bullet.color !== 'text' && { fill: solid(resolveColor(bullet.color, colors)) }),
  };
  if (bullet.type === 'picture') {
    const own = bullet.picture === undefined ? undefined : images?.(bullet.picture), height = size * 0.8;
    return bullet.picture === undefined ? undefined : { image: bullet.picture, style, width: own?.height ? (height * own.width) / own.height : height, height };
  }
  // Of a bullet's text the first character shows: in the drawings of diagrams Office writes most bullets twice.
  const [first = ''] = graphemes(bullet.text ?? '•');
  if (bullet.type === 'number') return { style, text: bulletNumber(bullet.scheme ?? 'arabicPeriod', number) };
  // LibreOffice has bullets of another size than the text in the middle of the line, and not on the baseline.
  const raise = lineHeight === 'fonts' ? MIDDLE * (text.size - size) : 0;
  return { style: raise ? { ...style, shift: { raise, scale: 1, withinLine: true } } : style, text: first };
}
