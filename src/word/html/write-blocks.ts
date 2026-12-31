// The paragraphs of a text as HTML, with the elements that HTML has around several of them: lists, quotations, code, and
// boxes for borders that go around all.
import { entryOf, setEntries } from '../../core/entries.ts';
import { cssString, html } from '../../core/html/write.ts';
import type { XmlElement, XmlNode } from '../../core/package/xml.ts';
import { equal } from '../../core/equal.ts';
import { symbolText } from '../../core/fonts/symbols.ts';
import type { BorderLine, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { BookmarkStart, InlineDrawing, Table } from '../model.ts';
import { labelsOf, resolveParagraph, resolveRun, shadingColor, type Label, type Place, type ResolvedParagraph, type TextLabels } from '../resolve/index.ts';
import { toHex } from '../../core/color.ts';
import { append, maxOf, minOf } from '../../core/lists.ts';
import { CODE_RUN } from './write-inline.ts';
import { characterCss, different, fontOfCode, inheritedCss, lineText, points, sides, spaceOf, written, type Css } from './write-look.ts';
import { writeTable, type CellText } from './write-table.ts';
import type { Page } from './write.ts';

const NOWHERE: Place = {};
const NOTHING: Css = {};

// One paragraph, before it is decided what stands around it.
interface Item {
  readonly block: Paragraph;
  readonly paragraph: ResolvedParagraph;
  readonly label?: Label;
  readonly before: number | 'auto';        // the space above, see `together`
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
      if (!isRest) append(result, this.#boxes(together(items), around));
    }
    return result;
  }

  #item(block: Paragraph, place: Place, label: Label | undefined): Item {
    const paragraph = resolveParagraph(this.#page.document, block.props, place), { props } = paragraph, spaces = { before: spaceOf(props.spaceBefore), after: spaceOf(props.spaceAfter) };
    if (!label) return { block, paragraph, ...spaces };
    // The item of a list that shows no sign is only a paragraph, in the place of such an item.
    return label.text.trim() || label.picture !== undefined ? { block, paragraph, label, ...spaces } : { block, paragraph: { ...paragraph, props: { ...props, indentFirst: 0 } }, ...spaces };
  }

  #kind({ paragraph: { style } }: Item): Kind {
    const name = style === undefined ? '' : entryOf(this.#page.document.styles, style)?.name ?? '';
    return CODE.test(name) ? 'code' : QUOTE.test(name) ? 'quote' : undefined;
  }

  // ---- what stands around several ----

  // Paragraphs one after the other with the same borders and indentation have them together, and numbers and lines that
  // hang out are within them too.
  #boxes(items: readonly Item[], around: Css): XmlNode[] {
    if (this.#page.isPlain) return this.#kinds(items, around);
    const result: XmlNode[] = [];
    for (let i = 0; i < items.length;) {
      const from = i, box = boxOf(items[i]!.paragraph.props);
      while (++i < items.length && box && equal(boxOf(items[i]!.paragraph.props), box));
      const hang = minOf(items.slice(from, i).map(({ paragraph: { props } }) => props.indentFirst ?? 0), 0);
      if (!box || (i - from < 2 && !hang)) { while (i < items.length && !boxOf(items[i]!.paragraph.props)) i++; append(result, this.#kinds(items.slice(from, i), around)); continue; }
      const { paragraph: { props } } = items[from]!, inner = items.slice(from, i).map((item): Item => ({ ...item, paragraph: { ...item.paragraph, props: { ...unboxed(item.paragraph.props), ...(hang && { indentStart: -hang }) } } }));
      result.push(html('div', { style: written({ ...margins('auto', outside(props, 'End', this.#page), 'auto', outside(props, 'Start', this.#page) + hang, props.rtl), ...boxCss(props, this.#page) }) }, this.#kinds(inner, around)));
    }
    return result;
  }

  // Lists, and quotations and code with each its own element. What begins where the text of an item does belongs to it.
  #kinds(items: readonly Item[], around: Css, isQuote = false): XmlNode[] {
    const result: XmlNode[] = [], open: OpenList[] = [];
    const close = (to: number): void => { while (open.length > to) { const list = open.pop()!; (open.at(-1)?.items.at(-1)!.nodes ?? result).push(this.#listElement(list)); } };
    for (let i = 0; i < items.length;) {
      const item = items[i]!, { label, paragraph: { props } } = item, kind = isQuote ? undefined : this.#kind(item);
      if (label && kind !== 'quote') {
        const list = this.#listFor(item, label, open, close, around), line = this.#paragraph(item, list.around, list.at = props.indentStart ?? 0), look = lookOfItem(line);
        list.items.push({ label, nodes: [line], first: line, look, around: { ...list.around, ...look }, shift: list.at - list.indent });
        i++;
        continue;
      }
      const start = (props.indentStart ?? 0) - (kind === 'quote' ? props.indentEnd ?? 0 : 0);
      close(open.findLastIndex(({ at }) => Math.abs(at - start) < 1 && !props.indentFirst) + 1);
      const list = open.at(-1), nodes = list?.items.at(-1)!.nodes ?? result, css = list?.items.at(-1)!.around ?? around, inset = list?.at ?? 0;
      const from = i++;
      if (!kind) { nodes.push(this.#paragraph(item, css, inset)); continue; }
      while (i < items.length && this.#kind(items[i]!) === kind && (kind === 'quote' || (!items[i]!.label && isAligned(items[i]!, item)))) i++;
      nodes.push(kind === 'code' ? this.#code(items.slice(from, i), css, inset) : this.#quote(items.slice(from, i), css, inset));
    }
    close(0);
    return result;
  }

  #code(items: readonly Item[], around: Css, inset: number): XmlElement {
    const { document, isPlain, colors } = this.#page, { paragraph } = items[0]!, base = isPlain ? NOTHING : characterCss(resolveRun(document, {}, paragraph), colors);
    const own = isPlain ? NOTHING : different({ ...base, ...inheritedCss(paragraph.props) }, around), css = { ...around, ...own };
    const lines = items.flatMap(({ block, paragraph }, i): XmlNode[] => [...(i ? ['\n'] : []), ...this.#page.inline.write(block.content, paragraph, { around: css, isCode: true })]);
    // The first line end after <pre> does not count.
    if (typeof lines[0] === 'string' && lines[0].startsWith('\n')) lines.unshift('\n');
    const { before } = items[0]!, { after } = items.at(-1)!, style = isPlain ? NOTHING : { ...own, ...fontOfCode(base), ...margins(before, outside(paragraph.props, 'End', this.#page), after, outside(paragraph.props, 'Start', this.#page) - inset, paragraph.props.rtl), ...boxCss(paragraph.props, this.#page) };
    return html('pre', attributesOf(style), html('code', isPlain ? null : { style: 'font:inherit' }, lines));
  }

  #quote(items: readonly Item[], around: Css, inset: number): XmlElement {
    // As far in as all of its paragraphs are.
    const start = minOf(items.map(({ paragraph: { props } }) => props.indentStart ?? 0)), end = minOf(items.map(({ paragraph: { props } }) => props.indentEnd ?? 0));
    const inner = items.map((item): Item => { const { indentStart = 0, indentEnd = 0, ...props } = item.paragraph.props; return { ...item, paragraph: { ...item.paragraph, props: { ...props, indentStart: indentStart - start, indentEnd: indentEnd - end } } }; });
    const { rtl } = items[0]!.paragraph.props, near = points(start - inset), far = points(end);
    return html('blockquote', this.#page.isPlain ? null : { style: written(sides('margin', ['0', rtl ? near : far, '0', rtl ? far : near])) }, this.#kinds(inner, around, true));
  }

  // ---- lists ----

  // The list that an item stands in, begun if there is none yet.
  #listFor({ block, paragraph: { props } }: Item, label: Label, open: OpenList[], close: (to: number) => void, around: Css): OpenList {
    const { level = 0 } = props.list ?? {}, keep = open.findIndex((list) => list.level >= level);
    if (keep >= 0) close(open[keep]!.level === level && isSame(open[keep]!, label) ? keep + 1 : keep);
    const outer = open.at(-1), indent = props.indentStart ?? 0;
    if (outer && outer.level >= level) return outer;
    const list: OpenList = { level, label, indent, at: indent, step: indent - (outer?.at ?? 0), items: [], around: outer?.items.at(-1)!.around ?? around, isRtl: props.rtl ?? false, isLoose: block.props.contextualSpacing === false };
    open.push(list);
    return list;
  }

  #listElement({ level, label, items, indent, step, isRtl, isLoose }: OpenList): XmlElement {
    const { isPlain, lists } = this.#page, { level: { format } } = label, sign = signOf(label), isOrdered = format !== 'bullet' && format !== 'none', first = label.numbers.at(-1) ?? 1, css: Record<string, string> = {}, type = isOrdered ? entryOf(TYPES, format) : undefined;
    if (!isPlain) {
      // Numbers hang before the text, and would be cut off where there is not enough room beside it.
      const room = isOrdered ? maxOf(items.map(({ label: { text } }) => text.length * LETTER)) - indent : 0;
      setEntries(css, { margin: '0', [isRtl ? 'padding-right' : 'padding-left']: points(Math.max(0, step + Math.max(0, room))) });
      if (!isOrdered && sign !== undefined) css['list-style-type'] = sign;
    }
    const wordList = (own: Label): string => { const name = lists?.of(own, level); return name ? `mso-list:${name}` : ''; };
    const elements = items.map(({ label: own, nodes, first, look, shift }, i): XmlElement => {
      const number = own.numbers.at(-1) ?? 1, before = i ? items[i - 1]!.label.numbers.at(-1) ?? 1 : first === undefined ? 0 : number - 1, value = isOrdered && number !== before + 1 ? { value: String(number) } : {};
      const isUsual = !isOrdered || isPlain || (type !== undefined && own.text === `${own.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')}.` && !/[.)\s]\S/.test(own.text));
      // An item with one paragraph is that paragraph. Else it has the look of its first one, so that the number has it too.
      const only = isTight(nodes, first) && !(isPlain && isLoose), { style: said = '', ...rest } = only ? first.attributes : {};
      const style = [isUsual ? '' : `list-style-type:${cssString(`${own.text} `)}`, only ? said : written(look), wordList(own), isPlain || Math.abs(shift) < 0.05 ? '' : `margin-${isRtl ? 'right' : 'left'}:${points(shift)}`].filter(Boolean).join(';');
      return html('li', { ...value, ...rest, ...(style && { style }) }, only ? [...first.children, ...nodes.slice(1)] : first.name === 'p' ? [withoutLook(first), ...nodes.slice(1)] : nodes);
    });
    return html(isOrdered ? 'ol' : 'ul', { ...(isOrdered && first !== 1 && { start: String(first) }), ...(type && type !== '1' && { type }), ...attributesOf(css) }, elements);
  }

  // ---- paragraphs ----

  // `inset`: how far in the text is already.
  #paragraph({ block, paragraph, before, after, label }: Item, around: Css, inset = 0): XmlElement {
    const page = this.#page, { document, colors, isPlain } = page, { props } = paragraph, name = paragraph.style === undefined ? '' : entryOf(document.styles, paragraph.style)?.name ?? '';
    const outline = props.outlineLevel ?? 9, heading = /^heading ([1-6])$/i.exec(name)?.[1] ?? (outline < 6 && /^(?:title|toc)/i.test(name) === false ? String(outline + 1) : undefined);
    const rule = ruleOf(block, props);
    if (rule) return html('hr', isPlain ? null : { style: written({ border: 'none', 'border-top': lineText(rule, colors), ...margins(before, 0, after, 0), ...rule.css }) });
    const tag = heading !== undefined ? `h${heading}` : 'p', role = heading === undefined && outline < 9 && outline > 5 ? { role: 'heading', 'aria-level': String(outline + 1) } : {}, content = page.inline;
    const id = firstBookmark(block, page), inlines = id === undefined ? block.content : block.content.filter(({ embed }) => embed?.type !== 'bookmarkStart' || (embed as BookmarkStart).name !== id);
    if (isPlain) return html(tag, { ...role, ...(id !== undefined && { id }) }, content.write(inlines, paragraph, { around: heading === undefined ? around : { ...around, 'font-weight': 'bold' } }));

    const keepsSpaces = SPACES.test(block.content.map(({ text, embed }) => text ?? (embed?.type === 'positionedTab' ? '\t' : 'x')).join(''));
    const usual: Css = heading === undefined ? around : { ...around, 'font-weight': 'bold', 'font-size': '' };
    const own = different({ ...this.#textLook(block, paragraph, usual), ...inheritedCss(label ? { ...props, indentFirst: 0 } : props), ...(keepsSpaces && { 'white-space': 'pre-wrap' }) }, usual);
    const css: Css = {
      ...own, ...margins(before, outside(props, 'End', page), after, outside(props, 'Start', page) - inset, props.rtl), ...boxCss(props, page), ...(props.pageBreakBefore && { 'page-break-before': 'always' }), ...(props.keepWithNext && heading === undefined && { 'page-break-after': 'avoid' }),
      ...(props.keepLines && { 'page-break-inside': 'avoid' }),
      ...(props.widowControl === false ? { widows: '1', orphans: '1' } : {
        ...(props.widows !== undefined && { widows: String(Math.max(1, props.widows)) }),
        ...(props.orphans !== undefined && { orphans: String(Math.max(1, props.orphans)) }),
      }),
    };
    const nodes = content.write(inlines, paragraph, { around: { ...usual, ...own } });
    // A paragraph without anything in it would have no height.
    return html(tag, { ...page.named(heading === undefined ? paragraph.style : undefined), ...role, ...(id !== undefined && { id }), ...(props.rtl && { dir: 'rtl' }), ...attributesOf(css) }, nodes.length ? nodes : html('br'));
  }

  // A paragraph has the look that most of its text has: fewer words need elements for theirs, and lines, which are no lower
  // than what their paragraph says, are not too high for small text. Bold is an element, but where all is bold already.
  #textLook({ content, mark = {} }: Paragraph, paragraph: ResolvedParagraph, usual: Css): Css {
    const { document, colors } = this.#page, votes = [...SHARED, ...(usual['font-weight'] === 'bold' ? ['font-weight'] : [])].map((name) => [name, new Map<string | undefined, number>()] as const);
    const own = characterCss(resolveRun(document, {}, paragraph), colors, content.map(({ text = '' }) => text).join('')), hasText = content.some(({ text }) => text !== undefined);
    for (const { text, props } of hasText ? content : [{ text: ' ', props: mark }]) if (text !== undefined) {
      const run = resolveRun(document, props, paragraph), name = entryOf(document.styles, run.props.style ?? '')?.name ?? '';
      if (run.props.hidden || CODE_RUN.test(name)) continue;
      const css = characterCss(run, colors, text), isLink = run.props.link !== undefined || /^(?:followed)?hyperlink$/i.test(name);
      for (const [key, values] of votes) if (key !== 'color' || !isLink) values.set(entryOf(css, key), (values.get(entryOf(css, key)) ?? 0) + text.length);
    }
    const shared = votes.flatMap(([key, values]) => (values.size ? [[key, [...values].reduce((most, each) => (each[1] > most[1] ? each : most))[0]] as const] : []));
    return Object.fromEntries(Object.entries({ ...own, ...Object.fromEntries(shared) }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  }

  // ---- cells ----

  // A paragraph alone in a cell is the cell's text, as far as a cell can look like it.
  #cell(content: RichText, place: Place, labels: TextLabels | undefined, own: Css, around: Css): CellText {
    const { isPlain } = this.#page, nodes = this.text(content, place, labels, { ...around, ...own }), [only] = nodes;
    if (nodes.length === 1 && typeof only === 'object' && 'name' in only && only.name === 'p' && !('role' in only.attributes)) {
      const { style: _, class: _1, ...rest } = only.attributes, css = Object.fromEntries(entriesOf(only));
      const { margin, ...said } = css, isBare = isPlain || (margin === '0' && !Object.keys(said).some((name) => /^(?:margin|border|padding|background|page-break)/.test(name)));
      if (isBare && !Object.keys(rest).length) return { css: said, ...(isPlain && alignOf(this.#page, content, place, own === HEADER)), nodes: only.children.length === 1 && isBreak(only.children[0]) ? [] : only.children };
    }
    return { css: NOTHING, nodes, ...(isPlain && alignOf(this.#page, content, place, own === HEADER)) };
  }
}

function alignOf(page: Page, { blocks: [first] }: RichText, place: Place, isHeader: boolean): { readonly align?: string } {
  const align = isParagraph(first) ? inheritedCss(resolveParagraph(page.document, first.props, place).props)['text-align'] : undefined;
  return align && align !== 'justify' && !(isHeader && align === 'center') ? { align } : {};
}
const isAligned = ({ paragraph: { props: one } }: Item, { paragraph: { props: other } }: Item): boolean => (['align', 'indentStart', 'indentFirst', 'rtl'] as const).every((key) => (one[key] || undefined) === (other[key] || undefined));
const SHARED = ['font-family', 'font-size', 'color', 'letter-spacing'] as const;
const HEADER: Css = { 'font-weight': 'bold', 'text-align': 'center' };

// In a document the space below one paragraph and that above the next are both there, and in a page only the larger one.
function together(items: readonly Item[]): Item[] {
  const isClose = ({ paragraph }: Item, other: Item | undefined): boolean => paragraph.props.contextualSpacing === true && other !== undefined && other.paragraph.style === paragraph.style;
  return items.map((item, i) => {
    const above = items[i - 1], over = above && !isClose(above, item) ? above.after : 0, { before, after } = item;
    return { ...item, before: isClose(item, above) ? 0 : typeof before === 'number' && before > 0 && typeof over === 'number' ? before + over : before, after: isClose(item, items[i + 1]) ? 0 : after };
  });
}

// ---- lists ----

const LETTER = 5; // points, about as wide as one of a number is
interface OpenItem {
  readonly label: Label;
  readonly nodes: XmlNode[];
  readonly first: XmlElement;
  readonly look: Css;                      // of the first paragraph, which the item has for all that is in it
  readonly around: Css;
  readonly shift: number;                  // how much further in than the first one
}
interface OpenList {
  readonly level: number;
  readonly label: Label;
  readonly indent: number;                 // of the text of its first item
  readonly step: number;                   // from that of the item around it
  at: number;                              // that of the last item
  readonly items: OpenItem[];
  readonly around: Css;
  readonly isRtl: boolean;
  readonly isLoose: boolean;               // with space between its items, though the style of lists has none: Markdown's
}

// Lists of the same looks are one, if their numbers go on.
function isSame({ label: { list, level }, items }: OpenList, label: Label): boolean {
  return list === label.list || (equal(level, label.level) && (level.format === 'bullet' || label.numbers.at(-1) === (items.at(-1)?.label.numbers.at(-1) ?? 0) + 1));
}

export const TYPES: Readonly<Record<string, string>> = { decimal: '1', lowerLetter: 'a', upperLetter: 'A', lowerRoman: 'i', upperRoman: 'I' };
const SHAPES: Readonly<Record<string, string>> = { '•': 'disc', '●': 'disc', '\u00b7': 'disc', '': 'none', '▪': 'square', '■': 'square', o: 'circle', '○': 'circle', '◦': 'circle' };
function signOf({ text, level: { character }, picture }: Label): string | undefined {
  const sign = symbolText(character?.font?.symbol ?? character?.font?.latin ?? '', text);
  return picture === undefined ? entryOf(SHAPES, sign) ?? cssString(`${sign} `) : 'disc';
}

// Nothing but its first paragraph, or lists right after that.
const isTight = (nodes: readonly XmlNode[], first: XmlElement): boolean => first.name === 'p' && (nodes.length === 1
  || (/^(?:margin:0)?$/.test(withoutLook(first).attributes.style ?? '') && nodes.slice(1).every((node) => typeof node === 'object' && 'name' in node && /^[ou]l$/.test(node.name))));

// ---- looks ----

const INHERITED = /^(?:font|color|letter-spacing|text|line-height|direction|white-space)/;
const entriesOf = ({ attributes: { style = '' } }: XmlElement): [string, string][] => style.split(';').filter(Boolean).map((each) => [each.slice(0, each.indexOf(':')), each.slice(each.indexOf(':') + 1)]);
// The number of a heading looks as the heading does, and only that.
const lookOfItem = (first: XmlElement): Css => Object.fromEntries(entriesOf(first).filter(([name]) => INHERITED.test(name) && (first.name === 'p' || !/^(?:text|white-space)/.test(name))));
const withoutLook = (first: XmlElement): XmlElement => {
  const { style: _, ...rest } = first.attributes;
  return { ...first, attributes: { ...rest, ...attributesOf(Object.fromEntries(entriesOf(first).filter(([name]) => !INHERITED.test(name)))) } };
};
const SPACES = /\t| {2}|^ | $|\v | \v/;
const attributesOf = (css: Css): Readonly<Record<string, string>> => (Object.keys(css).length ? { style: written(css) } : {});
const isBreak = (node: XmlNode | undefined): boolean => typeof node === 'object' && 'name' in node && node.name === 'br';

function margins(top: number | 'auto', end: number, bottom: number | 'auto', start: number, isRtl = false): Css {
  const vertical = (space: number | 'auto'): string | undefined => (space === 'auto' ? undefined : points(space)), [left, right] = isRtl ? [end, start] : [start, end];
  // What a browser leaves by itself, above and below, is not said.
  if (top === 'auto' || bottom === 'auto') return { ...(top !== 'auto' && { 'margin-top': vertical(top)! }), ...(right && { 'margin-right': points(right) }), ...(bottom !== 'auto' && { 'margin-bottom': vertical(bottom)! }), ...(left && { 'margin-left': points(left) }) };
  return sides('margin', [points(top), points(right), points(bottom), points(left)]);
}
// How far in a paragraph is with the borders beside it: they do not move its text in a document, but stand out.
function outside(props: ParagraphProps, side: 'Start' | 'End', { colors }: Page): number {
  const line = props[`border${side}`], room = line && line.style !== 'none' ? Number.parseFloat(lineText(line, colors)) + (line.space ?? 0) : 0;
  return (props[`indent${side}`] ?? 0) - room;
}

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

// A line across the page: an empty paragraph with a border below, or a drawing that is nothing but such a line.
function ruleOf({ content }: Paragraph, { borderTop, borderBottom, borderStart, borderEnd }: ParagraphProps): (BorderLine & { readonly css?: Css }) | undefined {
  const has = (line: BorderLine | undefined): boolean => line !== undefined && line.style !== 'none';
  if (!content.length) return has(borderBottom) && !has(borderTop) && !has(borderStart) && !has(borderEnd) ? borderBottom : undefined;
  const { rule, drawing } = (content.length === 1 && content[0]!.embed?.type === 'drawing' ? content[0]!.embed : {}) as Partial<InlineDrawing>;
  if (!rule || !drawing) return undefined;
  const { frame } = drawing, fill = 'fill' in drawing ? drawing.fill : undefined, width = rule.percent ? `${Math.round(rule.percent * 100)}%` : frame?.width ? points(frame.width) : undefined;
  const css: Css = !width ? NOTHING : { width, ...(rule.align !== 'right' && { 'margin-right': 'auto' }), ...(rule.align !== 'left' && { 'margin-left': 'auto' }) };
  return { style: 'single', width: frame?.height || 1, ...(fill?.type === 'solid' && { color: fill.color }), css };
}

// The place that a link leads to can be the paragraph itself.
function firstBookmark({ content }: Paragraph, page: Page): string | undefined {
  for (const { text, embed } of content as readonly Inline[]) {
    if (text !== undefined || !embed || !/(?:Start|End)$/.test(embed.type)) return undefined;
    if (embed.type === 'bookmarkStart' && page.isLinked((embed as BookmarkStart).name)) return (embed as BookmarkStart).name;
  }
  return undefined;
}
