// Text in shapes and cells of slides and sheets, <text:p> and <text:list> ↔ rich text as core/drawing has it: formatting
// comes from the shape's own style and is given to each paragraph and run directly, and lists are bullets and levels.
import type { ListStyle, TextBody, TextField } from '../drawing/model.ts';
import { equal } from '../equal.ts';
import { cascadeCharacter, cascadeParagraph } from '../drawing/paint/paragraphs.ts';
import { child, elements, isElement, textContent, xml, type XmlElement, type XmlNode } from '../package/xml.ts';
import type { Bullet, CharacterProps, ParagraphProps } from '../text/properties.ts';
import { isEmpty, isParagraph, paragraph, type Inline, type Paragraph, type RichText } from '../text/text.ts';
import { eastAsianProps } from './asian.ts';
import { levelOf, readBullet, withRoom, writeBullets } from './bullets.ts';
import { familyOf, readCharacter, writeCharacter, type CharacterReader } from './character.ts';
import type { OdfInput, OdfTarget, ShapeText } from './context.ts';
import { formatCode } from './data-styles.ts';
import { fieldOfCode } from './date-fields.ts';
import { InlineReader, lastCharacter, writeText } from './inline.ts';
import { linkTo } from './links.ts';
import { graphicOf, readBody } from './look.ts';
import { readParagraph, writeParagraph } from './paragraph.ts';
import { mergeLayers, type OdfStyle } from './styles.ts';
import { integer, round } from './values.ts';

// ---- reading ----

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

// Formatting that the style of a shape gives its text, for all its levels.
export function readTextStyle(style: OdfStyle | undefined, input: OdfInput, lines?: OdfStyle): ListStyle | undefined {
  const defaults = input.styles.default('graphic'), layers = style?.family === 'presentation' || style?.family === 'graphic' ? defaults : undefined;
  const merged = (name: string): XmlElement | undefined => {
    const base = layers && [...elements(layers, name)][0], own = input.styles.merged(style, name);
    return mergeLayers([base && { ...base, children: [] }, own, lines && child(lines.element, name)]);
  };
  const character = plain(readCharacter(merged(TEXT), characterReader(input))), props = plain(readParagraph(merged(PARAGRAPH)));
  return isEmpty(character) && isEmpty(props) ? undefined : { base: { ...(!isEmpty(props) && { paragraph: props }), ...(!isEmpty(character) && { character }) }, levels: [] };
}

export interface ShapeTextOptions {
  readonly size?: number | undefined;      // of the shape's text, for sizes in percent
  readonly fields?: (element: XmlElement) => string | TextField | undefined; // what an element is that only the application knows
  readonly list?: XmlElement | undefined;  // the list style for lists that name none
  readonly indents?: (level: number) => ParagraphProps; // what paragraphs of the shape have that do not say it, without the room for bullets
  readonly plain?: ParagraphProps | undefined; // what a paragraph outside of lists has, in a shape whose style has bullets for the others
}

// The bullets that LibreOffice gives lists whose style is not known.
const USUAL_LIST = xml('text:list-style', null, Array.from({ length: 10 }, (_item, i) => xml('text:list-level-style-bullet', { 'text:level': i + 1, 'text:bullet-char': '●' },
  xml('style:list-level-properties', { 'text:space-before': `${0.6 * i}cm`, 'text:min-label-width': '0.6cm' }), xml('style:text-properties', { 'fo:font-family': 'OpenSymbol', 'style:use-window-font-color': 'true', 'fo:font-size': '45%' }))));

export class ShapeTextReader {
  readonly #input: OdfInput;
  readonly #options: ShapeTextOptions;
  readonly #spans = new Map<string, CharacterProps>();
  readonly #inline: InlineReader;

  constructor(input: OdfInput, options: ShapeTextOptions = {}) {
    this.#input = input;
    this.#options = options;
    this.#inline = new InlineReader({
      span: (name, props) => ({ ...props, ...this.#span(name) }),
      eastAsian: (props) => this.#eastAsian.get(props),
      element: (element, props, reader) => this.#element(element, props, reader),
    });
  }
  readonly #eastAsian = new WeakMap<CharacterProps, CharacterProps>();

  read(parent: XmlElement): RichText {
    const blocks: Paragraph[] = [];
    this.#blocks(parent, blocks, undefined, 0);
    return { blocks: blocks.length ? blocks : [paragraph()] };
  }

  #blocks(parent: XmlElement, blocks: Paragraph[], list: { readonly style: XmlElement | undefined; readonly level: number; readonly bullet: boolean; readonly start?: number } | undefined, depth: number): void {
    for (const element of elements(parent)) {
      const { name, attributes } = element;
      if (name === 'text:p' || name === 'text:h') blocks.push(this.#paragraph(element, list));
      else if (name === 'text:list' && depth < 20) {
        const own = this.#input.styles.named('text:list-style', attributes['text:style-name']) ?? list?.style ?? this.#options.list ?? USUAL_LIST, level = list ? list.level + 1 : 0;
        for (const item of elements(element)) {
          if (item.name !== 'text:list-item' && item.name !== 'text:list-header') continue;
          const first = blocks.length, start = integer(item.attributes['text:start-value']);
          this.#blocks(item, blocks, { style: own, level, bullet: item.name === 'text:list-item', ...(start !== undefined && { start }) }, depth + 1);
          // Only the first paragraph of an item has the bullet.
          for (let i = first + 1; i < blocks.length; i++) if (blocks[i]!.props.level === undefined || blocks[i]!.props.level === level) blocks[i] = withoutBullet(blocks[i]!);
        }
      } else if (name === 'text:section' || name === 'text:numbered-paragraph') this.#blocks(element, blocks, list, depth + 1);
    }
  }

  #paragraph(element: XmlElement, list: { readonly style: XmlElement | undefined; readonly level: number; readonly bullet: boolean; readonly start?: number } | undefined): Paragraph {
    const { styles } = this.#input, style = styles.find('paragraph', element.attributes['text:style-name']);
    let props: ParagraphProps = plain(readParagraph(styles.merged(style, PARAGRAPH)));
    const character = this.#look(style);
    if (list) {
      const found = readBullet(levelOf(list.style, list.level), this.#input);
      if (found) {
        const { indentStart, indentFirst } = this.#options.indents?.(list.level) ?? {};
        props = withRoom({ ...(indentStart !== undefined && { indentStart }), ...(indentFirst !== undefined && { indentFirst }), ...props }, found, this.#input);
      }
      const bullet: Bullet | undefined = !list.bullet ? { type: 'none' } : list.start !== undefined && found?.bullet.type === 'number' ? { ...found.bullet, start: list.start } : found?.bullet;
      props = { ...props, ...(bullet && { bullet }), ...(list.level && { level: Math.min(list.level, 8) }) };
    } else if (this.#options.plain) props = { ...this.#options.plain, ...props };
    this.#inline.read(element, character);
    const content = this.#inline.take();
    // A paragraph that is empty has its size from the span in it, if there is one.
    const span = content.length ? undefined : [...elements(element, 'text:span')][0], last = content.at(-1);
    return paragraph(content, props, span ? { ...character, ...this.#span(span.attributes['text:style-name']) } : last && equal(last.props, character) ? undefined : character);
  }

  #field({ name, attributes }: XmlElement): string | undefined {
    if (name === 'text:page-number') return 'slidenum';
    const usual = name === 'text:date' ? 'datetime1' : name === 'text:time' ? 'datetime10' : undefined;
    return usual && attributes['text:fixed'] !== 'true' ? fieldOfCode(formatCode(attributes['style:data-style-name'], this.#input.styles), usual) : undefined;
  }

  #look(style: OdfStyle | undefined): CharacterProps {
    const element = this.#input.styles.merged(style, TEXT), props = plain(readCharacter(element, characterReader(this.#input, this.#options.size))), other = element && eastAsianProps(element.attributes);
    if (other) this.#eastAsian.set(props, other);
    return props;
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
      const url = attributes['xlink:href'] ?? '';
      reader.read(element, { ...props, link: linkTo(url, this.#input) });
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

const withoutBullet = (block: Paragraph): Paragraph => {
  const { bullet: _, ...props } = block.props;
  return { ...block, props: { ...props, bullet: { type: 'none' } } };
};

export function readShapeText(element: XmlElement, style: OdfStyle | undefined, input: OdfInput, lines?: OdfStyle): ShapeText {
  const listStyle = readTextStyle(style, input, lines);
  const reader = new ShapeTextReader(input, { size: listStyle?.base?.character?.size });
  return { text: reader.read(element), body: bodyOf(style, input), ...(listStyle && { listStyle }) };
}

export function bodyOf(style: OdfStyle | undefined, input: OdfInput): TextBody {
  const columns = input.styles.properties(style, 'style:graphic-properties').flatMap((layer) => [...elements(layer, 'style:columns')]).at(-1);
  return readBody(graphicOf(style, input), input.styles.attributes(style, PARAGRAPH), columns);
}

export const hasText = (element: XmlElement): boolean => {
  for (const { name, children } of elements(element)) if ((name === 'text:p' && children.length > 0) || name === 'text:list' || name === 'text:h') return true;
  return false;
};

// ---- writing ----

export interface ParagraphLook {
  readonly styles: readonly (ListStyle | undefined)[]; // all that the text takes its formatting from, the weakest first
  readonly given?: ListStyle | undefined;               // what of it the styles in the file say already
}

// What is not said already, and what was said on purpose
const beyond = <T extends object>(all: T, given: T, own: T = {} as T): T => {
  const kept = Object.entries(all).filter(([key, value]) => Object.hasOwn(own, key) || !equal(value, (given as Record<string, unknown>)[key]));
  return kept.length === Object.keys(all).length ? all : Object.fromEntries(kept) as T;
};

// Paragraphs with all their formatting, in lists where they have bullets.
export function writeShapeText(text: RichText, target: OdfTarget, { styles, given }: ParagraphLook = { styles: [] }): XmlElement[] {
  const out: XmlElement[] = [], blocks = text.blocks.filter(isParagraph);
  let list: { readonly levels: (Bullet | undefined)[]; readonly items: { readonly level: number; readonly bullet: boolean; readonly element: XmlElement }[] } | undefined;
  const flush = (): void => {
    if (list) out.push(nest(list.items, writeBullets(list.levels, target)));
    list = undefined;
  };
  for (const block of blocks) {
    const level = block.props.level ?? 0, props = cascadeParagraph(styles, level, block.props), inherited = cascadeCharacter(styles, level);
    const { bullet } = props, shown = bullet?.type && bullet.type !== 'none', known_ = given && { paragraph: cascadeParagraph([given], level, {}), character: cascadeCharacter([given], level) };
    const element = writeShapeParagraph(block, known_ ? beyond(props, known_.paragraph, block.props) : props, known_ ? beyond(inherited, known_.character) : inherited, target);
    if (!shown && !level) {
      flush();
      out.push(element);
      continue;
    }
    const known = list?.levels[level], own = shown ? bullet : undefined;
    if (known && own && (JSON.stringify(known) !== JSON.stringify(own))) flush();
    list ??= { levels: [], items: [] };
    if (own) list.levels[level] = own;
    list.items.push({ level, bullet: Boolean(shown), element });
  }
  flush();
  return out;
}

// Items at their levels as lists in lists. What has no bullet is a list's header.
function nest(items: readonly { readonly level: number; readonly bullet: boolean; readonly element: XmlElement }[], style: string): XmlElement {
  const build = (from: number, to: number, level: number): XmlElement => {
    const children: XmlElement[] = [];
    let i = from;
    while (i < to) {
      const { level: own, bullet, element } = items[i]!;
      if (own > level) {
        let end = i;
        while (end < to && items[end]!.level > level) end++;
        const inner = build(i, end, level + 1);
        children.push(xml('text:list-item', null, inner));
        i = end;
      } else {
        children.push(xml(bullet ? 'text:list-item' : 'text:list-header', null, element));
        i++;
      }
    }
    return xml('text:list', level === 0 ? { 'text:style-name': style } : null, children);
  };
  // A header can only be the first in a list: further on it is an item whose number is not shown.
  return tidy(build(0, items.length, 0));
}
const tidy = (list: XmlElement): XmlElement => ({
  ...list, children: list.children.map((node, i) => (!isElement(node) ? node : { ...node, name: i && node.name === 'text:list-header' ? 'text:list-item' : node.name, children: node.children.map((inner) => (isElement(inner) && inner.name === 'text:list' ? tidy(inner) : inner)) })),
});

const size = (props: CharacterProps): number | undefined => props.size;

function writeShapeParagraph(block: Paragraph, props: ParagraphProps, inherited: CharacterProps, target: OdfTarget): XmlElement {
  const { out, book } = target, writer = { font: (family: string): string => out.font(family), rgb: out.rgb.bind(out) };
  const style = (own: CharacterProps | undefined): XmlElement | undefined => {
    const all = { ...inherited, ...own, ...(own?.font && { font: { ...inherited.font, ...own.font } }) };
    return writeCharacter(all, { ...writer, ...(size(all) && { size: size(all)! }) });
  };
  const { bullet: _, level: __, ...plainProps } = props;
  const name = book.style('paragraph', [writeParagraph({ ...plainProps, ...lineSpaces(props, inherited, block) }, writer), style(block.mark ?? block.content.at(-1)?.props)]);
  return xml('text:p', { 'text:style-name': name }, writeInlines(block.content, (own) => book.style('text', [style(own)])));
}

// Space counted in lines is so much of the size of the text.
function lineSpaces({ spaceBefore, spaceAfter }: ParagraphProps, inherited: CharacterProps, block: Paragraph): Pick<ParagraphProps, 'spaceBefore' | 'spaceAfter'> {
  const line = (block.content[0]?.props.size ?? inherited.size ?? 18) * 1.2;
  const points = (space: ParagraphProps['spaceBefore']): number | undefined => (typeof space === 'object' ? round(space.lines * line, 2) : typeof space === 'number' ? space : undefined);
  const [before, after] = [points(spaceBefore), points(spaceAfter)];
  return { ...(before !== undefined && { spaceBefore: before }), ...(after !== undefined && { spaceAfter: after }) };
}

function writeInlines(content: readonly Inline[], style: (props: CharacterProps) => string | undefined): XmlNode[] {
  const nodes: XmlNode[] = [];
  for (const { text, embed, props } of content) {
    const inner = text === undefined ? (embed?.type === 'field' ? [writeField(embed as TextField)] : []) : writeText(text, lastCharacter(nodes));
    if (!inner.length) continue;
    const name = style(props), { link } = props, span = name ? xml('text:span', { 'text:style-name': name }, inner) : undefined;
    const target = link?.url ?? (link?.anchor === undefined ? undefined : `#${link.anchor}`);
    if (target !== undefined) nodes.push(xml('text:a', { 'xlink:href': target, 'xlink:type': 'simple' }, span ?? inner));
    else if (span) nodes.push(span);
    else nodes.push(...inner);
  }
  return nodes;
}

function writeField({ field, text }: TextField): XmlNode {
  if (field === 'slidenum') return xml('text:page-number', null, text || '<number>');
  if (/^datetime([1-9]|FigureOut)?$/.test(field)) return xml('text:date', { 'text:fixed': 'false' }, text);
  if (/^datetime1\d$/.test(field)) return xml('text:time', { 'text:fixed': 'false' }, text);
  return text;
}
