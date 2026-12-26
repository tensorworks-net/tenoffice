// What other programs put on the clipboard as HTML, as what a slide can hold: texts, tables and pictures, in the order
// in which they stand on the page. Word and PowerPoint write lists as paragraphs with a sign in front; those are lists
// again.
import type { Media } from '../../../core/document/document.ts';
import { newNumber, pictureFrom } from '../../../core/drawing/edit/index.ts';
import type { DrawingTable, DrawingTableCell } from '../../../core/drawing/model.ts';
import { entryOf } from '../../../core/entries.ts';
import { openPage, type Resource } from '../../../core/html/page.ts';
import { Styles, type Styled } from '../../../core/html/style.ts';
import { cssColor, cssFonts, cssLength } from '../../../core/html/values.ts';
import { maxOf } from '../../../core/lists.ts';
import { elements, isElement, textContent, type XmlElement } from '../../../core/package/xml.ts';
import type { Bullet, CharacterProps, FontNames, Hyperlink, ParagraphProps } from '../../../core/text/properties.ts';
import { isParagraph, paragraph, type Inline, type Paragraph, type RichText } from '../../../core/text/text.ts';

export type HtmlPiece =
  | { readonly text: RichText }
  | { readonly table: DrawingTable }
  | { readonly picture: Media; readonly width?: number; readonly height?: number; readonly description?: string };

export interface HtmlOptions {
  readonly looks?: boolean;                // also fonts, sizes, colors and alignment. Without: what is bold or a link, and lists
  readonly code?: FontNames;               // without looks: the font of code all the same, and the sides that cells of tables are aligned to
  readonly resource?: (url: string) => Resource | undefined; // pictures that the page only refers to, if the application has got them
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const DEFAULTS = 'b,strong,th,h1,h2,h3,h4,h5,h6{font-weight:bold}i,em,cite,var,dfn,address{font-style:italic}u,ins{text-decoration:underline}s,strike,del{text-decoration:line-through}'
  + 'h1{font-size:24pt}h2{font-size:18pt}h3{font-size:14pt}pre,listing,xmp,textarea{white-space:pre}pre,code,tt,kbd,samp{font-family:monospace}sup{vertical-align:super}sub{vertical-align:sub}th,center{text-align:center}'
  + 'ol{list-style-type:decimal}ul,menu,dir{list-style-type:disc}';
const BLOCKS = new Set('address article aside blockquote body center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr html li main menu nav ol p pre section summary ul table tbody thead tfoot tr td th caption'.split(' '));
const UNSEEN = new Set('head script style title template noscript object iframe select input button textarea svg math audio video canvas'.split(' '));
const NUMBERS: Readonly<Record<string, string>> = { decimal: 'arabicPeriod', 'lower-alpha': 'alphaLcPeriod', 'lower-latin': 'alphaLcPeriod', 'upper-alpha': 'alphaUcPeriod', 'upper-latin': 'alphaUcPeriod', 'lower-roman': 'romanLcPeriod', 'upper-roman': 'romanUcPeriod' };
const SIGNS: Readonly<Record<string, string>> = { disc: '•', circle: '○', square: '▪' };
export const HANG = 22.5;

export function piecesOfHtml(source: string | Uint8Array, options?: HtmlOptions): HtmlPiece[] {
  const { root, piecesOf } = openPieces(source, options);
  return piecesOf(root);
}
// The same for whoever wants to go through the page and take it element by element.
export function openPieces(source: string | Uint8Array, options: HtmlOptions = {}): { readonly root: XmlElement; readonly piecesOf: (element: XmlElement) => HtmlPiece[] } {
  const { root, resource } = openPage(source), styles = new Styles(root, DEFAULTS), all: HtmlOptions = { ...options, resource: (url) => resource(url) ?? options.resource?.(url) };
  return { root, piecesOf: (element) => new Reader(styles, all).read(element) };
}

// All of it as one text, for where only that can go. Tables become lines with tabs in them.
export function textOfHtml(source: string | Uint8Array, options: HtmlOptions = {}): RichText {
  const blocks = piecesOfHtml(source, options).flatMap((piece): readonly Paragraph[] => {
    if ('text' in piece) return piece.text.blocks.filter(isParagraph);
    return 'table' in piece ? piece.table.rows.map(({ cells }) => paragraph(cells.flatMap(({ text }, i): Inline[] => [...(i ? [{ text: '\t', props: {} }] : []), ...inOneLine(text)]))) : [];
  });
  return { blocks: blocks.length ? blocks : [paragraph()] };
}
const inOneLine = ({ blocks }: RichText): Inline[] => blocks.filter(isParagraph).flatMap(({ content }, i): Inline[] => [...(i && content.length ? [{ text: ' ', props: {} }] : []), ...content]);

interface Around {
  readonly link?: Hyperlink;
  readonly depth: number;                  // of lists
  readonly item?: { readonly level: number; readonly bullet: Bullet }; // until its first paragraph has it
}

class Reader {
  readonly #styles: Styles;
  readonly #options: HtmlOptions;
  readonly #pieces: HtmlPiece[] = [];
  #paragraphs: Paragraph[] = [];
  #line: Inline[] = [];
  #space: CharacterProps | undefined;      // white space seen, with its looks, that is written if something comes after it
  #props: ParagraphProps = {};

  constructor(styles: Styles, options: HtmlOptions) {
    this.#styles = styles;
    this.#options = options;
  }

  read(root: XmlElement, parent?: Styled): HtmlPiece[] {
    this.#element(root, parent, { depth: 0 });
    this.#endText();
    return this.#pieces;
  }

  #endParagraph(): void {
    const last = this.#line.at(-1);
    if (last?.text?.endsWith('\v')) this.#line[this.#line.length - 1] = { ...last, text: last.text.slice(0, -1) }; // a break at the end only ends the line
    const content = this.#line.filter(({ text }) => text);
    if (this.#line.length) this.#paragraphs.push(paragraph(content, this.#props));
    this.#line = [];
    this.#space = undefined;
  }

  #endText(): void {
    this.#endParagraph();
    while (this.#paragraphs.at(-1)?.content.length === 0) this.#paragraphs.pop();
    while (this.#paragraphs[0]?.content.length === 0) this.#paragraphs.shift();
    if (this.#paragraphs.length) this.#pieces.push({ text: { blocks: this.#paragraphs } });
    this.#paragraphs = [];
  }

  #write(text: string, props: CharacterProps): void {
    if (!text) return;
    const last = this.#line.at(-1);
    if (last && sameProps(last.props, props)) this.#line[this.#line.length - 1] = { ...last, text: last.text! + text };
    else this.#line.push({ text, props });
  }

  #text(source: string, styled: Styled, around: Around): void {
    const props = this.#look(styled, around), text = source.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
    if (/^(?:pre|break-spaces)/.test(styled.style['white-space'] ?? '')) return this.#write(text.replace(/\r\n?|\n/g, '\v'), props);
    const words = text.replace(/[ \t\r\n]+/g, ' ');
    if (words.startsWith(' ') && this.#line.length) this.#space ??= props;
    if (!words.trim()) return;
    if (this.#space && !this.#line.at(-1)?.text?.endsWith('\v')) this.#write(' ', this.#space);
    this.#write(words.trim(), props);
    this.#space = words.endsWith(' ') ? props : undefined;
  }

  #element(element: XmlElement, parent: Styled | undefined, around: Around): void {
    const { name } = element;
    if (UNSEEN.has(name)) return;
    const styled = this.#styles.of(element, parent), { own, style } = styled;
    if (own.display === 'none' || /ignore/i.test(own['mso-list'] ?? '') || style.visibility === 'hidden') return;
    if (name === 'br') { this.#space = undefined; this.#write('\v', this.#look(styled, around)); return; }
    if (name === 'img') return this.#picture(element, styled);
    if (name === 'table' && isTable(element)) return this.#table(element, styled);

    const isBlock = /^(?:block|flex|grid|list-item|table)/.test(own.display ?? '') || (BLOCKS.has(name) && !/^inline/.test(own.display ?? '')), isList = name === 'ul' || name === 'ol' || name === 'menu' || name === 'dir';
    let next = around;
    if (name === 'a' && element.attributes.href && !/^\s*(?:#|javascript:|vbscript:|data:)/i.test(element.attributes.href)) next = { ...next, link: { url: element.attributes.href, ...(element.attributes.title && { tooltip: element.attributes.title }) } };
    if (isList) next = { ...next, depth: around.depth + 1 };
    if (name === 'li') next = { ...next, item: { level: Math.min(8, Math.max(0, around.depth - 1)), bullet: bulletOf(styled) } };
    const office = /\blevel(\d)/.exec(own['mso-list'] ?? '');
    if (office) next = { ...next, item: { level: Number(office[1]) - 1, bullet: officeBullet(element) } };
    if (isBlock) {
      this.#endParagraph();
      this.#props = this.#paragraphProps(styled, next);
    }
    let first = true;
    for (const node of element.children) {
      if (typeof node === 'string') this.#text(node, styled, next);
      else if (isElement(node)) {
        const count = this.#paragraphs.length;
        this.#element(node, styled, next);
        if (isBlock && this.#paragraphs.length > count && !this.#line.length) {
          // Behind something inside of it the block goes on, but its bullet stands only once.
          if (first && next.item) { next = { ...next, item: undefined } as Around; first = false; }
          this.#props = this.#paragraphProps(styled, next);
        }
      }
    }
    if (!isBlock) return;
    if (!this.#line.length && name === 'p' && !element.children.length) this.#line.push({ text: '', props: {} });
    this.#endParagraph();
  }

  #look(styled: Styled, { link }: Around): CharacterProps {
    const { style, own } = styled, props: Mutable<CharacterProps> = {}, weight = style['font-weight'] ?? '';
    if (/^bold|^[6-9]\d\d$/.test(weight)) props.bold = true;
    if (/^(?:italic|oblique)/.test(style['font-style'] ?? '')) props.italic = true;
    for (let at: Styled | undefined = styled; at; at = at.parent) {
      const line = at.own['text-decoration-line'] ?? '';
      if (/underline/.test(line) && !(at.element.name === 'a' && link)) props.underline = /double/.test(at.own['text-decoration-style'] ?? '') ? 'double' : 'single';
      if (/line-through/.test(line)) props.strike = 'single';
      if (/^(?:super|sub)$/.test(at.own['vertical-align'] ?? '') && !props.script) props.script = at.own['vertical-align'] as 'super' | 'sub';
      if (BLOCKS.has(at.element.name)) break;
    }
    if (link) props.link = link;
    const { looks, code } = this.#options;
    if (!looks) return code && style['font-family'] === 'monospace' ? { ...props, font: code } : props;
    const color = cssColor(style.color), [latin] = style['font-family'] ? cssFonts(style['font-family']) : [], behind = cssColor(own['background-color']);
    if (color && !('auto' in color) && !link) props.color = color;
    if (latin) props.font = { latin };
    if (style['font-size']) props.size = Math.round(styled.size * 100) / 100;
    if (behind && !('auto' in behind) && !BLOCKS.has(styled.element.name)) props.highlight = behind;
    return props;
  }

  #paragraphProps({ style }: Styled, { item }: Around): ParagraphProps {
    const props: Mutable<ParagraphProps> = {}, rtl = style.direction === 'rtl', align = style['text-align']?.replace('-webkit-', '') ?? '';
    if (item) {
      if (item.level) props.level = item.level;
      Object.assign(props, { bullet: item.bullet, indentStart: HANG * (item.level + 1), indentFirst: -HANG });
    }
    // Said in any case, for text on slides may be centered by default.
    if (this.#options.looks || (this.#options.code && align)) props.align = isSide(align) ? align : (align === 'end') === rtl ? 'left' : 'right';
    if (rtl) props.rtl = true;
    return props;
  }

  #picture({ attributes: { src, alt, width, height } }: XmlElement, { own }: Styled): void {
    const found = src ? this.#options.resource?.(src) : undefined, wide = cssLength(own.width ?? width), high = cssLength(own.height ?? height);
    if (!found) { if (alt) this.#write(alt, {}); return; }
    this.#endText();
    this.#pieces.push({ picture: pictureFrom(found.data, found.type), ...(wide && { width: wide }), ...(high && { height: high }), ...(alt && { description: alt }) });
  }

  // ---- tables ----

  #table(element: XmlElement, styled: Styled): void {
    this.#endText();
    const rows = [...rowsOf(element, styled, this.#styles)], cells: (DrawingTableCell | undefined)[][] = rows.map(() => []), widths: number[] = [];
    for (const [r, row] of rows.entries()) {
      let column = 0;
      for (const cell of elements(row.element)) {
        if (cell.name !== 'td' && cell.name !== 'th') continue;
        while (cells[r]![column]) column++;
        const own = this.#styles.of(cell, row), wide = Math.min(1000, Math.max(1, Number.parseInt(cell.attributes.colspan ?? '1', 10) || 1)), high = Math.max(1, Math.min(rows.length - r, Number.parseInt(cell.attributes.rowspan ?? '1', 10) || 1));
        const width = cssLength(own.own.width ?? cell.attributes.width);
        if (width && wide === 1) widths[column] = Math.max(widths[column] ?? 0, width);
        for (let i = 0; i < high; i++) for (let j = 0; j < wide; j++) {
          if (cells[r + i]![column + j]) continue;
          cells[r + i]![column + j] = i || j ? { text: EMPTY, merged: i && j ? 'both' : i ? 'down' : 'across' } : { ...this.#cell(cell, own, row), ...(high > 1 && { rowSpan: high }), ...(wide > 1 && { columnSpan: wide }) };
        }
        column += wide;
      }
    }
    const count = maxOf(cells.map((row) => row.length), 0);
    if (!count) return;
    const known = widths.filter(Boolean), usual = known.length ? known.reduce((sum, width) => sum + width, 0) / known.length : 100, isHead = rows[0]!.element.children.some((cell) => isElement(cell) && cell.name === 'th');
    this.#pieces.push({ table: {
      parts: { firstRow: isHead, bandedRows: true }, columns: Array.from({ length: count }, (_, i) => ({ id: newNumber(), width: widths[i] || usual })),
      rows: cells.map((row, r) => ({ id: newNumber(), height: cssLength(rows[r]!.own.height ?? rows[r]!.element.attributes.height) ?? 20, cells: Array.from({ length: count }, (_, i) => row[i] ?? { text: EMPTY }) })),
    } });
  }

  #cell(element: XmlElement, styled: Styled, row: Styled): DrawingTableCell {
    const inner = new Reader(this.#styles, { ...this.#options, resource: () => undefined }).read(element, row);
    const blocks = inner.flatMap((piece): readonly Paragraph[] => ('text' in piece ? piece.text.blocks.filter(isParagraph) : 'table' in piece ? piece.table.rows.map(({ cells }) => paragraph(cells.flatMap(({ text }, i): Inline[] => [...(i ? [{ text: ' ', props: {} }] : []), ...inOneLine(text)]))) : []));
    const text: RichText = blocks.length ? { blocks } : EMPTY;
    if (!this.#options.looks) return { text };
    const color = cssColor(styled.own['background-color']) ?? cssColor(row.own['background-color']), anchor = ({ top: 'top', middle: 'center', bottom: 'bottom' } as const)[styled.own['vertical-align'] ?? ''];
    return { text, ...(color && !('auto' in color) && { fill: { type: 'solid', color } }), ...(anchor && { body: { anchor } }) };
  }
}

const isSide = (align: string): align is 'left' | 'center' | 'right' | 'justify' => ['left', 'center', 'right', 'justify'].includes(align);
const EMPTY: RichText = { blocks: [paragraph()] };
const sameProps = (a: CharacterProps, b: CharacterProps): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

// One with a single cell only puts something somewhere on the page.
const isTable = (table: XmlElement): boolean => {
  let cells = 0;
  const count = (element: XmlElement): void => { for (const inner of elements(element)) { if (inner.name === 'td' || inner.name === 'th') cells++; else if (inner.name !== 'table') count(inner); } };
  count(table);
  return cells > 1;
};

function* rowsOf(element: XmlElement, styled: Styled, styles: Styles): Generator<Styled> {
  for (const inner of elements(element)) {
    if (inner.name === 'tr') yield styles.of(inner, styled);
    else if (/^t(?:head|body|foot)$/.test(inner.name)) yield* rowsOf(inner, styles.of(inner, styled), styles);
  }
}

function bulletOf({ style, element, parent }: Styled): Bullet {
  const type = style['list-style-type'] ?? 'disc', scheme = entryOf(NUMBERS, type);
  if (type === 'none') return { type: 'none' };
  const start = Number.parseInt(parent?.element.attributes.start ?? '', 10), value = Number.parseInt(element.attributes.value ?? '', 10), from = Number.isNaN(value) ? start : value;
  return scheme ? { type: 'number', scheme, ...(from > 1 && { start: from }) } : { type: 'character', text: entryOf(SIGNS, type) ?? '•', font: 'Arial' };
}

// The sign that Office writes in front of a paragraph says what kind of list it is.
function officeBullet(element: XmlElement): Bullet {
  let sign = '';
  const look = (inner: XmlElement): void => { for (const part of elements(inner)) { if (/mso-list:\s*ignore/i.test(part.attributes.style ?? '')) sign ||= textContent(part).trim(); else look(part); } };
  look(element);
  const [, open, number, close] = /^(\(?)([0-9]+|[a-z]+|[A-Z]+)([.)])$/.exec(sign) ?? [];
  if (!number) return { type: 'character', text: /^[\x21-\x7e]?$|[\uf000-\uf0ff]/.test(sign) ? '•' : sign[0]!, font: 'Arial' };
  const kind = /\d/.test(number) ? 'arabic' : /^[ivxl]+$/.test(number) ? 'romanLc' : /^[IVXL]+$/.test(number) ? 'romanUc' : /[a-z]/.test(number) ? 'alphaLc' : 'alphaUc';
  return { type: 'number', scheme: `${kind}${open ? 'ParenBoth' : close === ')' ? 'ParenR' : 'Period'}` };
}
