// What the characters of a run finally look like: their properties (character.ts), turned into the `TextStyle` that layout
// takes.
import { BLACK, luminance, resolveColor, WHITE, type Color, type ColorContext, type Rgba } from '../../core/color.ts';
import type { LetterLook } from '../../core/drawing/paint/letters.ts';
import type { Fill } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { solid, type Paint } from '../../core/paint/scene.ts';
import type { TextStyle } from '../../core/text/layout.ts';
import type { CharacterProps, EastAsianLayout, FontNames } from '../../core/text/properties.ts';
import type { WordDocument } from '../model.ts';
import { applyRun, themeFont } from './character.ts';
import { shadingColor } from './color.ts';
import { isDark, type ResolvedParagraph, type TextBase } from './paragraph.ts';
import { styleSheet, type StyleSheet } from './styles.ts';

export interface ResolvedRun {
  readonly props: CharacterProps;          // complete, fonts of the theme still by their role
  readonly style: TextStyle;
}

// Remembered by the object that was asked for, and by what it says: files give every run properties of its own, mostly the
// same few, and whatever is measured for a style is remembered by its object.
interface Runs { readonly byObject: WeakMap<CharacterProps, ResolvedRun>; readonly byContent: Map<string, ResolvedRun> }
type Known = WeakMap<StyleSheet, WeakMap<TextBase, Runs>>;
const bare: Known = new WeakMap(), lit: Known = new WeakMap();

// `letters` is for who paints them: what makes fills, outlines and effects of them (core/drawing/paint/letters.ts).
export function resolveRun(document: WordDocument, props: CharacterProps, paragraph: ResolvedParagraph, letters?: LetterLook): ResolvedRun {
  const sheet = styleSheet(document), known = letters ? lit : bare;
  let bases = known.get(sheet);
  if (!bases) known.set(sheet, (bases = new WeakMap()));
  let runs = bases.get(paragraph.text);
  if (!runs) bases.set(paragraph.text, (runs = { byObject: new WeakMap(), byContent: new Map() }));
  let result = runs.byObject.get(props);
  if (!result) {
    const content = JSON.stringify(props);
    result = runs.byContent.get(content);
    if (!result) {
      const complete = applyRun(sheet, paragraph.text.props, props);
      runs.byContent.set(content, (result = { props: complete, style: toTextStyle(sheet, ofOneScript(complete, document), paragraph.text.background, letters) }));
    }
    runs.byObject.set(props, result);
  }
  return result;
}

// The style of a list's number: that of the paragraph mark, and what the level says over it.
export function resolveNumber(document: WordDocument, mark: CharacterProps | undefined, paragraph: ResolvedParagraph, letters?: LetterLook): ResolvedRun {
  const own = paragraph.level?.character;
  const { underline: _, link: _link, ...rest } = mark ?? {}; // Word does not underline a number for the mark's sake
  const sheet = styleSheet(document);
  // In a paragraph from right to left all of it is in the font for complex scripts, and else such letters are, marked or not.
  const marked = { ...applyRun(sheet, paragraph.text.props, rest), rtl: paragraph.props.rtl }, complete = own ? applyRun(sheet, marked, own) : marked;
  return { props: complete, style: toTextStyle(sheet, complete, paragraph.text.background, letters) };
}

// Word goes by marks and not by letters: the font, size and weight for complex scripts are for text that is `rtl` or `complex`, and
// Hebrew or Thai without that is in those of Latin text (measured with Word 2021, .docx to PDF). LibreOffice goes by the letters.
function ofOneScript(props: CharacterProps, { settings }: WordDocument): CharacterProps {
  if (props.rtl || props.complex || settings.textRules === 'writer') return props;
  const { complex: _, ...font } = props.font ?? {};
  return { ...props, font, sizeComplex: props.size, boldComplex: props.bold, italicComplex: props.italic };
}

// ---- to paint ----

// Super- and subscript as Word sets Times New Roman and Calibri; it raises them by up to 0.04 of the size more in Arial, and
// by 0.12 less in Cambria. That is in half points, rounded down, and so is the size, but for the nearest, the smaller where
// two are as near. That of small capitals too (word-run-formatting.docx RF1, RF2 and RF4).
const SHIFTS = { super: 0.37, sub: -0.115 } as const, WRITERS = { super: 0.35, sub: -0.14 } as const, SMALL = 0.65;

const SMALL_CAPITALS = 0.8;
const inHalves = (size: number): number => Math.max(1, Math.ceil(size * 2 - 0.5)) / 2;

function toTextStyle(sheet: StyleSheet, props: CharacterProps, behind?: Rgba, letters?: LetterLook): TextStyle {
  const { colors, document, page } = sheet;
  const shading = shadingColor(props.shading, colors);
  const highlight = props.highlight && !('auto' in props.highlight) ? resolveColor(props.highlight, colors) : undefined;
  const automatic = isDark(shading ?? behind ?? page) ? WHITE : BLACK;
  const colorOf = (color: Color | undefined): Rgba => (!color || 'auto' in color ? automatic : resolveColor(color, colors)), paint = (color: Color | undefined): Paint => solid(colorOf(color));
  const size = props.size ?? 10, sizeComplex = props.sizeComplex ?? size;
  const features = featuresOf(props);
  const inWriter = document.settings.textRules === 'writer', script = props.script === 'super' || props.script === 'sub' ? props.script : undefined;
  const scale = !script ? 1 : inWriter ? SMALL : inHalves(SMALL * size) / size;
  const raise = (props.raise ?? 0) + (!script ? 0 : inWriter ? WRITERS[script] * size : Math.trunc(SHIFTS[script] * size * 2) / 2);
  const { outline } = props, plain = outline === true, look: ReturnType<LetterLook> = letters?.({ ...props, outline: plain ? undefined : outline }, undefined, { colors }) ?? {};
  return {
    font: fontsOf(props.font ?? {}, document),
    size,
    ...(sizeComplex !== size && { sizeComplex }),
    ...(props.bold && { bold: true }),
    ...(props.italic && { italic: true }),
    ...((props.boldComplex ?? false) !== (props.bold ?? false) && { boldComplex: props.boldComplex ?? false }),
    ...((props.italicComplex ?? false) !== (props.italic ?? false) && { italicComplex: props.italicComplex ?? false }),
    ...look,
    ...(!props.effects && reliefOf(props, size, plain ? WHITE : colorOf(props.color))),
    fill: plain || ((props.emboss || props.engrave) && !look.fill && isBlack(colorOf(props.color))) ? solid(WHITE)
      : middleOf(props.fill, colors) ?? look.fill ?? paint(props.color),
    ...(plain && { stroke: { paint: paint(props.color), width: 0.5 } }),
    ...(props.underline && props.underline !== 'none' && {
      underline: { style: props.underline, ...(props.underlineColor && !('auto' in props.underlineColor) && { paint: paint(props.underlineColor) }) },
    }),
    ...((props.strike === 'single' || props.strike === 'double') && { strike: props.strike }),
    ...((highlight ?? shading) && { background: solid((highlight ?? shading)!) }),
    ...(props.border && (props.border.style !== 'none' || props.border.space) && { border: { ...props.border, paint: paint(props.border.color) } }),
    ...((props.caps === 'all' || props.caps === 'small') && { caps: props.caps }),
    ...(props.caps === 'small' && !inWriter && { smallCapitals: inHalves(SMALL_CAPITALS * size * scale) / (size * scale) }),
    ...((raise || script) && { shift: { raise, scale, ...(script && (!inWriter ? { inFull: props.raise ?? 0 } : script === 'super' && !props.raise && { withinLine: true })) } }),
    ...(props.spacing && { spacing: props.spacing }),
    ...(props.scale !== undefined && props.scale !== 1 && props.scale > 0 && { scale: props.scale }),
    kerning: !!props.kerning && size >= props.kerning,
    ...(features.length && { features }),
    ...(props.rtl && { rtl: true }),
    ...(props.complex && { complex: true }),
    ...(props.language && { language: props.rtl || props.complex ? props.languageComplex ?? props.language : props.language }),
    ...(props.languageEastAsian && props.languageEastAsian !== props.language && { languageEastAsian: props.languageEastAsian }),
    ...(props.noProof && document.settings.hyphenation?.auto && { undivided: true }),
    ...(props.emphasis && props.emphasis !== 'none' && { emphasis: props.emphasis }),
    ...(props.snapToGrid === false && { offGrid: true }),
    ...togetherOf(props.eastAsianLayout), ...(props.fitText && { fit: props.fitText }),
    ...((props.link?.url ?? props.link?.anchor) !== undefined && { link: { ...(props.link!.url && { url: props.link!.url }), ...(props.link!.anchor && { anchor: props.link!.anchor }) } }),
  };
}

// Word's older looks: a shadow, or letters that are raised or pressed into the paper, for which black ones become white.
function reliefOf({ emboss, engrave, shadow }: CharacterProps, size: number, color: Rgba): Pick<TextStyle, 'effects'> {
  if (!emboss && !engrave && !shadow) return {};
  const isRelief = emboss || engrave, away = Math.max(0.5, size / 24) * (engrave ? -1 : 1);
  return { effects: [{ type: 'shadow', dx: away, dy: away, blur: 0, color: isRelief ? isBlack(color) ? GRAY : SILVER : luminance(color) < 0.2 ? SILVER : BLACK }] };
}
const isBlack = ([red, green, blue]: Rgba): boolean => red + green + blue === 0;
const GRAY: Rgba = [128, 128, 128, 1], SILVER: Rgba = [192, 192, 192, 1];

const BRACKETS = { none: '', round: '()', square: '[]', angle: '<>', curly: '{}' } as const;
function togetherOf({ combine, upright, compress }: EastAsianLayout = {}): Pick<TextStyle, 'together'> {
  if (combine) return { together: { lines: true, ...(combine !== 'none' && { brackets: BRACKETS[combine] }) } };
  return upright ? { together: { upright: true, ...(compress && { squeezed: true }) } } : {};
}

// What stands for a gradient where its place is not known: lines under the text, and the like.
const middleOf = (fill: Fill | undefined, colors: ColorContext): Paint | undefined =>
  (fill?.type === 'gradient' && fill.stops.length ? solid(resolveColor(fill.stops[fill.stops.length >> 1]!.color, colors)) : undefined);

const LIGATURES: Readonly<Record<string, readonly string[]>> = { standard: ['liga'], contextual: ['clig'], historical: ['hlig'], discretional: ['dlig'] };
const NUMBERS: Readonly<Record<string, string>> = { lining: 'lnum', oldStyle: 'onum', proportional: 'pnum', tabular: 'tnum' };

function featuresOf({ ligatures = '', numberForm = '', numberSpacing = '', stylisticSets = [], contextualAlternates }: CharacterProps): string[] {
  const chosen = ligatures === 'all' ? Object.values(LIGATURES).flat()
    : Object.keys(LIGATURES).filter((name) => ligatures.toLowerCase().includes(name)).flatMap((name) => entryOf(LIGATURES, name)!);
  return [
    ...chosen, ...[entryOf(NUMBERS, numberForm), entryOf(NUMBERS, numberSpacing)].filter((feature) => feature !== undefined),
    ...stylisticSets.map((set) => `ss${String(set).padStart(2, '0')}`), ...(contextualAlternates ? ['calt'] : []),
  ];
}

// ---- fonts ----

export const DEFAULT_FONT = 'Times New Roman';

function fontsOf(font: FontNames, document: WordDocument): TextStyle['font'] {
  const name = (role: string | undefined): string | undefined => (role?.startsWith('+') ? themeFont(role, document) : role) || undefined;
  const latin = name(font.latin) ?? name(font.other) ?? DEFAULT_FONT;
  const other = name(font.other), complex = name(font.complex);
  let eastAsian = name(font.eastAsian);
  // Word takes this one for no choice at all ([MS-OI29500] 2.1.88).
  if (eastAsian === DEFAULT_FONT && (other ?? latin) === latin) eastAsian = undefined;
  return {
    latin,
    ...(other && other !== latin && { other }),
    ...(eastAsian && { eastAsian }),
    ...(complex && { complex }),
    ...(font.symbol && { symbol: font.symbol }),
    ...(font.hint && { hint: font.hint }),
  };
}
