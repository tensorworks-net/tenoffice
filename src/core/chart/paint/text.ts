// Text in charts: small blocks that are measured first, for everything makes room for them, and placed later, often
// turned.
import type { TextBody } from '../../drawing/model.ts';
import { asListStyle, cascadeCharacter, shapeParagraphs, textStyle, type ParagraphOptions } from '../../drawing/paint/paragraphs.ts';
import { maxOf } from '../../lists.ts';
import { layoutBlock, paintBlock, type BlockLayout, type BlockParagraph, type TextStyle } from '../../text/layout.ts';
import { fontExtent } from '../../text/layout/height.ts';
import type { Fonts } from '../../fonts/fonts.ts';
import type { Alignment, CharacterProps, ParagraphProps } from '../../text/properties.ts';
import type { RichText } from '../../text/text.ts';
import { rotation, multiply, translation, type Font, type Scene, type TextItem } from '../../paint/scene.ts';
import type { TextLook } from '../model.ts';
import type { Environment } from './environment.ts';

export interface Label {
  readonly width: number;
  readonly height: number;
  paint(x: number, y: number): Scene;      // with its top left there
  readonly block?: BlockLayout;            // what is painted, if it was laid out on its own
}

export const EMPTY: Label = { width: 0, height: 0, paint: () => [] };

// Layers of formatting, the weakest first.
export const fontOf = (...layers: readonly (CharacterProps | undefined)[]): CharacterProps =>
  cascadeCharacter(layers.map((layer) => layer && asListStyle(layer)), 0);

const styles = new WeakMap<Environment, { readonly of: WeakMap<CharacterProps, TextStyle>; readonly saying: Map<string, TextStyle> }>();

// Fonts that say the same share a style, and with it all that is measured of it once: every entry of a legend and every
// part of a sunburst has a font made for it.
export function styleOf(font: CharacterProps, environment: Environment): TextStyle {
  let known = styles.get(environment);
  if (!known) styles.set(environment, known = { of: new WeakMap(), saying: new Map() });
  let style = known.of.get(font);
  if (!style) {
    const said = JSON.stringify(font);
    style = known.saying.get(said) ?? textStyle(font, undefined, environment);
    known.saying.set(said, style);
    known.of.set(font, style);
  }
  return style;
}

// Lines in charts are 1.2207 times the size of their letters apart, whatever the font: a little more than on slides.
const SPACING = { multiple: 1.2207 / 1.2 } as const, OWN_LINES = { lineHeight: 'fonts' } as const;

const UNLIMITED = 1e5;                     // points: layout does its sums with it, which infinity would spoil

// Letters upright, one below the other. The columns go to the right (`stackedLtr`) or to the left.
export type Stacking = 'stackedLtr' | 'stacked';

export interface LabelOptions {
  readonly width?: number;                 // the most there is; longer lines break
  readonly align?: Alignment;              // default center
  readonly paragraph?: ParagraphProps;
  readonly field?: ParagraphOptions['field'];
  readonly stacked?: Stacking | undefined; // `width` is then how long its columns may be
}

// Where others than Excel measure text: their lines are as high as the font says, not the same for all fonts.
export interface TextRules {
  fonts(fonts: Fonts): Fonts;
  share(size: number): number;             // how wide letters of this size are taken to be, of what they are
}
const measured = (size: number, { text }: Environment): number => text?.share(size) ?? 1;

export function layoutLabel(text: string | RichText, font: CharacterProps, environment: Environment, options: LabelOptions = {}): Label {
  if (text === '') return EMPTY;
  const { align = 'center', paragraph, field, stacked } = options, share = measured(styleOf(font, environment).size, environment), width = Math.min((options.width ?? UNLIMITED) / share, UNLIMITED);
  const simple = typeof text === 'string' && !stacked && !paragraph && SIMPLE.test(text) ? likeOthers(text, styleOf(font, environment), environment) : undefined;
  if (simple && simple.width / share <= width) return simple;
  const { fonts } = environment;
  const paragraphs = typeof text === 'string'
    ? plain(text, styleOf(font, environment), { ...paragraph, align: paragraph?.align ?? align }, environment)
    : shapeParagraphs(text, { styles: [{ base: { character: font, paragraph: { align, ...(environment.text ? OWN_LINES : { lineSpacing: SPACING }), ...paragraph } }, levels: [] }], ...(field && { field }) }, environment);
  if (stacked) {
    const { width: across, height } = layoutBlock(paragraphs.map(toLeft), { fonts, width: UNLIMITED, height: width, direction: stacked });
    const block = layoutBlock(paragraphs, { fonts, width: across, height, direction: stacked });
    return { width: block.width, height: block.height, block, paint: (x, y) => paintBlock(block, x, y) };
  }
  // Measured from the left first: without a width there is nothing to center in.
  let block = layoutBlock(paragraphs.map(toLeft), { fonts, width });
  if (block.parts.length > 1 || block.parts.some(({ lines }) => lines.length > 1)) block = layoutBlock(paragraphs, { fonts, width: Math.ceil(block.width * 100) / 100 });
  return { width: block.width * share, height: block.height, block, paint: (x, y) => paintBlock(block, x, y) };
}

// A line of letters that every font has is like any other such line, but for the letters and how wide they are. Charts
// have thousands of them.
const SIMPLE = /^[!-~]+(?: [!-~]+)*$/, SAMPLE = 'Ab 0';

function likeOthers(text: string, style: TextStyle, environment: Environment): Label | undefined {
  const { fonts } = environment;
  let sample = samples.get(style);
  if (!sample) {
    const block = layoutBlock(plain(SAMPLE, style, {}, environment), { fonts, width: UNLIMITED }), [item, ...more] = paintBlock(block);
    const usable = item?.type === 'text' && !more.length && item.text === SAMPLE && item.fill?.type === 'solid' && !item.stroke && !item.spacing && !item.scale;
    samples.set(style, sample = { height: block.height, ...(usable && { item }) });
  }
  const { item, height } = sample;
  if (!item) return undefined;
  const { font, features, language } = item, width = fonts.width(text, font, { ...(features && { features }), ...(language && { language }) });
  return { width: width * measured(font.size, environment), height, paint: (x, y) => [{ ...item, text, width, x: x + item.x, y: y + item.y }] };
}
const samples = new WeakMap<TextStyle, { readonly height: number; readonly item?: TextItem }>(); // a style belongs to one environment

const plain = (text: string, style: TextStyle, { align }: ParagraphProps, { text: own }: Environment): BlockParagraph[] => text.split('\n').map((line) => ({
  paragraph: { inlines: [{ text: line, style }], mark: style, ...(own ? { compatibility: { lineHeight: 'cells' } } : { compatibility: { lineHeight: 'slides' }, lineSpacing: SPACING }), ...(align && { align }) },
}));

const toLeft = ({ paragraph: { align: _, ...paragraph }, ...rest }: BlockParagraph): BlockParagraph => ({ ...rest, paragraph });

// The width of a line of plain text, for deciding what fits without laying it out.
export function textWidth(text: string, font: CharacterProps, environment: Environment): number {
  const style = styleOf(font, environment);
  const set: Font = { family: style.font.latin, size: style.size, ...(style.bold && { bold: true }), ...(style.italic && { italic: true }) };
  return environment.fonts.width(text, set) * measured(style.size, environment);
}

export const longestWord = (texts: readonly string[], font: CharacterProps, environment: Environment): number =>
  maxOf(texts.flatMap((text) => text.split(/\s+/)).map((word) => textWidth(word, font, environment)), 0);

export function lineHeight(font: CharacterProps, environment: Environment): number {
  const { font: { latin }, size, bold } = styleOf(font, environment), { text } = environment;
  const { ascent, descent } = fontExtent(environment.fonts.metrics({ family: latin, size, ...(bold && { bold }) }), text ? 'cells' : 'slides');
  return (ascent + descent) * (text ? 1 : SPACING.multiple);
}

// ---- turned text ----

const TURNS: Readonly<Record<string, number>> = { rotated90: 90, eastAsian: 90, rotated270: -90 };

// Degrees clockwise, or undefined where the text's look leaves it to the chart.
export function angleOf({ body }: TextLook | { readonly body?: TextBody } = {}): number | undefined {
  if (!body) return undefined;
  const turned = TURNS[body.direction ?? ''], { rotation: own } = body;
  if (own === undefined || own <= -1000) return turned;
  return (turned ?? 0) + own;
}

export const stackingOf = ({ body }: TextLook = {}): Stacking | undefined => (body?.direction === 'stacked' ? 'stackedLtr' : body?.direction === 'stackedRtl' ? 'stacked' : undefined);

export function turnedSize({ width, height }: Pick<Label, 'width' | 'height'>, degrees: number): { readonly width: number; readonly height: number } {
  const angle = (degrees * Math.PI) / 180, cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  return { width: width * cos + height * sin, height: width * sin + height * cos };
}

// Paints a label turned about one of its own points, given as fractions of its size, which goes to (x, y).
export function paintTurned(label: Label, degrees: number, [across, down]: readonly [number, number], x: number, y: number): Scene {
  if (!degrees) return label.paint(x - across * label.width, y - down * label.height);
  const items = label.paint(-across * label.width, -down * label.height);
  return items.length ? [{ type: 'group', items, transform: multiply(translation(x, y), rotation(degrees)) }] : [];
}

// The same label as a block that is turned already, about its middle.
export function turned(label: Label, degrees: number): Label {
  if (!degrees) return label;
  const size = turnedSize(label, degrees);
  return { ...size, paint: (x, y) => paintTurned(label, degrees, [0.5, 0.5], x + size.width / 2, y + size.height / 2) };
}
