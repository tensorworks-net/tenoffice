// The paragraphs of a text as HTML, with the elements that HTML has around several of them: lists, quotations, code, and
// boxes for borders that go around all.
import { html } from '../../core/html/write.ts';
import type { XmlElement, XmlNode } from '../../core/package/xml.ts';
import { equal } from '../../core/equal.ts';
import { symbolText } from '../../core/fonts/symbols.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { BookmarkStart, InlineDrawing, Table } from '../model.ts';
import { labelsOf, resolveParagraph, resolveRun, shadingColor, type Label, type Place, type ResolvedParagraph, type TextLabels } from '../resolve/index.ts';
import { toHex } from '../../core/color.ts';
import { characterCss, different, inheritedCss, lineText, points, sides, spaceOf, written, type Css } from './write-look.ts';
import { writeTable, type CellText } from './write-table.ts';
import type { Page } from './write.ts';

const NOWHERE: Place = {};
const NOTHING: Css = {};

// One paragraph, before it is decided what stands around it.
interface Item {
  readonly block: Paragraph;
  readonly paragraph: ResolvedParagraph;
  readonly label?: Label;
  readonly before: number | 'auto';        // the space above, as the document has it
  readonly after: number | 'auto';
}

type Kind = 'code' | 'quote' | undefined;
const CODE = /^(?:html preformatted|plain text|macro text|(?:source|preformatted)[ _]?(?:code|text)|code(?:[ _]?block)?)$/i, QUOTE = /^(?:quote|intense quote|block text|quotations?|block ?quote)$/i;

export class BlockWriter {
  readonly #page: Page;
  readonly #around: Css;                   // what the text takes over from the page

  constructor(page: Page, around: Css) {
    [this.#page, this.#around] = [page, around];
  }

  text(text: RichText, place: Place = NOWHERE, labels: TextLabels | undefined = labelsOf(this.#page.document, text), around = this.#around): XmlNode[] {
    const { blocks } = text, result: XmlNode[] = [];
    for (let i = 0; i < blocks.length;) {
      const block = blocks[i]!;
      if (block.type === 'table') { result.push(writeTable(this.#page, block as unknown as Table, place, labels?.tables.get(i), (content, place, labels, isHeader) => this.#cell(content, place, labels, isHeader ? HEADER : NOTHING, around))); i++; continue; }
      if (!isParagraph(block)) { i++; continue; }
      const items: Item[] = [];
      for (let next: Block | undefined = block; isParagraph(next); next = blocks[++i]) items.push(this.#item(next, place, labels?.paragraphs.get(i)));
      // The empty paragraph that a document has to have after a table is nothing on a page.
      const isRest = i === blocks.length && items.length === 1 && blocks.length > 1 && !items[0]!.block.content.length;
      if (!isRest) result.push(...this.#boxes(items, around));
    }
    return result;
  }

  #item(block: Paragraph, place: Place, label: Label | undefined): Item {
    const paragraph = resolveParagraph(this.#page.document, block.props, place), { props } = paragraph;
    return { block, paragraph, ...(label && { label }), before: spaceOf(props.spaceBefore), after: spaceOf(props.spaceAfter) };
  }

  #kind({ paragraph: { style } }: Item): Kind {
    const name = style === undefined ? '' : this.#page.document.styles[style]?.name ?? '';
    return CODE.test(name) ? 'code' : QUOTE.test(name) ? 'quote' : undefined;
  }

  // ---- what stands around several ----

  // Paragraphs one after the other with the same borders and indentation have them together.
  #boxes(items: readonly Item[], around: Css): XmlNode[] {
    if (this.#page.isPlain) return this.#kinds(items, around);
    const result: XmlNode[] = [];
    for (let i = 0; i < items.length;) {
      const from = i, box = boxOf(items[i]!.paragraph.props);
      while (++i < items.length && box && equal(boxOf(items[i]!.paragraph.props), box));
      if (!box || i - from < 2) { while (i < items.length && !boxOf(items[i]!.paragraph.props)) i++; result.push(...this.#kinds(items.slice(from, i), around)); continue; }
      const { paragraph: { props } } = items[from]!, inner = items.slice(from, i).map((item): Item => ({ ...item, paragraph: { ...item.paragraph, props: unboxed(item.paragraph.props) } }));
      result.push(html('div', { style: written({ ...sideMargins(props), ...boxCss(props, this.#page) }) }, this.#kinds(inner, around)));
    }
    return result;
  }

  #kinds(items: readonly Item[], around: Css): XmlNode[] {
    const result: XmlNode[] = [];
    for (let i = 0; i < items.length;) {
      const from = i, kind = this.#kind(items[i]!);
      while (++i < items.length && this.#kind(items[i]!) === kind);
      const part = items.slice(from, i), above = items[from - 1], below = items[i];
      result.push(...(kind === 'code' && !part.some(({ label }) => label) ? this.#code(part, around) : kind === 'quote' ? this.#quote(part, around) : this.#lists(part, around, above, below)));
    }
    return result;
  }

  #code(items: readonly Item[], around: Css): XmlNode[] {
    const { document, isPlain, colors } = this.#page, { paragraph } = items[0]!, base = isPlain ? NOTHING : characterCss(resolveRun(document, {}, paragraph), colors), css = { ...around, ...base };
    const lines = items.flatMap(({ block, paragraph }, i): XmlNode[] => [...(i ? ['\n'] : []), ...this.#page.inline.write(block.content, paragraph, { around: css, isCode: true })]);
    // The first line end after <pre> does not count.
    if (typeof lines[0] === 'string' && lines[0].startsWith('\n')) lines.unshift('\n');
    const { before, after } = this.#ends(items), style = isPlain ? NOTHING : { ...different({ ...base, ...inheritedCss(paragraph.props) }, around), ...margins(before, 0, after, paragraph.props.indentStart ?? 0), ...boxCss(paragraph.props, this.#page) };
    return [html('pre', attributesOf(style), html('code', null, lines))];
  }
  #ends(items: readonly Item[]): { readonly before: number | 'auto'; readonly after: number | 'auto' } {
    return { before: items[0]!.before, after: items.at(-1)!.after };
  }

  #quote(items: readonly Item[], around: Css): XmlNode[] {
    if (this.#page.isPlain) return [html('blockquote', null, this.#lists(items, around))];
    // As far in as all of its paragraphs are.
    const start = Math.min(...items.map(({ paragraph: { props } }) => props.indentStart ?? 0)), end = Math.min(...items.map(({ paragraph: { props } }) => props.indentEnd ?? 0));
    const inner = items.map((item): Item => { const { indentStart = 0, indentEnd = 0, ...props } = item.paragraph.props; return { ...item, paragraph: { ...item.paragraph, props: { ...props, indentStart: indentStart - start, indentEnd: indentEnd - end } } }; });
    const isRtl = items[0]!.paragraph.props.rtl;
    return [html('blockquote', { style: written(sides('margin', ['0', points(isRtl ? start : end), '0', points(isRtl ? end : start)])) }, this.#lists(inner, around))];
  }

  // ---- lists ----

  #lists(items: readonly Item[], around: Css, above?: Item, below?: Item): XmlNode[] {
    const result: XmlNode[] = [], open: OpenList[] = [];
    const close = (to: number): void => {
      while (open.length > to) {
        const list = open.pop()!;
        (open.at(-1)?.items.at(-1)?.nodes ?? result).push(this.#listElement(list));
      }
    };
    items.forEach((item, i) => {
      const { label, paragraph: { props } } = item, neighbors: Neighbors = { above: items[i - 1] ?? above, below: items[i + 1] ?? below };
      if (!label) {
        // One that begins where the text of an item does belongs to it.
        const at = open.findLastIndex(({ indent }) => Math.abs(indent - (props.indentStart ?? 0)) < 1 && !props.indentFirst);
        close(at + 1);
        const list = open.at(-1);
        if (list) list.items.at(-1)!.nodes.push(this.#paragraph(item, list.around, neighbors, list.indent));
        else result.push(this.#paragraph(item, around, neighbors));
        return;
      }
      const { level = 0 } = props.list ?? {}, keep = open.findIndex((list) => list.level >= level);
      if (keep >= 0) close(open[keep]!.level === level && isSame(open[keep]!, label) ? keep + 1 : keep);
      let list = open.at(-1);
      if (!list || list.level < level) {
        const outer = list, indent = props.indentStart ?? 0, inherited = { ...(outer?.around ?? around) };
        open.push((list = { level, label, indent, step: indent - (outer?.indent ?? 0), items: [], around: inherited, isRtl: props.rtl ?? false }));
      }
      const line = this.#paragraph(item, list.around, neighbors, list.indent);
      list.items.push({ label, nodes: [line], first: line });
    });
    close(0);
    return result;
  }

  #listElement({ label, items, step, isRtl }: OpenList): XmlElement {
    const { isPlain } = this.#page, { level: { format } } = label, sign = signOf(label), isOrdered = format !== 'bullet' && format !== 'none', first = label.numbers.at(-1) ?? 1, css: Record<string, string> = {}, type = isOrdered ? TYPES[format] : undefined;
    if (!isPlain) {
      Object.assign(css, { margin: '0', [isRtl ? 'padding-right' : 'padding-left']: points(Math.max(0, step)) });
      if (!isOrdered && sign !== undefined) css['list-style-type'] = sign;
    }
    const elements = items.map(({ label: own, nodes, first }, i): XmlElement => {
      const number = own.numbers.at(-1) ?? 1, before = i ? items[i - 1]!.label.numbers.at(-1) ?? 1 : first === undefined ? 0 : number - 1, value = isOrdered && number !== before + 1 ? { value: String(number) } : {};
      const isUsual = !isOrdered || isPlain || (type !== undefined && own.text === `${own.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')}.` && !/[.)\s]\S/.test(own.text));
      // An item with one paragraph is that paragraph.
      const only = first && isTight(nodes, first), { style: said = '', ...rest } = only ? first.attributes : {}, style = [isUsual ? '' : `list-style-type:'${own.text.replace(/['\\]/g, '\\$&')} '`, only && said !== '' ? said : ''].filter(Boolean).join(';');
      return html('li', { ...value, ...rest, ...(style && { style }) }, only ? [...first.children, ...nodes.slice(1)] : nodes);
    });
    return html(isOrdered ? 'ol' : 'ul', { ...(isOrdered && first !== 1 && { start: String(first) }), ...(type && type !== '1' && { type }), ...attributesOf(css) }, elements);
  }

  // ---- paragraphs ----

  // `inset`: how far in the text is already.
  #paragraph({ block, paragraph, before, after, label }: Item, around: Css, { above, below }: Neighbors, inset = 0): XmlElement {
    const page = this.#page, { document, colors, isPlain } = page, { props } = paragraph, name = paragraph.style === undefined ? '' : document.styles[paragraph.style]?.name ?? '';
    const outline = props.outlineLevel ?? 9, heading = /^heading ([1-6])$/i.exec(name)?.[1] ?? (outline < 6 && /^(?:title|toc)/i.test(name) === false ? String(outline + 1) : undefined);
    if (isRule(block, props)) return html('hr', isPlain ? null : { style: written({ border: 'none', 'border-top': lineText(props.borderBottom!, colors), ...margins(before, 0, after, 0) }) });
    const tag = heading !== undefined ? `h${heading}` : 'p', role = heading === undefined && outline < 9 && outline > 5 ? { role: 'heading', 'aria-level': String(outline + 1) } : {}, content = page.inline;
    const id = firstBookmark(block, page), inlines = id === undefined ? block.content : block.content.filter(({ embed }) => embed?.type !== 'bookmarkStart' || (embed as BookmarkStart).name !== id);
    if (isPlain) return html(tag, { ...role, ...(id !== undefined && { id }) }, content.write(inlines, paragraph, { around: heading === undefined ? NOTHING : { 'font-weight': 'bold' } }));

    const run = resolveRun(document, {}, paragraph), keepsSpaces = SPACES.test(block.content.map(({ text, embed }) => text ?? (embed?.type === 'positionedTab' ? '\t' : 'x')).join(''));
    const base = { ...characterCss(run, colors, block.content.map(({ text = '' }) => text).join('')), ...inheritedCss(label ? { ...props, indentFirst: 0 } : props), ...(keepsSpaces && { 'white-space': 'pre-wrap' }) }, usual: Css = heading === undefined ? around : { ...around, 'font-weight': 'bold', 'font-size': '' };
    // Below one paragraph and above the next are both, in a document. In a page it is the larger one.
    const isClose = (other: Item | undefined): boolean => props.contextualSpacing === true && other !== undefined && other.paragraph.style === paragraph.style;
    const own = isClose(above) ? 0 : before, over = above && !(above.paragraph.props.contextualSpacing && above.paragraph.style === paragraph.style) ? above.after : 0, top = typeof own === 'number' && own > 0 && typeof over === 'number' ? own + over : own, bottom = isClose(below) ? 0 : after;
    const start = (props.indentStart ?? 0) - inset, css: Css = {
      ...different(base, usual), ...margins(top, props.indentEnd ?? 0, bottom, start, props.rtl), ...boxCss(props, page), ...(props.pageBreakBefore && { 'page-break-before': 'always' }), ...(props.keepWithNext && heading === undefined && { 'page-break-after': 'avoid' }),
      ...(props.keepLines && { 'page-break-inside': 'avoid' }),
    };
    const nodes = content.write(inlines, paragraph, { around: { ...around, ...base } });
    // A paragraph without anything in it would have no height.
    return html(tag, { ...role, ...(id !== undefined && { id }), ...(props.rtl && { dir: 'rtl' }), ...attributesOf(css) }, nodes.length ? nodes : html('br'));
  }

  // ---- cells ----

  // A paragraph alone in a cell is the cell's text, as far as a cell can look like it.
  #cell(content: RichText, place: Place, labels: TextLabels | undefined, own: Css, around: Css): CellText {
    const { isPlain } = this.#page, nodes = this.text(content, place, labels, { ...around, ...(isPlain ? {} : own) }), [only] = nodes;
    if (nodes.length === 1 && typeof only === 'object' && 'name' in only && only.name === 'p' && !('role' in only.attributes)) {
      const { style = '', ...rest } = only.attributes, css = Object.fromEntries(style.split(';').filter(Boolean).map((each) => [each.slice(0, each.indexOf(':')), each.slice(each.indexOf(':') + 1)]));
      const { margin, ...said } = css, isBare = isPlain || (margin === '0' && !Object.keys(said).some((name) => /^(?:margin|border|padding|background|page-break)/.test(name)));
      if (isBare && !Object.keys(rest).length) return { css: said, nodes: only.children.length === 1 && isBreak(only.children[0]) ? [] : only.children };
    }
    return { css: NOTHING, nodes };
  }
}
const HEADER: Css = { 'font-weight': 'bold', 'text-align': 'center' };

interface Neighbors { readonly above: Item | undefined; readonly below: Item | undefined }

// ---- lists ----

interface OpenList {
  readonly level: number;
  readonly label: Label;
  readonly indent: number;                 // of its text
  readonly step: number;                   // from that of the list around it
  readonly items: { readonly label: Label; readonly nodes: XmlNode[]; readonly first: XmlElement }[];
  readonly around: Css;
  readonly isRtl: boolean;
}

const isSame = (list: OpenList, label: Label): boolean => list.label.list === label.list || equal(list.label.level, label.level);
const TYPES: Readonly<Record<string, string>> = { decimal: '1', lowerLetter: 'a', upperLetter: 'A', lowerRoman: 'i', upperRoman: 'I' };

const SHAPES: Readonly<Record<string, string>> = { '•': 'disc', '●': 'disc', '\u00b7': 'disc', '': 'none', '▪': 'square', '■': 'square', '\u25aa': 'square', o: 'circle', '○': 'circle', '◦': 'circle' };
function signOf({ text, level: { character }, picture }: Label): string | undefined {
  const sign = symbolText(character?.font?.symbol ?? character?.font?.latin ?? '', text);
  return picture === undefined ? SHAPES[sign] ?? `'${sign.replace(/['\\]/g, '\\$&')} '` : 'disc';
}

// Nothing but its first paragraph, or lists after that.
const isTight = (nodes: readonly XmlNode[], first: XmlElement): boolean => first.name === 'p' && nodes[0] === first && nodes.slice(1).every((node) => typeof node === 'object' && 'name' in node && /^[ou]l$/.test(node.name));

// ---- looks ----

const SPACES = /\t| {2}|^ | $|\v | \v/;
const attributesOf = (css: Css): Readonly<Record<string, string>> => (Object.keys(css).length ? { style: written(css) } : {});
const isBreak = (node: XmlNode | undefined): boolean => typeof node === 'object' && 'name' in node && node.name === 'br';

function margins(top: number | 'auto', end: number, bottom: number | 'auto', start: number, isRtl = false): Css {
  const vertical = (space: number | 'auto'): string | undefined => (space === 'auto' ? undefined : points(space)), [left, right] = isRtl ? [end, start] : [start, end];
  // What a browser leaves by itself, above and below, is not said.
  if (top === 'auto' || bottom === 'auto') return { ...(top !== 'auto' && { 'margin-top': vertical(top)! }), ...(right && { 'margin-right': points(right) }), ...(bottom !== 'auto' && { 'margin-bottom': vertical(bottom)! }), ...(left && { 'margin-left': points(left) }) };
  return sides('margin', [points(top), points(right), points(bottom), points(left)]);
}
const sideMargins = ({ indentStart = 0, indentEnd = 0, rtl }: ParagraphProps): Css => ({ ...(indentStart && { [rtl ? 'margin-right' : 'margin-left']: points(indentStart) }), ...(indentEnd && { [rtl ? 'margin-left' : 'margin-right']: points(indentEnd) }) });

const BOX = ['borderTop', 'borderBottom', 'borderStart', 'borderEnd', 'borderBetween', 'shading', 'indentStart', 'indentEnd', 'rtl'] as const;
function boxOf(props: ParagraphProps): object | undefined {
  const has = [props.borderTop, props.borderBottom, props.borderStart, props.borderEnd].some((line) => line && line.style !== 'none');
  return has ? Object.fromEntries(BOX.map((key) => [key, props[key]])) : undefined;
}
const unboxed = (props: ParagraphProps): ParagraphProps => Object.fromEntries(Object.entries(props).filter(([key]) => !(BOX as readonly string[]).includes(key) || key === 'rtl'));

function boxCss({ borderTop, borderBottom, borderStart, borderEnd, shading, rtl }: ParagraphProps, { colors }: Page): Css {
  const lines = [borderTop, rtl ? borderStart : borderEnd, borderBottom, rtl ? borderEnd : borderStart].map((line) => (line && line.style !== 'none' ? line : undefined)), fill = shadingColor(shading, colors);
  const [top, right, bottom, left] = lines.map((line) => line && lineText(line, colors)), [t, r, b, l] = lines.map((line) => (line?.space ? points(line.space) : undefined));
  return { ...sides('border', [top, right, bottom, left]), ...sides('padding', [t, r, b, l]), ...(fill && { 'background-color': `#${toHex(fill).toLowerCase()}` }) };
}

// A line across the page is an empty paragraph with a border.
const isRule = ({ content }: Paragraph, { borderTop, borderBottom, borderStart, borderEnd }: ParagraphProps): boolean => {
  const has = (line: ParagraphProps['borderTop']): boolean => line !== undefined && line.style !== 'none', drawing = content.length === 1 ? content[0]!.embed as InlineDrawing | undefined : undefined;
  return (!content.length && has(borderBottom) && !has(borderTop) && !has(borderStart) && !has(borderEnd)) || drawing?.rule !== undefined;
};

// The place that a link leads to can be the paragraph itself.
function firstBookmark({ content }: Paragraph, page: Page): string | undefined {
  for (const { text, embed } of content as readonly Inline[]) {
    if (text !== undefined || !embed || !/(?:Start|End)$/.test(embed.type)) return undefined;
    if (embed.type === 'bookmarkStart' && page.isLinked((embed as BookmarkStart).name)) return (embed as BookmarkStart).name;
  }
  return undefined;
}
