// Text of shapes and tables made ready for layout: list styles laid over one another, the bullets and numbers, colors
// and theme fonts looked up. For slides, sheets and charts; Word has styles of its own.
import { resolveColor, type Color } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import { cascadeCharacter, cascadeParagraph, mergeCharacter } from '../list-style.ts';
import type { Line, ListStyle, TextField, TextMath } from '../model.ts';
import { themeFace, type ThemeFont } from '../theme.ts';
import type { EquationsSet } from '../../math/in-text.ts';
import { isSymbolFont } from '../../fonts/symbols.ts';
import { equationLetters } from '../../math/letters.ts';
import { solid, type Paint, type Rect } from '../../paint/scene.ts';
import { LEAST_WORD } from '../../text/hyphenation.ts';
import type { BlockParagraph, LayoutInline, LayoutLabel, LayoutParagraph, LineCompatibility, TextStyle } from '../../text/layout.ts';
import type { Bullet, CharacterProps, FontNames, Hyperlink, ParagraphProps } from '../../text/properties.ts';
import { fontRole, graphemes } from '../../text/layout/characters.ts';
import { isEmpty, isParagraph, type Embed, type Inline, type Paragraph, type RichText } from '../../text/text.ts';
import type { DrawingEnvironment } from './environment.ts';
import { letterLook } from './letters.ts';
import { bulletNumber } from './numbering.ts';

export { asListStyle, cascadeCharacter, cascadeParagraph } from '../list-style.ts';

export interface ParagraphOptions {
  readonly styles: readonly (ListStyle | undefined)[]; // the weakest first
  readonly box?: Rect;                     // what gradients and pictures in letters span
  readonly field?: (field: TextField, language?: string) => string; // what it shows now; absent: what it showed when saved
  readonly width?: number;                 // of the lines, for equations that are placed in them. Absent: they have no end
  readonly inChart?: boolean;              // whose lines are a trace higher
  readonly compatibility?: LineCompatibility;
  readonly character?: (style: TextStyle, props: CharacterProps) => TextStyle;
}

// What holds where no style says anything.
const DEEPEST = 9;                         // level, in OpenDocument; PowerPoint has one less
const DEFAULT_SIZE = 18, DEFAULT_TAB = 72, FONTS: FontNames = { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' };
const DEFAULT_COLOR: Color = { theme: 'tx1' };
const RAISED_SCALE = 2 / 3;                // of superscripts and subscripts

export function shapeParagraphs({ blocks }: RichText, options: ParagraphOptions, environment: DrawingEnvironment): BlockParagraph[] {
  const count = numbers();
  const paragraphs = blocks.filter(isParagraph).map((paragraph): BlockParagraph => {
    const level = Math.min(DEEPEST, Math.max(0, Math.trunc(paragraph.props.level ?? 0))), props = cascadeParagraph(options.styles, level, paragraph.props);
    const inherited = cascadeCharacter(options.styles, level);
    const style = (own: CharacterProps | undefined): TextStyle => {
      const props = mergeCharacter(inherited, own), made = textStyle(props, options.box, environment);
      return options.character ? options.character(made, props) : made;
    };
    const content = paragraph.content.map((inline): LayoutInline => {
      const look = style(inline.props), text = inline.text ?? '';
      return inline.embed ? embedInline(inline, inline.embed, look, inline.props.language ?? inherited.language, options) : { text, style: directed(look, text) };
    });
    const { inlines, alone = false } = withEquations(content, props, style, options, environment);
    const mark = style(paragraph.mark), label = labelOf(props, level, paragraph, inlines[0]?.style ?? mark, count, environment);
    return {
      paragraph: layoutProps(alone ? { ...props, indentFirst: 0 } : props, inlines, mark, label, environment, options),
      ...(props.spaceBefore !== undefined && { before: props.spaceBefore }),
      ...(props.spaceAfter !== undefined && { after: props.spaceAfter }),
    };
  });
  return environment.paragraphSpace === 'larger' ? paragraphs.map((paragraph, i) => overlapping(paragraph, paragraphs[i - 1]?.after)) : paragraphs;
}

// Without the part of the space above that the space below the paragraph before already gives.
const overlapping = (paragraph: BlockParagraph, above: BlockParagraph['after']): BlockParagraph =>
  (typeof paragraph.before === 'number' && typeof above === 'number' && above > 0 ? { ...paragraph, before: Math.max(0, paragraph.before - above) } : paragraph);

// ---- characters ----

// What is left where a link was taken away. PowerPoint draws such text like any other, as its thumbnails show.
const leadsNowhere = ({ url, anchor, action }: Hyperlink): boolean => url === undefined && anchor === undefined && action === 'ppaction://noaction';

export function textStyle(props: CharacterProps, box: Rect | undefined, environment: DrawingEnvironment): TextStyle {
  const { colors, theme } = environment, color = (value: Color): Paint => solid(resolveColor(value, colors));
  const size = props.size ?? DEFAULT_SIZE, isLink = props.link !== undefined && !leadsNowhere(props.link);
  const outline = props.outline === true ? { fill: { type: 'solid', color: props.color ?? DEFAULT_COLOR } } as const satisfies Line : props.outline;
  const { fill: own, ...look } = letterLook({ ...props, outline }, box, environment, size), fill = own ?? color(isLink && props.link?.color !== 'text' ? { theme: 'hlink' } : props.color ?? DEFAULT_COLOR);
  const raised = props.baseline ?? (props.script === 'super' ? 0.3 : props.script === 'sub' ? -0.25 : 0);
  const underline = isLink && (props.underline ?? 'none') === 'none' ? 'single' : props.underline ?? 'none'; // no "none" helps against that of links, not even their own
  const under = props.underlineColor ?? (props.underlineLine?.fill?.type === 'solid' ? props.underlineLine.fill.color : undefined);
  // In PowerPoint altLang can also be a second Western language. Only an East Asian one takes precedence for these letters.
  const eastAsian = environment.lineBreakRules?.byLanguage === 'powerPoint' && props.languageEastAsian && /^(?:ja|ko|zh)\b/i.test(props.languageEastAsian) ? props.languageEastAsian : undefined;
  return {
    font: themeFonts({ ...FONTS, ...props.font }, theme, props.language, eastAsian), size, fill, lines: 'drawing', ...look,
    ...(environment.powerPointFit && { advanceStep: 1 / 8 }),
    ...(props.sizeComplex !== undefined && { sizeComplex: props.sizeComplex }),
    ...(props.bold && { bold: true }),
    ...(props.italic && { italic: true }),
    ...(props.boldComplex !== undefined && { boldComplex: props.boldComplex }),
    ...(props.italicComplex !== undefined && { italicComplex: props.italicComplex }),
    ...(underline !== 'none' && { underline: { style: underline, ...(under && { paint: color(under) }), ...(props.underlineLine?.width && { width: props.underlineLine.width }) } }),
    ...(props.strike && props.strike !== 'none' && { strike: props.strike }),
    ...(props.highlight && { background: color(props.highlight) }),
    ...(props.caps && props.caps !== 'none' && { caps: props.caps }),
    ...(raised && { shift: { raise: raised * size, scale: RAISED_SCALE } }),
    ...(props.spacing && { spacing: props.spacing }),
    ...(props.scale !== undefined && props.scale !== 1 && { scale: props.scale }),
    ...(props.kerning !== undefined && { kerning: props.kerning > 0 && size >= props.kerning }),
    ...(props.rtl !== undefined && { rtl: props.rtl }),
    ...(props.language && { language: props.language }),
    ...(eastAsian && { languageEastAsian: eastAsian }),
    ...((props.link?.url ?? props.link?.anchor) !== undefined && { link: { ...(props.link!.url && { url: props.link!.url }), ...(props.link!.anchor && { anchor: props.link!.anchor }) } }),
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
export function themeFonts(names: FontNames, theme: DrawingEnvironment['theme'], language?: string, alternate?: string): TextStyle['font'] {
  const named = (name: string | undefined): string | undefined => {
    const [font, slot] = (name !== undefined && entryOf(ROLES, name)) || [];
    if (!font || !slot) return name || undefined;
    return (theme && (slot === 'latin' ? theme[font].latin : themeFace(theme[font], slot, slot === 'eastAsian' ? alternate ?? language : language))) || undefined;
  };
  const eastAsian = named(names.eastAsian), complex = named(names.complex), symbol = named(names.symbol);
  return { latin: named(names.latin) ?? 'Calibri', ...(eastAsian && { eastAsian }), ...(complex && { complex }), ...(symbol && { symbol }) };
}

function embedInline(inline: Inline, embed: Embed, style: TextStyle, language: string | undefined, { field }: ParagraphOptions): LayoutInline {
  if (embed.type === 'field') return { embed, style, shows: field ? field(embed as TextField, language) : (embed as TextField).text };
  return embed.type === 'math' ? { embed: withLook(inline, embed), style, shows: equationLetters((embed as TextMath).omml) } : { embed, style };
}

// What an equation is given as a whole counts for all its letters, whatever they say.
function withLook(inline: Inline, embed: Embed): Embed {
  if (isEmpty(inline.props)) return embed;
  const known = lookedAt.get(inline);
  if (known) return known;
  const own: TextMath & { readonly look: CharacterProps } = { ...(embed as TextMath), look: inline.props };
  lookedAt.set(inline, own);
  return own;
}
const lookedAt = new WeakMap<Inline, Embed>();

function withEquations(
  inlines: readonly LayoutInline[], { indentStart = 0, indentEnd = 0 }: ParagraphProps, styleOf: (own: CharacterProps) => TextStyle,
  { width }: ParagraphOptions, { equations, fonts }: DrawingEnvironment,
): EquationsSet {
  if (!equations || !inlines.some((inline) => 'embed' in inline && inline.embed.type === 'math')) return { inlines };
  return equations(inlines, { fonts, styleOf, ...(width !== undefined && { width: Math.max(0, width - indentStart - indentEnd) }) });
}

// ---- paragraphs ----

// PowerPoint 2021 has a bullet where the first line begins if that is further out than the others, and else where those begin; the text
// after it is as far from it as the first line is from the others, or beside it if there is no room.
const labelStart = ({ indentStart = 0, indentFirst = 0 }: ParagraphProps): number => Math.max(0, indentStart + Math.min(0, indentFirst));

const layoutProps = (props: ParagraphProps, inlines: readonly LayoutInline[], mark: TextStyle, label: LayoutLabel | undefined, { hyphenate, lineBreakRules }: DrawingEnvironment, { compatibility, inChart }: ParagraphOptions): LayoutParagraph => ({
  inlines, mark,
  compatibility: compatibility ?? (props.lineHeight === 'fonts' ? { lineHeight: 'cells', breaks: 'unicode' } : { lineHeight: inChart ? 'charts' : 'slides' }),
  defaultTabSize: props.defaultTabSize ?? DEFAULT_TAB,
  ...(label && { label: props.lineHeight === 'fonts' ? label : { ...label, tab: labelStart(props) + Math.abs(props.indentFirst ?? 0) } }),
  ...(props.align && { align: props.align }),
  ...(props.rtl && { rtl: true }),
  ...(props.indentStart && { indentStart: props.indentStart }),
  ...(props.indentEnd && { indentEnd: props.indentEnd }),
  ...(props.indentFirst && { indentFirst: compatibility?.lineHeight === 'visio' ? props.indentFirst
    : label && props.lineHeight !== 'fonts' ? labelStart(props) - (props.indentStart ?? 0) : Math.max(props.indentFirst, -(props.indentStart ?? 0)) }),
  ...(props.lineSpacing && { lineSpacing: props.lineSpacing }),
  ...(props.tabs?.length && { tabs: props.tabs }),
  ...(props.verticalAlign && { verticalAlign: props.verticalAlign }),
  ...(props.eastAsianLineBreak !== undefined && { eastAsianLineBreak: props.eastAsianLineBreak }),
  ...(lineBreakRules && { lineBreakRules }),
  ...(props.wordWrap !== undefined && { wordWrap: props.wordWrap }),
  ...(props.hangingPunctuation !== undefined && { hangingPunctuation: props.hangingPunctuation }),
  ...(hyphenate && props.suppressHyphens === false && { hyphenate, hyphenation: { word: LEAST_WORD, room: 'letter' } as const }),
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
  // As large as the letters it stands before, which may have a size of their own in Arabic, Thai or Khmer
  const letters = text.sizeComplex !== undefined && fontRole(content[0]!.text?.codePointAt(0) ?? 0) === 'complex' ? text.sizeComplex : text.size;
  const size = !bullet.size ? letters : 'points' in bullet.size ? bullet.size.points : letters * bullet.size.relative;
  const { underline: _, strike: __, background: ___, link: ____, shift: _____, caps: ______, ...plain } = text;
  const style: TextStyle = {
    ...plain, size,
    // Numbers do not show in a font of signs, where a digit is a picture: they are the text's, as in PowerPoint.
    ...(bullet.font && !(bullet.type === 'number' && isSymbolFont(bullet.font)) && { font: { ...themeFonts({ latin: bullet.font }, theme), symbol: bullet.font } }),
    ...(bullet.color && bullet.color !== 'text' && { fill: solid(resolveColor(bullet.color, colors)) }),
  };
  if (bullet.type === 'picture') {
    const own = bullet.picture === undefined ? undefined : images?.(bullet.picture), height = size * (lineHeight === 'fonts' ? 0.8 : 0.7);
    return bullet.picture === undefined ? undefined : { image: bullet.picture, style, width: own?.height ? (height * own.width) / own.height : height, height };
  }
  // Of a bullet's text the first character shows: in the drawings of diagrams Office writes most bullets twice.
  const [first = ''] = graphemes(bullet.text ?? '•');
  if (bullet.type === 'number') return { style, text: bulletNumber(bullet.scheme ?? 'arabicPeriod', number) };
  // LibreOffice has bullets of another size than the text in the middle of the line, and not on the baseline.
  const raise = lineHeight === 'fonts' ? MIDDLE * (text.size - size) : 0;
  return { style: raise ? { ...style, shift: { raise, scale: 1, withinLine: true } } : style, text: first };
}
