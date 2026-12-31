// The blocks of a text → paragraphs, headings, lists, tables, sections and indexes (§5). A few things that are paragraphs
// or marks in Word are something else there: drop caps are a property of the paragraph after them, paragraphs in frames
// and tables that text runs around are in text boxes, and what was deleted is not in the text.
import { equal } from '../../core/equal.ts';
import { append } from '../../core/lists.ts';
import { closed } from '../../core/odf/inline.ts';
import { restoreElement, parseKept } from '../../core/odf/kept.ts';
import { writeGraphicStyle } from '../../core/odf/look.ts';
import { round, toLength } from '../../core/odf/values.ts';
import { child, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { ParagraphProps, TabStop, TextDirection } from '../../core/text/properties.ts';
import { COLUMN_BREAK, isParagraph, PAGE_BREAK, paragraph, type Block, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { frameOf, type Anchor, type ControlStart, type FrameProps, type PositionedTab, type Table } from '../model.ts';
import { resolveParagraph, type Label, type Place } from '../resolve/index.ts';
import { frameStyle } from '../../core/odf/shapes-write.ts';
import { writeAnchor } from './anchors.ts';
import { writeColumns } from './columns.ts';
import { isHidden } from './context.ts';
import { dropCapOf } from './drop-caps.ts';
import { deletionOf, sameRevision } from './write-changes.ts';
import { isOnlyEnd } from './ends.ts';
import { DIRECTIONS } from './read-table.ts';
import type { OdtTarget } from './write-context.ts';
import { findIndex, writeIndex } from './write-indexes.ts';
import { InlineWriter, without, type Gone } from './write-inline.ts';
import { ListNest, type ListPlace, type Numbering } from './write-lists.ts';
import type { ParagraphExtras, WrittenParagraph } from './write-styles.ts';
import { writeTable } from './write-table.ts';

interface Directed { readonly direction?: TextDirection | undefined }

export type FirstBlock = Pick<ParagraphExtras, 'attributes' | 'paragraph'>; // what begins with it: a page, a number for it

export const writeStory = (text: RichText, target: OdtTarget, place?: Place): XmlElement[] => new TextWriter(target, place).write(text.blocks);

export class TextWriter {
  readonly #target: OdtTarget;
  readonly #place: Place | undefined;
  readonly #nest: ListNest;
  #out: XmlElement[] = [];
  #first: FirstBlock | undefined;
  #waiting: XmlNode[] = [];                // what stands at the start of the next paragraph: frames, marks
  #beside: ParagraphExtras['beside'];      // what is before and after the paragraph

  constructor(target: OdtTarget, place?: Place) {
    this.#target = target;
    this.#place = place;
    this.#nest = new ListNest(target.numbering, this.#listId);
  }

  #listId = (): string => `list${this.#target.shared.count('list')}`;

  write(blocks: readonly Block[], first?: FirstBlock): XmlElement[] {
    this.#out = [];
    this.#first = first;
    const last = blocks.findLastIndex(({ type }) => type !== 'controlEnd'), ending = blocks[last];
    const { section, inCell, inBox, shared: { document, frames } } = this.#target, breaks = { takesMark: document.settings.compatibility['splitPgBreakAndParaMark'] === true, isBody: Boolean(section && !inCell && !inBox) };
    const framed = (block: Block): Block => {
      const frame = isParagraph(block) && block.props.frame === undefined && block.props.style !== undefined && frames.get(block.props.style);
      return frame ? { ...block, props: { ...block.props, frame } } : block;
    };
    const shown = last > 0 && isParagraph(ending) && isOnlyEnd(ending) ? blocks.filter((block) => block !== ending) : blocks;
    this.#blocks(splitBreaks(frames.size ? shown.map(framed) : shown, breaks));
    if (this.#waiting.length) this.#paragraph([paragraph('', { spaceBefore: 0, spaceAfter: 0 })]);
    this.#between();
    return this.#out;
  }

  // Before something that is no paragraph: lists and changes end.
  #between(): void {
    const list = this.#nest.end();
    if (list) this.#out.push(list);
    append(this.#out, this.#target.changes.enter({}));
  }
  #takeFirst(): FirstBlock {
    const first = this.#first;
    this.#first = undefined;
    return first ?? {};
  }

  #blocks(blocks: readonly Block[]): void {
    for (let i = 0; i < blocks.length;) {
      const block = blocks[i]!;
      if (isParagraph(block)) i = this.#paragraphs(blocks, i);
      else if (block.type === 'table') {
        this.#table(block as unknown as Table);
        i++;
      } else if (block.type === 'controlStart') i = this.#control(block as unknown as ControlStart, blocks, i);
      else {
        if (/^(bookmark|comment)/.test(block.type)) append(this.#waiting, this.#inline([{ embed: block, props: {} }], this.#target.look.paragraph(paragraph())));
        i++;
      }
    }
  }

  // The blocks within some element
  #within(blocks: readonly Block[]): XmlElement[] {
    const outer = this.#out;
    this.#between();
    this.#out = [];
    this.#blocks(blocks);
    this.#between();
    const inner = this.#out;
    this.#out = outer;
    return inner;
  }

  // ---- paragraphs ----

  // One, or several that are one thing there. Returns where to go on.
  #paragraphs(blocks: readonly Block[], at: number): number {
    const block = blocks[at] as Paragraph, index = findIndex(blocks, at);
    if (index) return this.#index(blocks, at, index);
    // In a box or a cell paragraphs stay in the text, whatever they say of a frame, as in Word: it writes the place of a floating table into them.
    const frame = frameOf(block.props), next = blocks[at + 1];
    if (frame && !frame.dropCap && !this.#target.inCell && !this.#target.inBox) {
      let end = at + 1;
      for (let other = blocks[end]; isParagraph(other) && equal(other.props.frame, frame); other = blocks[++end]);
      // In there they are in no other, whatever their style says.
      this.#waiting.push(this.#frame({ ...frame, direction: block.props.frameDirection }, blocks.slice(at, end).map((one) => ({ ...(one as Paragraph), props: { ...(one as Paragraph).props, frame: {} } }))));
      return end;
    }
    const cap = dropCapOf(block);
    if (cap && isParagraph(next) && !frameOf(next.props)) {
      const { pageBreakBefore } = block.props, letters = block.content.map((inline): Inline => ({ ...inline, props: without(without(inline.props, 'size'), 'raise') }));
      this.#paragraph([{ ...next, props: { ...next.props, ...(pageBreakBefore && { pageBreakBefore }) }, content: [...letters, ...next.content] }], { dropCap: cap });
      return at + 2;
    }
    // Where the ends of paragraphs were deleted, the rest is one.
    let end = at;
    while (!this.#target.changes.isGone && deletionOf((blocks[end] as Paragraph).mark ?? {}) && isParagraph(blocks[end + 1]) && !frameOf((blocks[end + 1] as Paragraph).props)) end++;
    this.#beside = [blocks[at - 1], blocks[end + 1]];
    this.#paragraph(blocks.slice(at, end + 1) as Paragraph[]);
    return end + 1;
  }

  // What the element says is for the first of the chain. The last one deleted, among the changes, says it for the rest.
  #paragraph(chain: readonly Paragraph[], extras: ParagraphExtras = {}): void {
    const labels = chain.map(this.#target.numbering.labelOf);
    const { look, changes } = this.#target, block = chain[0]!, first = this.#takeFirst(), { mark = {} } = chain.at(-1)!;
    const looks = chain.map((one, i): WrittenParagraph => {
      const { pageBreakBefore } = one.props, breaks = i === 0 && first.attributes ? {} : { 'fo:break-before': startsColumn(one) ? 'column' : pageBreakBefore ? 'page' : pageBreakBefore === false ? 'auto' : undefined };
      return look.paragraph(one, { ...(i === 0 && { ...extras, ...first }), place: this.#place, inShape: this.#target.inShape, beside: this.#beside, tabs: this.#positioned(one), paragraph: { ...breaks, ...(i === 0 && first.paragraph) } });
    });
    const written = looks[0]!;
    const waiting = this.#waiting;
    this.#waiting = [];
    const nodes = [...waiting];
    const { name, attributes, list } = this.#kindOf(block, written, this.#target.numbering, labels[0]);
    this.#content(chain, looks, labels, nodes);
    append(nodes, changes.enter({ ...(mark.inserted && { inserted: mark.inserted }), ...(mark.movedTo && { movedTo: mark.movedTo }) }));
    const element = xml(name, { 'text:style-name': written.style, ...attributes, 'loext:marker-style-name': look.mark(mark, looks.at(-1)!, block.content) }, closed(nodes));
    const done = list ? this.#nest.add(list, element) : this.#nest.end();
    if (done) this.#out.push(done);
    if (!list) this.#out.push(element);
  }

  // Whether it is a heading, and the list it has to be in: numbers of headings need none.
  #kindOf(block: Paragraph, { resolved }: WrittenParagraph, numbering: Numbering, label: Label | undefined): { readonly name: string; readonly attributes: Record<string, string | number | undefined>; readonly list: ListPlace | undefined } {
    const { shared: { lists, document } } = this.#target, level = block.props.outlineLevel ?? resolved.props.outlineLevel, list = numbering.place(resolved.props.list, label), heading = level !== undefined && level >= 0 && level < 9, attributes: Record<string, string | number | undefined> = {};
    let listed = list !== undefined;
    if (heading) {
      attributes['text:outline-level'] = level + 1;
      if (list?.look.outline && list.level === level) {
        // The outline numbers its styles without a list around them.
        const usual = resolveParagraph(document, resolved.style === undefined ? {} : { style: resolved.style }).props.list;
        listed = !(usual?.level === level && lists.look(usual.id) === list.look);
        if (!listed && list.start !== undefined) Object.assign(attributes, { 'text:restart-numbering': 'true', 'text:start-value': list.start });
      } else if (!list && (lists.numbersHeadings(level) || block.props.list === null || (resolved.props.list && !label))) attributes['text:is-list-header'] = 'true';
    }
    return { name: heading ? 'text:h' : 'text:p', attributes, list: listed ? list : undefined };
  }

  // Tabs that find their place by themselves become usual ones, with stops where they would go.
  #positioned({ content }: Paragraph): readonly TabStop[] | undefined {
    const tabs = content.flatMap(({ embed }) => (embed?.type === 'positionedTab' ? [embed as PositionedTab] : [])), { room } = this.#target;
    const places = { left: 0, center: room / 2, right: room } as const, found = new Map(tabs.map(({ align, leader }): [number, TabStop] => {
      const at = round(places[align], 2);
      return [at, { at, align: ({ left: 'start', center: 'center', right: 'end' } as const)[align], ...(leader && leader !== 'none' && { leader: leader as NonNullable<TabStop['leader']> }) }];
    }));
    return found.size ? [...found.values()].sort((a, b) => a.at - b.at) : undefined;
  }

  #inline = (content: readonly Inline[], look: WrittenParagraph, after: readonly XmlNode[] = []): XmlNode[] => new InlineWriter(this.#target, look, writeStory).write(content, after);

  // The text of one paragraph, or of all that is left of several, with marks where some was deleted.
  #content(chain: readonly Paragraph[], looks: readonly WrittenParagraph[], labels: readonly (Label | undefined)[], nodes: XmlNode[]): void {
    const { changes } = this.#target;
    let kept: Inline[] = [], look = looks[0]!, gone: { readonly like: Inline['props']; readonly paragraphs: GoneParagraph[] } | undefined;
    const flushKept = (): void => {
      if (kept.length) append(nodes, this.#inline(kept, look, nodes));
      kept = [];
    };
    const flushGone = (): void => {
      if (!gone) return;
      const { like, paragraphs } = gone, embed: Gone = { type: 'gone', write: () => changes.deletion(deletionOf(like)!, () => this.#deleted(paragraphs)) };
      gone = undefined;
      kept.push({ embed, props: without(like, 'link') });
    };
    const remove = (props: Inline['props'], inlines: readonly Inline[], block: Paragraph): void => {
      if (gone && !(sameRevision(deletionOf(gone.like), deletionOf(props)) && sameRevision(gone.like.inserted, props.inserted))) flushGone();
      gone ??= { like: props, paragraphs: [{ block, look, label: labels[chain.indexOf(block)], content: [] }] };
      append(gone.paragraphs.at(-1)!.content, inlines);
    };
    for (const [i, block] of chain.entries()) {
      const { content, mark = {} } = block;
      for (let j = 0; j < content.length;) {
        const inline = content[j]!, end = endOf(content, j), part = content.slice(j, end);
        if (changes.isGone) append(kept, part);
        else if (part.every(({ props }) => deletionOf(props))) remove(inline.props, part, block);
        else {
          if (inline.text !== undefined || !isMark(inline)) flushGone();
          const left = part.length > 1 ? part.filter(({ props }) => !deletionOf(props)) : part;
          if (left.length < part.length) this.#target.out.warn('What was deleted within a field is left out');
          append(kept, left);
        }
        j = end;
      }
      if (i === chain.length - 1) break;
      remove(mark, [], block);
      flushKept();
      look = looks[i + 1]!;
      gone!.paragraphs.push({ block: chain[i + 1]!, look, label: labels[i + 1], content: [] });
    }
    flushGone();
    flushKept();
  }
  #deleted(paragraphs: readonly GoneParagraph[]): XmlElement[] {
    const numbering = this.#target.numbering.another(), nest = new ListNest(numbering, this.#listId), out: (XmlElement | undefined)[] = [];
    for (const { block, look, label, content } of paragraphs) {
      const { name, attributes, list } = this.#kindOf(block, look, numbering, label), element = xml(name, { 'text:style-name': look.style, ...attributes }, this.#inline(content, look));
      append(out, list ? [nest.add(list, element)] : [nest.end(), element]);
    }
    if (paragraphs.length > 1) this.#target.numbering.passOver(numbering);
    return [...out, nest.end()].filter((element) => element !== undefined);
  }

  // ---- what stands apart ----

  #table(table: Table): void {
    const { floating } = table.props, deleted = table.rows.length ? table.rows[0]!.props.deleted : undefined, write = (text: RichText, target: OdtTarget, place: Place): XmlElement[] => writeStory(text, { ...target, inCell: true }, place);
    const target = { ...this.#target, marks: { open: 0 } };
    if (floating && !this.#target.inBox) {
      // A share of the page's width would be one of the box there: it is the box that has it.
      const { floating: _, ...props } = table.props, { x = { relativeTo: 'column' }, y = { relativeTo: 'paragraph' }, margin, overlap } = floating, share = typeof props.width === 'object' ? props.width.percent : undefined;
      const width = share ? share * target.room : props.width, whole = this.#target.changes.aside(() => writeTable({ ...table, props: { ...props, ...(width !== undefined && { width }) } }, target, this.#place ?? NOWHERE, write, {}, true));
      if (!whole) return;
      const left = whole.indent && !x.align ? { ...x, offset: (x.offset ?? 0) + (props.rtl ? -whole.indent : whole.indent) } : x;
      const anchor: Anchor = { x: left, y, wrap: 'square', ...(overlap === false && { overlap }), ...(this.#target.inCell && { inCell: true }), ...(share && { width: { relativeTo: 'margin', percent: share } }) };
      this.#waiting.push(this.#box(anchor, margin, [whole.element], { width: whole.width }, FLOATING));
      return;
    }
    this.#between();
    const { changes } = this.#target, make = (): XmlElement[] => {
      const written = writeTable(table, target, this.#place ?? NOWHERE, write, this.#takeFirst());
      return written ? [written.element] : [];
    };
    const isGone = deleted && !changes.isGone && table.rows.every(({ props }) => sameRevision(props.deleted, deleted));
    append(this.#out, isGone ? [changes.deletion(deleted, make)] : changes.aside(make));
  }

  #frame({ width, height, x, y, marginX = 0, marginY = 0, wrap, direction }: FrameProps & Directed, blocks: readonly Paragraph[]): XmlElement {
    const inner = this.#target.changes.aside(() => new TextWriter({ ...this.#target, room: width ?? this.#target.room, marks: { open: 0 } }, this.#place).write(blocks));
    const anchor: Anchor = { x: x ?? { relativeTo: 'column', offset: 0 }, y: y ?? { relativeTo: 'paragraph', offset: 0 }, wrap: wrap === 'notBeside' || wrap === 'none' ? 'topAndBottom' : 'square' };
    return this.#box(anchor, { top: marginY, bottom: marginY, start: marginX, end: marginX }, inner, { width, height, direction });
  }

  // A text box without a look of its own
  #box(anchor: Anchor, margin: { readonly top?: number; readonly bottom?: number; readonly start?: number; readonly end?: number } | undefined, content: readonly XmlElement[], { width, height, direction }: Pick<FrameProps, 'width' | 'height'> & Directed, more: Readonly<Record<string, string>> = {}): XmlElement {
    const { out, book, shared } = this.#target, room = margin && { top: margin.top ?? 0, bottom: margin.bottom ?? 0, left: margin.start ?? 0, right: margin.end ?? 0 }, { x, y } = anchor;
    const { attributes, style, place } = writeAnchor({ anchor, ...(room && { margin: room }) }, shared.count('z'), shared), exactly = height?.rule === 'exactly';
    const { graphic } = writeGraphicStyle({ fill: { type: 'none' } }, out, { ...style, 'fo:border': 'none', 'fo:padding': '0pt',
      [direction === 'up' ? 'loext:writing-mode' : 'style:writing-mode']: DIRECTIONS.write(direction) });
    return xml('draw:frame', {
      ...attributes, 'draw:style-name': book.style('graphic', [graphic], { parent: frameStyle('Frame', out) }), 'draw:name': `Frame${shared.count('frame')}`, 'svg:x': x.align ? undefined : toLength(place.x), 'svg:y': y.align ? undefined : toLength(place.y), 'svg:width': width === undefined ? undefined : toLength(width),
      'svg:height': exactly ? toLength(height.points) : undefined, ...more,
    }, xml('draw:text-box', { 'fo:min-height': exactly ? undefined : toLength(height?.points ?? 0), 'fo:min-width': width === undefined ? '0pt' : undefined }, content));
  }

  // ---- sections and indexes ----

  // Controls around paragraphs are sections there, if they have a name or are not to be changed. That around a table of
  // contents is the index itself, with a title before the field.
  #control(control: ControlStart, blocks: readonly Block[], at: number): number {
    const end = endOfControl(blocks, at), inner = blocks.slice(at + 1, end), index = control.kind === 'gallery' ? inner.findIndex((block, i) => isParagraph(block) && findIndex(inner, i)) : -1;
    if (index >= 0 && inner.slice(0, index).every(isParagraph)) {
      const found = findIndex(inner, index)!, next = this.#index(inner, index, found, { title: inner.slice(0, index), name: control.alias });
      this.#blocks(inner.slice(next));
      return end + 1;
    }
    const shell = parseKept(control.extra ?? ''), kept = shell[0]?.name === 'text:section';
    if (!kept && !control.alias && !control.lock && !control.columns) {
      this.#blocks(inner);
      return end + 1;
    }
    const { attributes, children } = kept ? restoreElement(control.extra, this.#target.book)! : xml('text:section'), first = this.#first;
    if (isHidden(attributes)) this.#first = undefined;                                        // what is not shown begins no page
    const content = this.#within(inner), locked = control.lock === 'content' || control.lock === 'both';
    const columns = writeColumns(control.columns, this.#target.room);
    const props = columns && child(shell.find(({ attributes }) => attributes['style:name'] === shell[0]?.attributes['text:style-name']), 'style:section-properties');
    const style = columns ? this.#target.book.style('section', [xml('style:section-properties', props?.attributes, columns, props?.children)]) : attributes['text:style-name'];
    this.#out.push(xml('text:section', { ...attributes, 'text:style-name': style, 'text:name': this.#target.shared.uniqueName('section', control.alias ?? 'Section'), 'text:protected': locked ? 'true' : undefined }, children, content.length ? content : xml('text:p')));
    if (isHidden(attributes)) this.#first = first;
    return end + 1;
  }

  #index(blocks: readonly Block[], at: number, index: NonNullable<ReturnType<typeof findIndex>>, { title = [], name }: { readonly title?: readonly Block[]; readonly name?: string | undefined } = {}): number {
    const field = index.field, { after, body } = index.cut(blocks);
    const heading = title.length ? this.#within(title) : [], content = this.#within(body);
    this.#out.push(writeIndex(field, this.#target, name, heading, content));
    if (after) this.#blocks([after]);
    return Math.max(index.end + 1, at + 1);
  }
}

const NOWHERE: Place = Object.freeze({});
// A box with a table that floats, which goes on on the next page: only then, and only so, LibreOffice lets it.
const FLOATING = { 'text:anchor-type': 'paragraph', 'loext:may-break-between-pages': 'true' };

interface GoneParagraph { readonly block: Paragraph; readonly look: WrittenParagraph; readonly label: Label | undefined; readonly content: Inline[] }

const isMark = ({ embed }: Inline): boolean => /^(bookmark|comment|permission)/.test(embed?.type ?? '');

// Behind the inline here, or behind the end of the field that begins with it
function endOf(content: readonly Inline[], at: number): number {
  if (content[at]!.embed?.type !== 'fieldStart') return at + 1;
  let depth = 0;
  for (let i = at; i < content.length; i++) {
    const type = content[i]!.embed?.type;
    if (type === 'fieldStart') depth++;
    else if (type === 'fieldEnd' && --depth === 0) return i + 1;
  }
  return at + 1;
}

export function endOfControl(blocks: readonly Block[], at: number): number {
  let depth = 0;
  for (let i = at; i < blocks.length; i++) {
    if (blocks[i]!.type === 'controlStart') depth++;
    else if (blocks[i]!.type === 'controlEnd' && --depth === 0) return i;
  }
  return blocks.length;
}

// ---- breaks ----

const startsColumn = ({ content }: Paragraph): boolean => content.find(({ text }) => text !== undefined)?.text?.startsWith(COLUMN_BREAK) ?? false;

// Breaks within a paragraph divide it, for there they are a property of the one after. One at the end is before the next, and
// leaves the end of its own paragraph where it is, unless that is to come along (`takesMark`). After the last in the text of
// a document (`isBody`) there is another page.
export function splitBreaks(blocks: readonly Block[], { takesMark = false, isBody = false } = {}): readonly Block[] {
  if (!blocks.some((block) => isParagraph(block) && block.content.some(({ text }) => text !== undefined && /[\f\x0e]/.test(text)))) return blocks;
  const result: Block[] = [];
  let waiting: Break | undefined;
  for (const block of blocks) {
    if (!isParagraph(block)) {
      const table = waiting === 'page' && block.type === 'table' && !(block as Table).props.floating && tableOnNewPage(block as Table);
      if (table) waiting = undefined;
      result.push(table || block);
      continue;
    }
    const frame = frameOf(block.props);
    if (waiting && frame && !frame.dropCap) {
      result.push(block);
      continue;
    }
    const parts: { readonly before: Break | undefined; readonly content: Inline[] }[] = [{ before: waiting, content: [] }];
    for (const inline of block.content) {
      if (inline.text === undefined || !/[\f\x0e]/.test(inline.text)) {
        parts.at(-1)!.content.push(inline);
        continue;
      }
      inline.text.split(/([\f\x0e])/).forEach((text) => {
        if (text === PAGE_BREAK || text === COLUMN_BREAK) parts.push({ before: text === PAGE_BREAK ? 'page' : 'column', content: [] });
        else if (text) parts.at(-1)!.content.push({ text, props: inline.props });
      });
    }
    waiting = undefined;
    if (parts.length > 1 && !takesMark && !block.props.section && parts.at(-1)!.content.every(isOnlyMark)) {
      const { before, content } = parts.pop()!;
      waiting = before;
      append(parts.at(-1)!.content, content);
    }
    // One with nothing before it is the paragraph's own.
    if (parts.length > 1 && !parts[0]!.before && parts[0]!.content.every(isOnlyMark)) parts.splice(0, 2, { before: parts[1]!.before, content: [...parts[0]!.content, ...parts[1]!.content] });
    parts.forEach(({ before, content }, i) => {
      const { section, pageBreakBefore, ...props } = block.props, own: ParagraphProps = i ? { ...props, spaceBefore: 0, indentFirst: 0, list: null } : { ...props, ...(pageBreakBefore !== undefined && { pageBreakBefore }) };
      result.push({
        ...block, props: { ...own, ...(before === 'page' && { pageBreakBefore: true }), ...(i < parts.length - 1 && { spaceAfter: 0 }), ...(section !== undefined && i === parts.length - 1 && { section }) }, content: before === 'column' ? [{ text: COLUMN_BREAK, props: {} }, ...content] : content,
      });
    });
  }
  if (waiting === 'page' && isBody) result.push(paragraph('', { pageBreakBefore: true }));
  return result;
}
type Break = 'page' | 'column';
const isOnlyMark = ({ text, embed }: Inline): boolean => text === undefined && embed !== undefined && /(Start|End)$/.test(embed.type);
// A break before a table is one before the first paragraph in it.
function tableOnNewPage(table: Table): Table | undefined {
  const [row, ...rows] = table.rows, [cell, ...cells] = row?.cells ?? [], [first, ...blocks] = cell?.content.blocks ?? [];
  if (!isParagraph(first)) return undefined;
  return { ...table, rows: [{ ...row!, cells: [{ ...cell!, content: { blocks: [{ ...first, props: { ...first.props, pageBreakBefore: true } }, ...blocks] } }, ...cells] }, ...rows] };
}
