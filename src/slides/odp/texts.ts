// The text of shapes on slides. In OpenDocument a shape's style gives its text all its formatting, and for the outline of a
// slide there is one for each level, 'Default-outline1' to 'Default-outline9'. Ours take it from the master, by what they
// are placeholders for: so the master has what its styles say, and shapes and paragraphs only what differs from there.
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { ListStyle, TextLevel } from '../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { levelOf, readBullet, withRoom } from '../../core/odf/bullets.ts';
import { readCharacter } from '../../core/odf/character.ts';
import type { OdfInput, ShapeText } from '../../core/odf/context.ts';
import { hyphensIn, readParagraph } from '../../core/odf/paragraph.ts';
import { beyond, PLAIN, PLAIN_SHAPE_PARAGRAPH, takenBack } from '../../core/odf/plain.ts';
import { mergeLayers, type OdfStyle, type OdfStyles } from '../../core/odf/styles.ts';
import { bodyOf, characterReader, lineHeightOf, isNumbered, numberingOf, ShapeTextReader, textLayers, type ShapeTextOptions } from '../../core/odf/text.ts';
import { child, elements, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isEmpty, isParagraph, type RichText } from '../../core/text/text.ts';
import type { Ink } from '../../core/odf/ink.ts';
import type { Attributes } from '../../core/odf/values.ts';

export const LEVELS = 9;
const OUTLINE = /-outline[1-9]$/;

// What a style gives its text: at each level, or at all of them alike.
export interface FullStyle {
  readonly levels: readonly Required<TextLevel>[];  // one or nine
  readonly plain: readonly ParagraphProps[];        // the paragraphs without the room for bullets
  readonly attributes: readonly (Attributes | undefined)[]; // of the text, for what East Asian text has of its own
  readonly numbering: readonly (string | undefined)[]; // whether paragraphs in lists have bullets and numbers
  readonly list: XmlElement | undefined;            // the list style for lists that name none
}

const BASE = { ...PLAIN, size: 18, color: { theme: 'tx1' } } as const satisfies CharacterProps, { outlineLevel: _, widowControl: __, suppressLineNumbers: ___, contextualSpacing: ____, ...PLAIN_LINES } = PLAIN_SHAPE_PARAGRAPH;
const USUAL_FONT = { latin: 'Liberation Serif' };   // in files that name none
const inked = (props: CharacterProps, ink: Ink): CharacterProps => (props.color && 'auto' in props.color ? { ...props, color: { theme: ink } } : props);
const NO_EXTRA = <T extends { readonly extra?: string }>({ extra: _____, ...props }: T): Omit<T, 'extra'> => props;

// What `draw:text-style-name` names, for the headers, footers, dates and numbers of slides. Their text has that formatting, over
// all that the style of the shape says. The text of other shapes has nothing of it, titles and contents included.
export const wordsOf = ({ attributes }: XmlElement, styles: OdfStyles): readonly OdfStyle[] | undefined =>
  (FOOTERS.has(attributes['presentation:class'] ?? '') ? styles.chain(styles.find('paragraph', attributes['draw:text-style-name'])) : undefined);
const FOOTERS = new Set(['header', 'footer', 'date-time', 'page-number']);

export interface TextOptions {
  readonly words?: readonly OdfStyle[] | undefined; // see `wordsOf`
  readonly ink?: Ink | undefined;                   // the color for automatic color
  readonly fields?: ShapeTextOptions['fields'];
}

// Of all pages that see the same styles, for these take longer to work out than the text to read.
export class SlideTexts {
  readonly #input: OdfInput;
  readonly #footers = new Map<OdfStyle | undefined, readonly { readonly ink: Ink; readonly word: OdfStyle | undefined; readonly full: FullStyle }[]>();
  readonly #known = { tx1: new Map<OdfStyle | undefined, FullStyle>(), bg1: new Map<OdfStyle | undefined, FullStyle>() };

  readonly #named = new Map<OdfStyle | undefined, readonly { readonly ink: Ink; readonly lineHeight: string; readonly full: FullStyle }[]>();
  readonly #relatives = new Map<FullStyle, Map<string, ListStyle | undefined>>();
  readonly #ids = new WeakMap<ListStyle, number>();
  #last = 0;

  constructor(input: OdfInput) {
    this.#input = input;
  }

  // All that a style says, with all it is based on and the defaults.
  full(style: OdfStyle | undefined, { ink = 'tx1', words }: TextOptions = {}): FullStyle {
    if (words) {
      const known = this.#footers.get(style) ?? [], word = words.at(-1);
      let found = known.find((one) => one.ink === ink && one.word === word);
      if (!found) this.#footers.set(style, [...known, (found = { ink, word, full: this.#read(style, ink, words) })]);
      return found.full;
    }
    let full = this.#known[ink].get(style);
    if (!full) this.#known[ink].set(style, (full = this.#alike(style, ink)));
    return full;
  }
  // In many files each placeholder has a style of its own, all based on the same few: only these count for the text, but for
  // two things.
  #alike(style: OdfStyle | undefined, ink: Ink): FullStyle {
    const named = textLayers(style, this.#input).at(-1), lineHeight = lineHeightOf(style, this.#input), list = this.#listOf(style), alike = this.#named.get(named) ?? [];
    let found = alike.find((one) => one.ink === ink && one.lineHeight === lineHeight && one.full.list === list);
    if (!found) this.#named.set(named, [...alike, (found = { ink, lineHeight, full: this.#read(style, ink) })]);
    return found.full;
  }
  #listOf = (style: OdfStyle | undefined): XmlElement | undefined => [...this.#input.styles.properties(style, 'style:graphic-properties')].flatMap((layer) => child(layer, 'text:list-style') ?? []).at(-1);

  // What a style says over those below, which are the same for the same placeholder of all slides.
  #relative(full: FullStyle, below: readonly (ListStyle | undefined)[]): ListStyle | undefined {
    const key = below.map((style) => (style ? this.#ids.get(style) ?? (this.#ids.set(style, ++this.#last), this.#last) : 0)).join(' ');
    let known = this.#relatives.get(full);
    if (!known) this.#relatives.set(full, (known = new Map()));
    if (!known.has(key)) known.set(key, relative(full, below));
    return known.get(key);
  }

  #read(style: OdfStyle | undefined, ink: Ink, words?: readonly OdfStyle[]): FullStyle {
    const { styles } = this.#input, all = words && [...styles.chain(style), ...words], named = all ? undefined : textLayers(style, this.#input).at(-1), lineHeight = lineHeightOf(style, this.#input);
    const isOutline = named?.family === 'presentation' && OUTLINE.test(named.name), count = isOutline ? LEVELS : 1;
    const defaults = styles.default('graphic'), list = this.#listOf(style);
    const plain: ParagraphProps[] = [], numbering: (string | undefined)[] = [], attributes: (Attributes | undefined)[] = [], levels = Array.from({ length: count }, (_item, i): Required<TextLevel> => {
      const common = isOutline ? styles.find('presentation', named.name.replace(/\d$/, String(i + 1))) ?? named : named;
      const layers = [defaults, ...(all ?? textLayers(common, this.#input)).map(({ element }) => element)];
      const merged = (properties: string): XmlElement | undefined => mergeLayers(layers.map((layer) => child(layer, properties)));
      const text = merged('style:text-properties'), said = NO_EXTRA(readCharacter(text, characterReader(this.#input))), character = inked({ color: { auto: true }, ...said, font: { ...USUAL_FONT, ...said.font } }, ink), paragraph = { ...NO_EXTRA(readParagraph(merged('style:paragraph-properties'))), ...hyphensIn(merged('style:text-properties')), lineHeight };
      plain.push(paragraph);
      attributes.push(text?.attributes);
      // Below the first level of an outline OpenOffice did not ask.
      numbering.push(isOutline && i ? 'true' : numberingOf(common, this.#input));
      const found = isOutline && isNumbered(numbering[i], this.#input) ? readBullet(levelOf(list, i), this.#input) : undefined;
      return { character, paragraph: { ...(found ? withRoom(paragraph, found, this.#input.file, found.bullet.type !== 'none') : paragraph), bullet: found?.bullet ?? { type: 'none' } } };
    });
    return { levels, plain, numbering, attributes, list };
  }

  // The text in an element. `below` is what it takes its formatting from besides its own style, the weakest first.
  read(element: XmlElement, style: OdfStyle | undefined, below: readonly (ListStyle | undefined)[], options: TextOptions = {}): ShapeText {
    const { fields, ink = 'tx1' } = options, full = this.full(style, options), listStyle = this.#relative(full, below), { plain } = full, at = (level: number): ParagraphProps => plain[Math.min(level, plain.length - 1)]!;
    const hasBullets = full.levels.length > 1 || full.levels[0]!.paragraph.bullet?.type !== 'none', { indentStart = 0, indentFirst = 0 } = at(0);
    const reader = new ShapeTextReader(this.#input, {
      size: full.levels[0]!.character.size, underline: full.levels[0]!.character.underline, divides: full.levels.some(({ paragraph }) => paragraph.suppressHyphens === false), list: full.list, indents: at, attributes: (level) => full.attributes[Math.min(level, full.attributes.length - 1)], numbering: (level) => full.numbering[Math.min(level, full.numbering.length - 1)], ...(fields && { fields }), ...(hasBullets && { plain: { indentStart, indentFirst, bullet: { type: 'none' } } }),
    });
    return { text: lighter(reader.read(element), [...below, listStyle], ink), body: bodyOf(style, this.#input), ...(listStyle && { listStyle }) };
  }
}

const usualOf = (props: ParagraphProps): ParagraphProps => ({ ...PLAIN_LINES, bullet: { type: 'none' }, ...props });

// What a list style has to say for text with this formatting, over others.
export function relative({ levels: full }: Pick<FullStyle, 'levels'>, below: readonly (ListStyle | undefined)[]): ListStyle | undefined {
  const isSame = below.every((style) => !style?.levels.some((level) => !isEmpty(level))) && full.length === 1;
  const levels = Array.from({ length: isSame ? 1 : LEVELS }, (_item, i): TextLevel => {
    const { character, paragraph } = full[Math.min(i, full.length - 1)]!, there = { character: cascadeCharacter(below, i), paragraph: cascadeParagraph(below, i, {}) };
    const own = { character: { ...without(takenBack(there.character, BASE), character), ...beyond(character, { ...BASE, ...there.character }) }, paragraph: { ...without(takenBack(there.paragraph, usualOf({})), paragraph), ...beyond(paragraph, usualOf(there.paragraph)) } };
    return { ...(!isEmpty(own.paragraph) && { paragraph: own.paragraph }), ...(!isEmpty(own.character) && { character: own.character }) };
  });
  const last = levels.findLastIndex((level) => !isEmpty(level));
  if (last < 0) return undefined;
  return levels.every((level) => equal(level, levels[0])) ? { base: levels[0]!, levels: [] } : { levels: levels.slice(0, last + 1) };
}
const without = <T extends object>(props: T, others: object): T => Object.fromEntries(Object.entries(props).filter(([key]) => entryOf(others as Record<string, unknown>, key) === undefined)) as T;

// The text without what holds anyway.
export function lighter(text: RichText, styles: readonly (ListStyle | undefined)[], ink: Ink = 'tx1'): RichText {
  const known = new Map<number, { readonly character: CharacterProps; readonly paragraph: ParagraphProps }>();
  const at = (level: number): { readonly character: CharacterProps; readonly paragraph: ParagraphProps } => {
    let found = known.get(level);
    if (!found) known.set(level, (found = { character: { ...BASE, ...cascadeCharacter(styles, level) }, paragraph: usualOf(cascadeParagraph(styles, level, {})) }));
    return found;
  };
  return { blocks: text.blocks.map((block) => {
    if (!isParagraph(block)) return block;
    const { character, paragraph } = at(block.props.level ?? 0), { mark, ...rest } = block, own = mark && beyond(inked(mark, ink), character);
    return { ...rest, props: beyond(block.props, paragraph), content: block.content.map((inline) => ({ ...inline, props: { ...beyond(inked(inline.props, ink), character), ...(inline.props.link && { underline: inline.props.underline }) } })), ...(own && !isEmpty(own) && { mark: own }) };
  }) };
}

// Whether there is anything to see
export const isBlank = ({ blocks }: RichText): boolean => blocks.every((block) => isParagraph(block) && block.content.length === 0);

// The paragraphs in an element, in the order in which they are read.
export function* paragraphsIn(parent: XmlElement): Generator<XmlElement> {
  for (const element of elements(parent)) {
    if (element.name === 'text:p' || element.name === 'text:h') yield element;
    else if (/^text:(list|list-item|list-header|section|numbered-paragraph)$/.test(element.name) || element.name === 'draw:text-box') yield* paragraphsIn(element);
  }
}
