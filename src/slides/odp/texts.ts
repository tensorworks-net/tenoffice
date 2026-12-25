// The text of shapes on slides. In OpenDocument a shape's style gives its text all its formatting, and for the outline of a
// slide there is one for each level, 'Default-outline1' to 'Default-outline9'. Ours take it from the master, by what they
// are placeholders for: so the master has what its styles say, and shapes and paragraphs only what differs from there.
import { equal } from '../../core/equal.ts';
import type { ListStyle, TextLevel } from '../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { levelOf, readBullet, withRoom } from '../../core/odf/bullets.ts';
import { readCharacter } from '../../core/odf/character.ts';
import type { OdfInput, ShapeText } from '../../core/odf/context.ts';
import { readParagraph } from '../../core/odf/paragraph.ts';
import { beyond, PLAIN, PLAIN_PARAGRAPH, takenBack } from '../../core/odf/plain.ts';
import { mergeLayers, type OdfStyle } from '../../core/odf/styles.ts';
import { bodyOf, characterReader, ShapeTextReader, type ShapeTextOptions } from '../../core/odf/text.ts';
import { child, elements, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isEmpty, isParagraph, type RichText } from '../../core/text/text.ts';
import type { Ink } from './ink.ts';

export const LEVELS = 9;
const OUTLINE = /-outline[1-9]$/;

// What a style gives its text: at each level, or at all of them alike.
export interface FullStyle {
  readonly levels: readonly Required<TextLevel>[];  // one or nine
  readonly plain: readonly ParagraphProps[];        // the paragraphs without the room for bullets
  readonly list: XmlElement | undefined;            // the list style for lists that name none
}

const BASE = { ...PLAIN, size: 18, color: { theme: 'tx1' } } as const satisfies CharacterProps, { outlineLevel: _, widowControl: __, suppressLineNumbers: ___, contextualSpacing: ____, ...PLAIN_LINES } = PLAIN_PARAGRAPH;
const inked = (props: CharacterProps, ink: Ink): CharacterProps => (props.color && 'auto' in props.color ? { ...props, color: { theme: ink } } : props);
const NO_EXTRA = <T extends { readonly extra?: string }>({ extra: _____, ...props }: T): Omit<T, 'extra'> => props;

export interface TextOptions {
  readonly lines?: OdfStyle | undefined;            // the element's style for all its paragraphs
  readonly ink?: Ink | undefined;                   // the color for automatic color
  readonly fields?: ShapeTextOptions['fields'];
}

export class SlideTexts {
  readonly #input: OdfInput;
  readonly #known = { tx1: new Map<OdfStyle | undefined, Map<OdfStyle | undefined, FullStyle>>(), bg1: new Map<OdfStyle | undefined, Map<OdfStyle | undefined, FullStyle>>() };

  constructor(input: OdfInput) {
    this.#input = input;
  }

  // All that a style says, with all it is based on and the defaults.
  full(style: OdfStyle | undefined, { lines, ink = 'tx1' }: TextOptions = {}): FullStyle {
    let known = this.#known[ink].get(style);
    if (!known) this.#known[ink].set(style, (known = new Map()));
    let full = known.get(lines);
    if (!full) known.set(lines, (full = this.#read(style, lines, ink)));
    return full;
  }

  #read(style: OdfStyle | undefined, lines: OdfStyle | undefined, ink: Ink): FullStyle {
    const { styles } = this.#input, chain = styles.chain(style), own = [...chain.filter(({ automatic }) => automatic), ...(lines ? [lines] : [])], named = chain.findLast(({ automatic }) => !automatic);
    const isOutline = named?.family === 'presentation' && OUTLINE.test(named.name), count = isOutline ? LEVELS : 1;
    const defaults = styles.default('graphic'), list = [...styles.properties(style, 'style:graphic-properties')].flatMap((layer) => child(layer, 'text:list-style') ?? []).at(-1);
    const plain: ParagraphProps[] = [], levels = Array.from({ length: count }, (_item, i): Required<TextLevel> => {
      const common = isOutline ? styles.find('presentation', named.name.replace(/\d$/, String(i + 1))) ?? named : named;
      const layers = [defaults, ...styles.chain(common).map(({ element }) => element), ...own.map(({ element }) => element)];
      const merged = (properties: string): XmlElement | undefined => mergeLayers(layers.map((layer) => child(layer, properties)));
      const character = inked({ color: { auto: true }, ...NO_EXTRA(readCharacter(merged('style:text-properties'), characterReader(this.#input))) }, ink), paragraph = { lineHeight: 'fonts' as const, ...NO_EXTRA(readParagraph(merged('style:paragraph-properties'))) };
      plain.push(paragraph);
      const found = isOutline ? readBullet(levelOf(list, i), this.#input) : undefined;
      return { character, paragraph: { ...(found ? withRoom(paragraph, found, this.#input) : paragraph), bullet: found?.bullet ?? { type: 'none' } } };
    });
    return { levels, plain, list };
  }

  // The text in an element. `below` is what it takes its formatting from besides its own style, the weakest first.
  read(element: XmlElement, style: OdfStyle | undefined, below: readonly (ListStyle | undefined)[], options: TextOptions = {}): ShapeText {
    const { fields, ink = 'tx1' } = options, full = this.full(style, options), listStyle = relative(full, below), { plain } = full, at = (level: number): ParagraphProps => plain[Math.min(level, plain.length - 1)]!;
    const hasBullets = full.levels.length > 1 || full.levels[0]!.paragraph.bullet?.type !== 'none', { indentStart = 0, indentFirst = 0 } = at(0);
    const reader = new ShapeTextReader(this.#input, {
      size: full.levels[0]!.character.size, list: full.list, indents: at, ...(fields && { fields }), ...(hasBullets && { plain: { indentStart, indentFirst, bullet: { type: 'none' } } }),
    });
    return { text: lighter(reader.read(element), [...below, listStyle], ink), body: bodyOf(style, this.#input), ...(listStyle && { listStyle }) };
  }
}

const usualOf = (props: ParagraphProps): ParagraphProps => ({ ...PLAIN_LINES, bullet: { type: 'none' }, ...props });

// What a list style has to say for text with this formatting, over others.
export function relative({ levels: full }: Pick<FullStyle, 'levels'>, below: readonly (ListStyle | undefined)[]): ListStyle | undefined {
  const isSame = below.every((style) => !style?.levels.some(Boolean)) && full.length === 1;
  const levels = Array.from({ length: isSame ? 1 : LEVELS }, (_item, i): TextLevel | undefined => {
    const { character, paragraph } = full[Math.min(i, full.length - 1)]!, there = { character: cascadeCharacter(below, i), paragraph: cascadeParagraph(below, i, {}) };
    const own = { character: { ...without(takenBack(there.character, BASE), character), ...beyond(character, { ...BASE, ...there.character }) }, paragraph: { ...without(takenBack(there.paragraph, usualOf({})), paragraph), ...beyond(paragraph, usualOf(there.paragraph)) } };
    const level = { ...(!isEmpty(own.paragraph) && { paragraph: own.paragraph }), ...(!isEmpty(own.character) && { character: own.character }) };
    return isEmpty(level) ? undefined : level;
  });
  if (!levels.some(Boolean)) return undefined;
  return levels.every((level) => equal(level, levels[0])) ? { base: levels[0]!, levels: [] } : { levels: levels.slice(0, levels.findLastIndex(Boolean) + 1) };
}
const without = <T extends object>(props: T, others: object): T => Object.fromEntries(Object.entries(props).filter(([key]) => (others as Record<string, unknown>)[key] === undefined)) as T;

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
    return { ...rest, props: beyond(block.props, paragraph), content: block.content.map((inline) => ({ ...inline, props: beyond(inked(inline.props, ink), character) })), ...(own && !isEmpty(own) && { mark: own }) };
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
