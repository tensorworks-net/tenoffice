// Makes one page: its headers, then the sections on it one below the other, each in its columns, and the notes. What a
// page comes to depends on nothing but its `PageStart` (and what is in the document from there on), so pages can be made
// one at a time, and an edit costs no more than the pages it changes.
import { entryOf } from '../../core/entries.ts';
import { invertMatrix, type Rect } from '../../core/paint/scene.ts';
import type { HeaderRoom } from '../model.ts';
import { TOLERANCE } from './breaks.ts';
import type { Context, Vertical } from './context.ts';
import { Facts, quoteOf } from './facts.ts';
import { flow, layStory, type Above, type Flowed, type Room, type Stop } from './flow.ts';
import type { PageFacts } from './format.ts';
import { numberLines } from './line-numbers.ts';
import { NoteArea, type NoteReference } from './notes.ts';
import { Obstacles, type Obstacle } from './obstacles.ts';
import { columnBoxes, continues, marginBox, propsOn, variantOf, type ColumnBox, type Section, type Sections } from './sections.ts';
import { turnedRect, turnMatrix, turnOf, verticalOf } from './turn.ts';
import type { Band, Cursor, HeaderFragment, LaidPage, NoteFragment, NoteRest, PageStart, StoryFragment, Totals } from './types.ts';

export const firstPage = ({ list }: Sections): PageStart =>
  ({ section: 0, at: { block: 0 }, fresh: true, hard: true, number: list[0]!.props.pageNumbers?.start ?? 1, lineNumber: 0, notes: [] });

// `totals`: how many pages there are, as far as it is known, for the fields that say so.
export function layPage(context: Context, sections: Sections, start: PageStart, index: number, totals: Totals | undefined): LaidPage {
  const section = sections.list[start.section]!, { settings } = context.document, props = propsOn(section, start.fresh === true);
  const { width, height } = props, number = context.source.pageNumber(start.number, props, start.at.block);
  const margins = marginBox(props, start.number, settings);
  const parity = start.fresh && index > 0 ? props.start : undefined;
  const facts = new Facts(context, section, number, totals, start);
  if ((parity === 'evenPage' && start.number % 2 !== 0) || (parity === 'oddPage' && start.number % 2 === 0)) {
    return {
      index, number, section, facts, width, height, blank: true, body: margins, bands: [], notes: [], separators: [],
      lineNumbers: [], start, reach: start.at.block,
      next: { ...start, number: start.number + 1 },
    };
  }
  const page = { x: 0, y: 0, width, height };
  const variant = variantOf(section, start.fresh === true, start.number, settings);
  const mirrored = settings.mirrorMargins === true && start.number % 2 === 0;
  const lay = (id: string | undefined, top: (height: number) => number) => layHeader(context, facts, id, margins, page, mirrored, top);
  const layBoth = () => {
    facts.styled = facts.quote;
    const both = [lay(section.headers[variant], () => props.headerDistance),
      lay(section.footers[variant], (own) => height - props.footerDistance - (props.footerRoom ? roomOf(props.footerRoom, own) - props.footerRoom.gap : own))] as const;
    facts.styled = undefined;
    return both;
  };
  const [header, footer] = layBoth();
  const top = props.headerRoom ? props.headerDistance + roomOf(props.headerRoom, header?.content.height ?? 0) : header && props.marginTop >= 0 ? Math.max(margins.y, header.content.y + header.content.height) : margins.y;
  const lowest = props.footerRoom ? height - props.footerDistance - roomOf(props.footerRoom, footer?.content.height ?? 0) : footer && props.marginBottom >= 0 ? Math.min(margins.y + margins.height, footer.content.y) : margins.y + margins.height;
  const turn = turnOf(props.direction) && turnMatrix(turnOf(props.direction), width, height), asText = (rect: Rect): Rect =>
    (turn ? turnedRect(invertMatrix(turn), rect) : rect);
  const body = asText({ x: margins.x, y: top, width: margins.width, height: Math.max(lowest - top, 1) });

  const around = [header, footer].flatMap((laid) => laid?.around ?? []);
  const obstacles = new Obstacles(turn ? around.map(({ owner, box }) => ({ owner, box: asText(box), wrap: 'square' })) : around);
  let filled: Filled | undefined;
  while (!(filled = new PageFiller(context, sections, facts, start, body, asText, mirrored, obstacles).fill())
    || obstacles.dismiss()) obstacles.again();
  // Headers that repeat something of the text could not know it before.
  facts.reached = filled.next ?? { ...start, at: { block: Infinity } };
  const [upper, lower] = facts.quoted.length ? layBoth() : [header, footer];
  return {
    index, number, section, facts, width, height, body, start, ...(turn && { turn }),
    ...(upper && { header: { id: upper.id, content: upper.content } }),
    ...(lower && { footer: { id: lower.id, content: lower.content } }), ...filled,
    ...(facts.quoted.length && { quoted: facts.quoted.map((quote) =>
      ({ ...quote, text: quoteOf(context, quote, start.at.block, facts.reached!) })) }),
    ...(facts.usesTotals && { totals: totals ?? 'unknown' }), ...numberLines(context, filled.bands, start.lineNumber, filled.next),
  };
}

const roomOf = ({ least, gap, exact }: HeaderRoom, content: number): number => (exact ? least : Math.max(least, content + gap));

// With what floats in it, for the text of the page to go around.
function layHeader(
  context: Context, facts: PageFacts, id: string | undefined, margins: Rect, page: Rect, mirrored: boolean, top: (height: number) => number,
): HeaderFragment & { readonly around: readonly Obstacle[] } | undefined {
  const text = id === undefined ? undefined : entryOf(context.document.headers, id);
  if (!text) return undefined;
  const lay = (y: number) => layStory({
    context, facts, x: margins.x, y, width: margins.width, height: Infinity, spaceAbove: true,
    surroundings: { page, margin: margins, column: { ...margins, y }, mirrored },
  }, context.source.story(text));
  const heightOf = ({ fragment, bottom }: Flowed): number => (context.olderSpacing.noneBelowHeaders ? bottom : fragment.height);
  let laid = lay(top(0));
  const own = top(heightOf(laid));
  if (own !== top(0)) laid = lay(own); // a footer's floats go by where it begins
  return { id: id!, content: { ...laid.fragment, height: heightOf(laid) }, around: laid.around ?? [] };
}

type Filled = Pick<LaidPage, 'bands' | 'notes' | 'separators' | 'next' | 'reach'>;

type NoteCursor = NonNullable<PageStart['endnotes']>;
interface NoteColumns {
  readonly notes: readonly NoteFragment[];
  readonly height: number;                 // of the longest column
  readonly total: number;                  // of all of them
  readonly notice?: StoryFragment;
  readonly next?: NoteCursor;
}

interface Columns {
  readonly flows: readonly Flowed[];
  readonly areas: readonly NoteArea[];
  readonly tables: readonly Cursor[];
  readonly next?: Cursor;
  readonly stop?: Stop;
}

type Lead = Pick<Room, 'above' | 'spaceTaken' | 'spaceAbove'>; // what the first column has to know of the text above

class PageFiller {
  readonly #context: Context;
  readonly #sections: Sections;
  readonly #facts: PageFacts;
  readonly #start: PageStart;
  readonly #body: Rect;
  readonly #asText: (rect: Rect) => Rect;  // from the page to the coordinates of the text
  readonly #vertical: Vertical;
  readonly #mirrored: boolean;
  readonly #obstacles: Obstacles;
  readonly #bands: Band[] = [];
  readonly #notes: NoteFragment[] = [];
  readonly #separators: StoryFragment[] = [];
  #rests: readonly NoteRest[];
  #tables: readonly Cursor[];              // floating ones that go on
  #y: number;
  #bottom: number;                         // of the room that is left: notes of earlier sections are below it
  #reach = 0;

  constructor(context: Context, sections: Sections, facts: PageFacts, start: PageStart, body: Rect, asText: (rect: Rect) => Rect,
    mirrored: boolean, obstacles: Obstacles) {
    this.#context = context;
    this.#sections = sections;
    this.#facts = facts;
    this.#start = start;
    this.#body = body;
    this.#asText = asText;
    this.#vertical = verticalOf(sections.list[start.section]!.props.direction);
    this.#mirrored = mirrored;
    this.#obstacles = obstacles;
    this.#rests = start.notes;
    this.#tables = start.tables ?? [];
    this.#y = body.y;
    this.#bottom = body.y + body.height;
  }

  fill(): Filled | undefined {
    const { list, starts } = this.#sections, start = this.#start;
    let at = start.at, above: Above | undefined, endnotes = start.endnotes, columnsLeft: readonly ColumnBox[] | undefined, lowest = 0, taken: Pick<PageStart, 'spaceTaken'> | undefined;
    for (let index = start.section; ; index++) {
      const section = list[index]!, following = list[index + 1], to = starts[index + 1]!;
      const hasNotes = this.#context.source.endnotes(index).length > 0, goesOn = following !== undefined && continues(following, section);
      const boxes = columnsLeft ?? columnBoxes(section.props, this.#across(section));
      let before: Above | undefined, broken = false; // broken: by a page break at its end
      if (at.block < to || this.#rests.length || this.#tables.length) { // notes and tables may go on after the text has ended
        // The space below the text above goes with it, but for a single column that this text goes on in.
        const spaced = above && boxes.length > 1 && this.#context.spacesColumns;
        if (above && boxes.length > 1) this.#y += spaced ? this.#together(above, at) : above.after;
        const lead = columnsLeft ? { spaceAbove: true, ...taken } : spaced ? undefined : above ? boxes.length > 1 ? this.#taken(above, at.block) : { above }
          : this.#bands.length ? undefined : { spaceTaken: start.spaceTaken ?? 0 };
        const laid = this.#columns(section, boxes, at, to, lead, goesOn || hasNotes), top = this.#y;
        if (!laid) return undefined;
        this.#settle(section, boxes, laid, goesOn || hasNotes);
        before = laid.flows.at(-1)!.above;
        if (!laid.next && following?.props.start === 'nextColumn' && laid.flows.length < boxes.length) {
          // It goes on in this page's columns, and has its own on the next (word-next-column.docx).
          [columnsLeft, taken, at, this.#y] = [boxes.slice(laid.flows.length), this.#taken(before, to), { block: to }, top];
          lowest = Math.max(lowest, top + heightOf(laid));
          continue;
        }
        this.#y = Math.max(this.#y, lowest);
        columnsLeft = undefined;
        broken = laid.next !== undefined && laid.next.block >= to && following !== undefined;
        if (laid.next && !broken) {
          return this.#goOn(index, { section: index, at: laid.next,
            ...(laid.stop !== 'full' && { hard: true, ...this.#taken(before, laid.next.block) }) });
        }
        if (this.#tables.length && !goesOn) return this.#goOn(index, { section: index, at: { block: to } });
        above = boxes.length === 1 || this.#context.spacesColumns ? before : undefined;
        if (above) this.#y -= boxes.length === 1 ? above.after : heightOf(laid) - Math.max(...laid.flows.map(({ bottom }) => bottom));
      }
      const rest = this.#endnotes(index, boxes, endnotes);
      if (rest) return this.#goOn(index, { section: index, at: { block: to }, endnotes: rest });
      endnotes = undefined;
      at = { block: to };
      if (!following) {
        // Footnotes that are still not done get pages of their own.
        return this.#rests.length ? this.#goOn(index, { section: index, at, endnotes: { index: Infinity, from: { block: 0 } } })
          : this.#done();
      }
      if (!goesOn || broken) {
        const { start: number } = following.props.pageNumbers ?? {};
        return this.#goOn(index, { section: index + 1, at, fresh: true, hard: true, ...(before && this.#taken(before, to)),
          ...(number !== undefined && { number }) });
      }
    }
  }

  // The space between the text above and the first paragraph of columns below it.
  #together({ after }: Above, { block, offset }: Cursor): number {
    const format = offset ? undefined : this.#context.source.body.format(block), before = format?.kind === 'paragraph' ? format.before : 0;
    return this.#context.addsSpacing ? after + before : Math.max(after, before);
  }

  // After a break the space above the text on the next page is less by the space below the text before the break, and
  // there is none between paragraphs that want none between them.
  #taken({ after, gone = 0, paragraph }: Above, next: number): Pick<PageStart, 'spaceTaken'> | undefined {
    const format = next < this.#context.document.body.blocks.length ? this.#context.source.body.format(next) : undefined;
    if (format?.kind !== 'paragraph' || !format.before || !this.#context.countsAcrossBreaks) return undefined;
    const alike = paragraph?.style === format.style, taken = alike && format.props.contextualSpacing ? format.before : alike
      && paragraph.props.contextualSpacing ? 0 : after + gone;
    return taken ? { spaceTaken: Math.min(taken, format.before) } : undefined;
  }

  // `index`: the section this page ends in.
  #goOn(index: number, next: Pick<PageStart, 'section' | 'at'> & Partial<PageStart>): Filled {
    return this.#done({ number: this.#numberAfter(index), lineNumber: 0, notes: this.#rests,
      ...(this.#tables.length && { tables: this.#tables }), ...next });
  }
  #done(next?: PageStart): Filled {
    return { bands: this.#aligned(), notes: this.#notes, separators: this.#separators, reach: this.#reach, ...(next && { next }) };
  }

  // The number of the next page. A section that begins in the middle of a page counts that page as its first.
  #numberAfter(index: number): number {
    const own = index > this.#start.section ? this.#sections.list[index]!.props.pageNumbers?.start : undefined;
    return (own ?? this.#start.number) + 1;
  }

  // Sections on one page may have margins of their own at the sides, not above and below.
  #across(section: Section): Pick<Rect, 'x' | 'width'> {
    return section.index === this.#start.section ? this.#body
      : this.#asText(marginBox(section.props, this.#start.number, this.#context.document.settings));
  }

  // ---- columns ----

  #columns(section: Section, boxes: readonly ColumnBox[], at: Cursor, to: number, lead: Lead | undefined,
    goesOn: boolean): Columns | undefined {
    const height = Math.max(this.#bottom - this.#y, 0);
    const laid = this.#fillColumns(section, boxes, at, to, lead, height);
    if (!laid || !goesOn || boxes.length === 1 || laid.next || laid.tables.length) return laid;
    if (laid.flows.slice(0, -1).some((flowed) => flowed.stop === 'column')) return laid;
    // The section ends here and another follows below: its columns are made equally long.
    const total = laid.flows.reduce((sum, flowed) => sum + flowed.bottom, 0);
    const longest = ({ flows }: Columns): number => Math.max(...flows.map((flowed) => flowed.bottom));
    return levelled(laid, total / boxes.length / 2, Math.min(height, longest(laid)), (most) => this.#fillColumns(section, boxes, at, to, lead, most), longest);
  }

  #fillColumns(section: Section, boxes: readonly ColumnBox[], at: Cursor, to: number, lead: Lead | undefined,
    height: number): Columns | undefined {
    const flows: Flowed[] = [], areas: NoteArea[] = [], story = this.#context.source.body;
    const occupied = this.#y > this.#body.y + TOLERANCE;
    // Tables go on in the first text of the page. If this is not it, they are done already or wait for the next page.
    const waiting = this.#bands.length ? this.#tables : [];
    let from: Cursor | undefined = at, stop: Stop | undefined, tables = this.#bands.length ? [] : this.#tables;
    for (const [i, { x, width }] of boxes.entries()) {
      const notes = new NoteArea(this.#context, this.#facts, width, height, areas.at(-1)?.rests ?? this.#rests, this.#vertical, boxes.length > 1);
      const flowed: Flowed | undefined = flow({
        context: this.#context, facts: this.#facts, x, y: this.#y, width, height, breaks: true, notes, obstacles: this.#obstacles,
        surroundings: { page: this.#asText({ x: 0, y: 0, width: section.props.width, height: section.props.height }),
          margin: this.#body, column: { x, y: this.#body.y, width, height: this.#body.height }, mirrored: this.#mirrored },
        ...(this.#vertical && { vertical: this.#vertical }), ...(occupied && !i && { occupied }), ...(!i && lead),
        ...((stop ? stop === 'column' : !i && this.#start.hard && !this.#bands.length || (occupied && (boxes.length === 1 || !this.#context.spacesColumns))) && { spaceAbove: true }),
        ...(tables.length && { tables }),
      }, story, from, to);
      if (!flowed) return undefined;
      flows.push(flowed);
      areas.push(notes);
      this.#reach = Math.max(this.#reach, flowed.reach);
      from = flowed.next ?? (flowed.tables.length ? { block: to } : undefined);
      ({ stop, tables } = flowed);
      if (!from || stop === 'page') break;
      this.#obstacles.settle({ x, y: this.#y, width, height: flowed.bottom });
    }
    return { flows, areas, tables: [...waiting, ...tables], ...(flows.at(-1)!.next && { next: from!, stop: stop! }) };
  }

  // Takes over what was laid out.
  #settle(section: Section, boxes: readonly ColumnBox[], { flows, areas, tables, next }: Columns,
    goesOn: boolean): void {
    const beneath = (section.props.footnotes ?? this.#context.document.settings.footnotes)?.position === 'beneathText';
    const bottom = this.#bottom, height = this.#context.spacesColumns ? heightOf({ flows }) : reachOf(flows);
    this.#bands.push({ section, columns: flows.map((flowed) => flowed.fragment), x: boxes[0]!.x, y: this.#y,
      width: boxes.at(-1)!.x + boxes.at(-1)!.width - boxes[0]!.x, height });
    for (const [i, area] of areas.entries()) {
      const end = beneath ? this.#y + flows[i]!.fragment.height + area.height : bottom, settled = area.settle(boxes[i]!.x, end);
      this.#notes.push(...settled.notes);
      this.#separators.push(...settled.separators);
      if (!beneath) this.#bottom = Math.min(this.#bottom, bottom - area.height);
    }
    this.#rests = areas.at(-1)!.rests;
    this.#tables = tables;
    if (!next || goesOn) this.#y += height;
  }

  // ---- endnotes ----

  // Puts notes where the section, or the document, ends: below its text, in as many columns, and equally long ones where the
  // notes end (word-stops-endnotes-columns1.docx to 3). Gives where to go on if they do not all fit.
  #endnotes(index: number, boxes: readonly ColumnBox[], begun: NoteCursor | undefined): NoteCursor | undefined {
    const list = this.#context.source.endnotes(index), start = begun ?? { index: 0, from: { block: 0 } }, top = this.#y;
    if (start.index >= list.length) return undefined;
    const goesOn = start.index > 0 || start.from.block > 0 || start.from.offset !== undefined || start.from.row !== undefined;
    const separator = this.#context.separator('endnote', goesOn, boxes[0]!.width, this.#facts), y = top + separator.height;
    // The line above notes that go on takes nothing from the room for them (word-watertight-endnotes1.docx),
    // and is in the first column only.
    const isBeside = goesOn && !this.#context.spacesColumns, room = this.#bottom - (isBeside ? top : y), beside = isBeside ? top : y;
    const first = this.#fillNotes(list, boxes, start, [y, beside], room);
    const { notes, notice, next, height } = first.next || boxes.length === 1 ? first
      : levelled(first, first.total / boxes.length / 2, first.height, (most) => this.#fillNotes(list, boxes, start, [y, beside], most), ({ height: own }) => own)!;
    if (notes.length) this.#separators.push({ ...separator, x: boxes[0]!.x, y: top }, ...notice ? [notice] : []);
    this.#notes.push(...notes);
    this.#y = y + height;
    return next;
  }

  #fillNotes(list: readonly NoteReference[], boxes: readonly ColumnBox[], start: NoteCursor, tops: readonly [number, number], height: number): NoteColumns {
    const notes: NoteFragment[] = [], heights: number[] = [], belowText = this.#bands.length > 0 && this.#y > this.#body.y + TOLERANCE;
    let at = start, notice: StoryFragment | undefined;
    for (const [column, { x, width }] of boxes.entries()) {
      const y = tops[column ? 1 : 0];
      let down = 0, occupied = belowText, isFull = false;
      while (!isFull && at.index < list.length) {
        const { note, place } = list[at.index]!;
        const lay = (most: number) => layStory({
          context: this.#context, facts: this.#facts, x, y: y + down, width, height: most, spaceAbove: true, ...(occupied && { occupied }),
          ...(this.#vertical && { vertical: this.#vertical }),
        }, this.#context.source.note(note), at.from);
        const whole = lay(height - down);
        notice = whole.next && column === boxes.length - 1 ? this.#context.notice('endnote', width, this.#facts) : undefined;
        const { fragment, next } = notice ? lay(Math.max(height - down - notice.height, 0)) : whole;
        if (fragment.blocks.length) {
          notes.push({ note, place, content: fragment });
          occupied = true;
        }
        down += fragment.height;
        if (notice) notice = { ...notice, x, y: y + down };
        at = next ? { index: at.index, from: next } : { index: at.index + 1, from: { block: 0 } };
        isFull = next !== undefined;
      }
      heights.push(down);
    }
    return { notes, height: Math.max(...heights), total: heights.reduce((sum, own) => sum + own, 0), ...(notice && { notice }),
      ...(at.index < list.length && { next: at }) };
  }

  // ---- vertical alignment ----

  #aligned(): readonly Band[] {
    const align = this.#sections.list[this.#start.section]!.props.verticalAlign;
    if (!align || align === 'top' || this.#bands.length !== 1) return this.#bands;
    const band = this.#bands[0]!, free = this.#bottom - band.y - band.height;
    if (free <= 0) return this.#bands;
    if (align !== 'justify') return [moved(band, align === 'center' ? free / 2 : free)];
    return [{ ...band, columns: band.columns.map((column) => spread(column, this.#bottom - band.y - column.height)) }];
  }
}

// The columns at the least height, to half a point, at which everything is in them. Undefined if a try is.
function levelled<T extends { readonly next?: unknown }>(first: T, least: number, most: number, fill: (height: number) => T | undefined, longest: (columns: T) => number): T | undefined {
  let best = first, low = least, high = most;
  while (high - low > 0.5) {
    const middle = (low + high) / 2, tried = fill(middle);
    if (!tried) return undefined;
    if (tried.next || longest(tried) > middle + TOLERANCE) low = middle;
    else {
      best = tried;
      high = Math.min(middle, longest(tried));
    }
  }
  return best;
}

const heightOf = ({ flows }: Pick<Columns, 'flows'>): number => Math.max(...flows.map(({ fragment }) => fragment.height));
// With the space below the last paragraph of any column, also where the text goes on in the next (word-balance.docx W2b).
const reachOf = (flows: Columns['flows']): number => Math.max(...flows.map(({ fragment, next, above }) =>
  fragment.height + (next && next.offset === undefined && next.row === undefined ? above.after : 0)));
const moved = (band: Band, by: number): Band =>
  ({ ...band, y: band.y + by, columns: band.columns.map((column) => ({ ...column, y: column.y + by })) });

// Paragraphs moved apart until they fill the page.
function spread(column: StoryFragment, free: number): StoryFragment {
  const gaps = column.blocks.length - 1;
  if (gaps < 1 || free <= 0) return column;
  return { ...column, height: column.height + free,
    blocks: column.blocks.map((block, i) => ({ ...block, y: block.y + (free * i) / gaps })) };
}
