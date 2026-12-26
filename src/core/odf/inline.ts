// What stands in a paragraph: text, in which white space collapses (§6.1.2), spans with styles, and other elements, which
// are up to whoever reads: fields, notes, frames, bookmarks.
import { equal } from '../equal.ts';
import { elements, isElement, xml, type XmlElement, type XmlNode } from '../package/xml.ts';
import type { CharacterProps } from '../text/properties.ts';
import { COLUMN_BREAK, LINE_BREAK, OPTIONAL_HYPHEN, PAGE_BREAK, type Embed, type Inline } from '../text/text.ts';
import { hasEastAsian, splitByScript } from './asian.ts';
import { amount } from './values.ts';

export interface InlineHost {
  span(style: string | undefined, props: CharacterProps): CharacterProps; // the formatting in a span, over that around it
  eastAsian?(props: CharacterProps): CharacterProps | undefined;       // what East Asian text has instead, if anything
  element(element: XmlElement, props: CharacterProps, reader: InlineReader): boolean; // false: only what is in it is read
}

const MOST_SPACES = 10_000;

export class InlineReader {
  content: Inline[] = [];
  readonly #host: InlineHost;
  #space = true;                           // white space here is ignored

  constructor(host: InlineHost) {
    this.#host = host;
  }

  read(parent: XmlElement, props: CharacterProps): void {
    for (const node of parent.children) {
      if (typeof node === 'string') this.text(node, props);
      else if (isElement(node)) this.element(node, props);
    }
  }

  element(element: XmlElement, props: CharacterProps): void {
    const { name, attributes } = element;
    if (name === 'text:s') this.literal(' '.repeat(amount(attributes['text:c'], MOST_SPACES) ?? 1), props);
    else if (name === 'text:tab') this.literal('\t', props);
    else if (name === 'text:line-break') {
      if (!attributes['loext:clear'] || !this.#host.element(element, props, this)) this.literal(LINE_BREAK, props);
    } else if (name === 'text:soft-page-break') return;
    else if (name === 'text:span') this.read(element, this.#host.span(attributes['text:style-name'], props));
    else if (!this.#host.element(element, props, this)) this.read(element, props);
  }

  text(text: string, props: CharacterProps): void {
    let clean = /[\t\n\r]| {2}/.test(text) ? text.replace(/[ \t\n\r]+/g, ' ') : text;
    if (this.#space && clean[0] === ' ') clean = clean.slice(1);
    if (!clean) return;
    this.#space = clean.at(-1) === ' ';
    this.#add(clean, props);
  }

  // As it is: spaces that count, tabs, breaks, what a field shows.
  literal(text: string, props: CharacterProps): void {
    if (!text) return;
    this.#space = false;
    this.#add(text, props);
  }

  embed(embed: Embed, props: CharacterProps): void {
    this.#space = false;
    this.content.push({ embed, props });
  }
  // Marks take up no room, so white space goes on over them.
  mark(embed: Embed, props: CharacterProps): void {
    this.content.push({ embed, props });
  }

  #add(text: string, props: CharacterProps): void {
    const other = this.#host.eastAsian && hasEastAsian(text) ? this.#host.eastAsian(props) : undefined;
    if (other) for (const part of splitByScript(text)) this.#push(part.text, part.eastAsian ? { ...props, ...other } : props);
    else this.#push(text, props);
  }
  #push(text: string, props: CharacterProps): void {
    const last = this.content.at(-1);
    if (last?.text !== undefined && (last.props === props || equal(last.props, props))) this.content[this.content.length - 1] = { text: last.text + text, props: last.props };
    else this.content.push({ text, props });
  }

  // Forgets what is before, for a new paragraph.
  take(): Inline[] {
    const { content } = this;
    this.content = [];
    this.#space = true;
    return content;
  }
}

// ---- writing ----

// Text as nodes: spaces that would collapse, tabs and breaks are elements. `after` is the character before it.
export function writeText(text: string, after = ''): XmlNode[] {
  const nodes: XmlNode[] = [];
  let last = after;
  for (const [part] of text.matchAll(/ +|\t|\v|\f|\x0e|\u00ad|[^ \t\v\f\x0e\u00ad]+/g)) {
    if (part[0] === ' ') {
      const plain = last && last !== ' ' && last !== '\t' && last !== LINE_BREAK ? 1 : 0, more = part.length - plain;
      if (plain) push(nodes, ' ');
      if (more) nodes.push(xml('text:s', { 'text:c': more > 1 ? more : undefined }));
    } else if (part === '\t') nodes.push(xml('text:tab'));
    else if (part === LINE_BREAK) nodes.push(xml('text:line-break'));
    else if (part === PAGE_BREAK || part === COLUMN_BREAK) continue;
    else push(nodes, part === OPTIONAL_HYPHEN ? part : part);
    last = part.at(-1)!;
  }
  return nodes;
}
const push = (nodes: XmlNode[], text: string): void => {
  const last = nodes.at(-1);
  if (typeof last === 'string') nodes[nodes.length - 1] = last + text;
  else nodes.push(text);
};

// What a paragraph has in it. A space at its end is one that counts only if it is an element (§6.1.2): Word leaves it out otherwise.
export function closed(nodes: readonly XmlNode[]): readonly XmlNode[] {
  const at = nodes.findLastIndex((node) => !isElement(node) || !MARK.test(node.name)), last = nodes[at];
  if (last === undefined) return nodes;
  const end = typeof last === 'string' && last.endsWith(' ') ? [last.slice(0, -1), xml('text:s')] : [isElement(last) && /^text:(span|a)$/.test(last.name) ? { ...last, children: closed(last.children) } : last];
  return [...nodes.slice(0, at), ...end, ...nodes.slice(at + 1)];
}
const MARK = /-(start|end)$/;              // has a place in the text, and no room

export const lastCharacter = (nodes: readonly XmlNode[]): string => {
  const last = nodes.at(-1);
  if (last === undefined) return '';
  return typeof last === 'string' ? last.at(-1) ?? '' : isElement(last) && (last.name === 'text:span' || last.name === 'text:a') && [...elements(last)].length + last.children.length ? lastCharacter(last.children) : ' ';
};
