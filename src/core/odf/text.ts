// Text in shapes and cells of slides and sheets, <text:p> and <text:list> → rich text as core/drawing has it: formatting
// comes from the shape's own style and is given to each paragraph and run directly, and lists are bullets and levels.
import type { ListStyle, TextBody, TextField } from '../drawing/model.ts';
import { equal } from '../equal.ts';
import { child, elements, textContent, xml, type XmlElement } from '../package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../text/properties.ts';
import { isEmpty, paragraph, type Paragraph, type RichText } from '../text/text.ts';
import { eastAsianProps } from './asian.ts';
import { levelOf, readBullet, withRoom } from './bullets.ts';
import { familyOf, readCharacter, type CharacterReader } from './character.ts';
import type { OdfInput, ShapeText } from './context.ts';
import { formatCode } from './data-styles.ts';
import { fieldOfCode } from './date-fields.ts';
import { InlineReader } from './inline.ts';
import { linkTo } from './links.ts';
import { graphicOf, readBody } from './look.ts';
import { NumbersRead } from './numbering.ts';
import { hyphensIn, readParagraph } from './paragraph.ts';
import { mergeLayers, type OdfStyle } from './styles.ts';
import { integer, type Attributes } from './values.ts';

export const characterReader = (input: Pick<OdfInput, 'styles'>, size?: number, drawing = true): CharacterReader => ({
  // LibreOffice writes a font without a name, 'F', where none was given.
  font: (name) => {
    const family = input.styles.font(name)?.attributes['svg:font-family'];
    return family === undefined ? undefined : familyOf(family) ?? '';
  }, ...(size && { size }), drawing,
});

const PARAGRAPH = 'style:paragraph-properties', TEXT = 'style:text-properties';

// What is left in `extra` of properties is of no use to shapes: there is no XML there to put it back into.
const plain = <T extends { readonly extra?: string }>({ extra: _, ...props }: T): Omit<T, 'extra'> => props;

// The styles that the text of a shape has its formatting from. What the shape's automatic one says of text counts for nothing
// in LibreOffice, and neither does draw:text-style-name: paragraphs and runs say all of that themselves. Cells are different,
// and so are the footers of presentations: see `wordsOf` in src/slides/odp/texts.ts.
export const textLayers = (style: OdfStyle | undefined, { styles }: Pick<OdfInput, 'styles'>): readonly OdfStyle[] =>
  styles.chain(style).filter(({ automatic, family }) => !automatic || family === 'table-cell');

// How high lines are is up to the shape, and not to its paragraphs.
export const lineHeightOf = (style: OdfStyle | undefined, { styles }: Pick<OdfInput, 'styles'>): 'fonts' | 'size' =>
  (styles.attributes(style, PARAGRAPH)['style:font-independent-line-spacing'] === 'true' ? 'size' : 'fonts');

// What a style says of whether paragraphs in lists have the bullets and numbers of those, and what that means.
export const numberingOf = (style: OdfStyle | undefined, { styles }: Pick<OdfInput, 'styles'>): string | undefined => styles.attributes(style, PARAGRAPH)['text:enable-numbering'];
export const isNumbered = (said: string | undefined, { asksForNumbers }: Pick<OdfInput, 'asksForNumbers'>): boolean => (asksForNumbers ? said === 'true' : said !== 'false');

const defaultsOf = (style: OdfStyle | undefined, { styles }: Pick<OdfInput, 'styles'>): XmlElement | undefined => (style?.family === 'presentation' || style?.family === 'graphic' ? styles.default('graphic') : undefined);

// Formatting that the style of a shape gives its text, for all its levels.
export function readTextStyle(style: OdfStyle | undefined, input: OdfInput): ListStyle {
  const defaults = defaultsOf(style, input), layers = textLayers(style, input);
  const merged = (name: string): XmlElement | undefined => {
    const base = child(defaults, name);
    return mergeLayers([base && { ...base, children: [] }, ...layers.map(({ element }) => child(element, name))]);
  };
  const text = merged(TEXT), character = plain(readCharacter(text, characterReader(input))), divides = hyphensIn(text).suppressHyphens === false;
  const props = { ...plain(readParagraph(merged(PARAGRAPH))), ...(divides && { suppressHyphens: false }), lineHeight: lineHeightOf(style, input) };
  return { base: { paragraph: props, ...(!isEmpty(character) && { character }) }, levels: [] };
}

export interface ShapeTextOptions {
  readonly size?: number | undefined;      // of the shape's text, for sizes in percent
  readonly underline?: CharacterProps['underline']; // of the shape's text
  readonly divides?: boolean;              // words, in the shape's text: then paragraphs also say that they do not
  readonly fields?: (element: XmlElement) => string | TextField | undefined; // what an element is that only the application knows
  readonly list?: XmlElement | undefined;  // the list style for lists that name none
  readonly indents?: (level: number) => ParagraphProps; // what paragraphs of the shape have that do not say it, without the room for bullets
  readonly numbering?: (level: number) => string | undefined; // what holds for paragraphs that do not say it
  readonly attributes?: (level: number) => Attributes | undefined; // of the shape's text, for East Asian text in it
  readonly plain?: ParagraphProps | undefined; // what a paragraph outside of lists has, in a shape whose style has bullets for the others
}

// Links that have no color of their own have this one in LibreOffice, and no line.
const LINK = { rgb: '000080' };

// The bullets that LibreOffice gives lists whose style is not known.
const USUAL_LIST = xml('text:list-style', null, Array.from({ length: 10 }, (_item, i) => xml('text:list-level-style-bullet', { 'text:level': i + 1, 'text:bullet-char': '●' },
  xml('style:list-level-properties', { 'text:space-before': `${0.6 * i}cm`, 'text:min-label-width': '0.6cm' }), xml('style:text-properties', { 'fo:font-family': 'OpenSymbol', 'style:use-window-font-color': 'true', 'fo:font-size': '45%' }))));

interface ListItem { readonly style: XmlElement | undefined; readonly level: number; readonly bullet: boolean; readonly start: number | undefined }

export class ShapeTextReader {
  readonly #input: OdfInput;
  readonly #options: ShapeTextOptions;
  readonly #spans = new Map<string, CharacterProps>();
  readonly #inline: InlineReader;

  constructor(input: OdfInput, options: ShapeTextOptions = {}) {
    this.#input = input;
    this.#options = options;
    this.#inline = new InlineReader({
      span: (name, props) => {
        const all = { ...props, ...this.#span(name) };
        this.#origins.set(all, { below: props, own: () => this.#input.styles.merged(name ? this.#input.styles.find('text', name) : undefined, TEXT)?.attributes });
        return all;
      },
      eastAsian: (props) => this.#eastAsian(props),
      element: (element, props, reader) => this.#element(element, props, reader),
    });
  }
  // Where formatting is from, whose attributes also say what East Asian text looks like. Little text needs them.
  readonly #origins = new WeakMap<CharacterProps, { readonly below?: CharacterProps; readonly own: () => Attributes | undefined }>();
  #eastAsian(props: CharacterProps): CharacterProps | undefined {
    const layers: (Attributes | undefined)[] = [];
    for (let origin = this.#origins.get(props); origin; origin = origin.below && this.#origins.get(origin.below)) layers.unshift(origin.own());
    return eastAsianProps(Object.assign({}, ...layers));
  }
  #numbers = new NumbersRead();

  read(parent: XmlElement): RichText {
    const blocks: Paragraph[] = [];
    this.#numbers = new NumbersRead();
    this.#blocks(parent, blocks, undefined, 0);
    return { blocks: blocks.length ? blocks : [paragraph()] };
  }

  #blocks(parent: XmlElement, blocks: Paragraph[], item: ListItem | undefined, depth: number): void {
    let list = item;
    for (const element of elements(parent)) {
      const { name, attributes } = element;
      if (name === 'text:p' || name === 'text:h') blocks.push(this.#paragraph(element, list));
      else if (name === 'text:list' && depth < 20) {
        const own = this.#input.styles.named('text:list-style', attributes['text:style-name']) ?? list?.style ?? this.#options.list ?? USUAL_LIST, level = list ? list.level + 1 : 0;
        for (const inner of elements(element)) {
          if (inner.name === 'text:list-item' || inner.name === 'text:list-header') this.#blocks(inner, blocks, { style: own, level, bullet: inner.name === 'text:list-item', start: integer(inner.attributes['text:start-value']) }, depth + 1);
        }
      } else if (name === 'text:section' || name === 'text:numbered-paragraph') this.#blocks(element, blocks, list, depth + 1);
      else continue;
      // Only what comes first in an item has the bullet.
      if (list) list = { ...list, bullet: false };
    }
  }

  #paragraph(element: XmlElement, list: ListItem | undefined): Paragraph {
    const { styles } = this.#input, style = styles.find('paragraph', element.attributes['text:style-name']);
    const { extra: _, lineHeight: __, ...lines } = readParagraph(styles.merged(style, PARAGRAPH));
    const character = { ...this.#look(style) }, level = Math.min(list?.level ?? 0, 8), hyphens = hyphensIn(styles.merged(style, TEXT));
    let props: ParagraphProps = hyphens.suppressHyphens === false || this.#options.divides ? { ...lines, ...hyphens } : lines;
    if (list) {
      const found = isNumbered(numberingOf(style, this.#input) ?? this.#options.numbering?.(list.level), this.#input) ? readBullet(levelOf(list.style, list.level), this.#input) : undefined;
      const { indentStart, indentFirst } = this.#options.indents?.(list.level) ?? {}, lined = { ...(indentStart !== undefined && { indentStart }), ...(indentFirst !== undefined && { indentFirst }), ...props };
      props = found ? withRoom(lined, found, this.#input.file, list.bullet && found.bullet.type !== 'none') : lined;
      const bullet = this.#numbers.next(level, (list.bullet && found?.bullet) || { type: 'none' }, list.start);
      props = { ...props, ...(bullet && { bullet }), ...(level && { level }) };
    } else {
      if (this.#options.plain) props = { ...this.#options.plain, ...props };
      this.#numbers.next(0, undefined);
    }
    this.#origins.set(character, { own: () => ({ ...this.#options.attributes?.(level), ...styles.merged(style, TEXT)?.attributes }) });
    this.#inline.read(element, character);
    const content = this.#inline.take();
    // A paragraph that is empty has its size from the span in it, if there is one, and an empty line at its end that of the break before.
    const span = content.length ? undefined : [...elements(element, 'text:span')][0], last = content.at(-1);
    if (last && 'text' in last && last.text?.endsWith('\v')) return paragraph(content, props, last.props);
    return paragraph(content, props, span ? { ...character, ...this.#span(span.attributes['text:style-name']) } : last && equal(last.props, character) ? undefined : character);
  }

  #field({ name, attributes }: XmlElement): string | undefined {
    if (name === 'text:page-number') return 'slidenum';
    const usual = name === 'text:date' ? 'datetime1' : name === 'text:time' ? 'datetime10' : undefined;
    return usual && attributes['text:fixed'] !== 'true' ? fieldOfCode(formatCode(attributes['style:data-style-name'], this.#input.styles), usual) : undefined;
  }

  #look(style: OdfStyle | undefined): CharacterProps {
    return plain(readCharacter(this.#input.styles.merged(style, TEXT), characterReader(this.#input, this.#options.size)));
  }
  #span(name: string | undefined): CharacterProps {
    if (!name) return {};
    let props = this.#spans.get(name);
    if (!props) this.#spans.set(name, (props = this.#look(this.#input.styles.find('text', name))));
    return props;
  }

  #element(element: XmlElement, props: CharacterProps, reader: InlineReader): boolean {
    const { name, attributes } = element;
    if (name === 'text:a') {
      const { color = LINK, underline = this.#options.underline ?? 'none' } = props;
      const linked = { ...props, color, underline, link: { ...linkTo(attributes['xlink:href'] ?? '', this.#input, attributes['office:name']), color: 'text' } } as const;
      this.#origins.set(linked, { below: props, own: () => undefined });
      reader.read(element, linked);
      return true;
    }
    const shown = this.#options.fields?.(element), field = shown === undefined ? this.#field(element) : undefined;
    if (field || typeof shown === 'object') {
      reader.embed((field ? { type: 'field', field, text: textContent(element) } : shown) as TextField, props);
      return true;
    }
    if (typeof shown === 'string') reader.literal(shown, props);
    return shown !== undefined || name === 'office:annotation' || name === 'office:annotation-end' || name === 'text:note' || name === 'text:bookmark' || name.startsWith('draw:');
  }
}

// All that the style of a shape and those below it say of its text.
export const attributesOf = (style: OdfStyle | undefined, input: Pick<OdfInput, 'styles'>): Attributes =>
  Object.assign({}, child(defaultsOf(style, input), TEXT)?.attributes, ...textLayers(style, input).map(({ element }) => child(element, TEXT)?.attributes));

export function readShapeText(element: XmlElement, style: OdfStyle | undefined, input: OdfInput): ShapeText {
  const listStyle = readTextStyle(style, input);
  const { character, paragraph: about = {} } = listStyle.base ?? {}, reader = new ShapeTextReader(input, { size: character?.size, underline: character?.underline, divides: about.suppressHyphens === false, indents: () => about, numbering: () => numberingOf(style, input), attributes: () => attributesOf(style, input) });
  return { text: reader.read(element), body: bodyOf(style, input), ...(listStyle && { listStyle }) };
}

export function bodyOf(style: OdfStyle | undefined, input: OdfInput): TextBody {
  const columns = input.styles.properties(style, 'style:graphic-properties').flatMap((layer) => [...elements(layer, 'style:columns')]).at(-1);
  return readBody(graphicOf(style, input), input.styles.attributes(style, PARAGRAPH), columns);
}

export const hasText = (element: XmlElement): boolean => {
  for (const { name, children } of elements(element)) if ((name === 'text:p' && children.length > 0) || name === 'text:list' || name === 'text:h' || name === 'loext:table') return true;
  return false;
};
