// The text of a cell: paragraphs, with spans where a part of it looks different. White space counts here, as it does for
// LibreOffice, though by the standard it would collapse.
import { entryOf } from '../../core/entries.ts';
import { characterReader } from '../../core/odf/text.ts';
import { readCharacter } from '../../core/odf/character.ts';
import type { OdfStyles } from '../../core/odf/styles.ts';
import { amount } from '../../core/odf/values.ts';
import { equal } from '../../core/equal.ts';
import { isElement, own, textContent, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { Inline, RichText } from '../../core/text/text.ts';
import type { CellFont } from '../model.ts';
import { richOf } from '../xlsx/strings.ts';
import { cellFont } from './formats.ts';
import { linkOf } from './links.ts';

const NONE: CharacterProps = {};
const MOST_SPACES = 32_767, MOST_KNOWN = 2 ** 16;

export interface CellText {
  readonly value: string | RichText;
  readonly link?: { readonly href: string; readonly title?: string };
}

export class TextReader {
  readonly #styles: OdfStyles;
  readonly #spans = new Map<string, CharacterProps>();
  readonly #known = new Map<string, string>();

  constructor(styles: OdfStyles) {
    this.#styles = styles;
  }

  // A text for keeping, which does not hold on to the file that it was cut out of. Many are in a lot of cells.
  keep(text: string): string {
    const known = this.#known.get(text);
    if (known !== undefined) return known;
    const copy = own(text);
    if (this.#known.size < MOST_KNOWN) this.#known.set(copy, copy);
    return copy;
  }

  // Of the paragraphs in an element; `font` is that of the cell.
  read(element: XmlElement, font: CellFont = {}): CellText | undefined {
    const [first] = element.children;
    // Nearly all cells are this simple
    if (element.children.length === 1 && isElement(first) && first.name === 'text:p' && first.children.length === 1 && typeof first.children[0] === 'string') return { value: clean(first.children[0]) };
    const runs: Inline[] = [], links: { readonly href: string; readonly title?: string }[] = [];
    let paragraphs = 0;
    const visit = (node: XmlElement, props: CharacterProps): void => {
      for (const inner of node.children) {
        if (typeof inner === 'string') { runs.push({ text: this.keep(clean(inner)), props }); continue; }
        if (!isElement(inner)) continue;
        const { name, attributes } = inner;
        if (name === 'text:s') runs.push({ text: ' '.repeat(amount(attributes['text:c'], MOST_SPACES) ?? 1), props });
        else if (name === 'text:tab') runs.push({ text: '\t', props });
        else if (name === 'text:line-break') runs.push({ text: '\n', props });
        else if (name === 'text:span') visit(inner, this.#span(attributes['text:style-name'], props, font));
        else if (name === 'text:a') {
          const href = own(attributes['xlink:href'] ?? ''), title = attributes['office:title'] && own(attributes['office:title']);
          links.push({ href, ...(title && { title }) });
          visit(inner, href ? { ...props, link: linkOf(href, title) } : props);
        } else if (name === 'text:ruby') { for (const base of inner.children) if (isElement(base) && base.name === 'text:ruby-base') visit(base, props); }
        else if (!/^(office:annotation|draw:|dr3d:|text:note$)/.test(name)) visit(inner, props);
      }
    };
    const blocks = (parent: XmlElement): void => {
      for (const node of parent.children) {
        if (!isElement(node)) continue;
        if (node.name === 'text:p' || node.name === 'text:h') {
          if (paragraphs++) runs.push({ text: '\n', props: runs.at(-1)?.props ?? NONE });
          visit(node, NONE);
        } else if (/^text:(list|list-item|list-header|section)$/.test(node.name)) blocks(node);
      }
    };
    blocks(element);
    if (!paragraphs) return undefined;
    const [link] = links;
    // A link that is all of the text is the cell's
    if (links.length === 1 && runs.every(({ props }) => props.link)) for (const [i, { text, props: { link: _, ...props } }] of runs.entries()) runs[i] = { text, props: Object.keys(props).length ? props : NONE };
    const isPlain = runs.every(({ props }) => props === NONE);
    return { value: isPlain ? runs.map(({ text }) => text).join('') : richOf(runs), ...(link?.href && { link }) };
  }

  // What a span says beyond what it is in and the cell has.
  #span(name: string | undefined, around: CharacterProps, font: CellFont): CharacterProps {
    if (!name) return around;
    let own = this.#spans.get(name);
    if (!own) this.#spans.set(name, (own = lookOf(readCharacter(this.#styles.merged(this.#styles.find('text', name), 'style:text-properties'), characterReader({ styles: this.#styles }, undefined, false)))));
    const all = around === NONE ? own : { ...around, ...own };
    const entries = Object.entries(all).filter(([key, value]) => (key === 'font' ? all.font?.latin !== font.font?.latin : !equal(value, font[key as keyof CellFont] ?? entryOf(USUAL, key))));
    return entries.length === Object.keys(all).length ? all : entries.length ? Object.fromEntries(entries) : NONE;
  }
}

// Parts of a text can have more than cells.
function lookOf(props: CharacterProps): CharacterProps {
  const { spacing, emphasis, caps, underlineColor } = props;
  const all = {
    ...cellFont(props) as CharacterProps | undefined, ...(spacing && { spacing }), ...(emphasis && { emphasis }), ...(caps && caps !== 'none' && { caps }),
    ...(underlineColor && { underlineColor }),
  };
  return Object.keys(all).length ? all : NONE;
}

const USUAL: Readonly<Record<string, unknown>> = { bold: false, italic: false, underline: 'none', strike: 'none', script: 'normal', shadow: false, outline: false, color: { auto: true } };

// Lines in the file are not lines in the cell.
const clean = (text: string): string => (/[\n\r\t]/.test(text) ? text.replace(/(?:(?<! ) +)?[\n\r\t][ \t\n\r]*/g, ' ') : text);

export const plainOf = (element: XmlElement): string => {
  let out: string | undefined;
  for (const node of element.children) if (isElement(node) && node.name === 'text:p') out = out === undefined ? textContent(node) : `${out}\n${textContent(node)}`;
  return out ?? '';
};
