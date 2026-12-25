// Makes one page: its headers, then the sections on it one below the other, each in its columns, and the notes. What a
// page comes to depends on nothing but its `PageStart` (and what is in the document from there on), so pages can be made
// one at a time, and an edit costs no more than the pages it changes.
import { equal } from '../../core/equal.ts';
import { invertMatrix, type Rect } from '../../core/paint/scene.ts';
import { plainText } from '../../core/text/text.ts';
import type { Note, NoteProps } from '../model.ts';
import { formatNumber } from '../resolve/index.ts';
import type { Context, Vertical } from './context.ts';
import { flow, layStory, type Above, type Flowed, type Stop } from './flow.ts';
import type { PageFacts, PageNumber } from './format.ts';
import { numberLines } from './line-numbers.ts';
import { NoteArea } from './notes.ts';
import { Obstacles, type Obstacle } from './obstacles.ts';
import { columnBoxes, continues, marginBox, variantOf, type ColumnBox, type Section, type Sections } from './sections.ts';
import { turnedRect, turnMatrix, turnOf, verticalOf } from './turn.ts';
import type { Band, Cursor, HeaderFragment, LaidPage, NoteFragment, NoteRest, PageStart, Quoted, StoryFragment, Totals } from './types.ts';

export const firstPage = ({ list }: Sections): PageStart =>
  ({ section: 0, at: { block: 0 }, fresh: true, hard: true, number: list[0]!.props.pageNumbers?.start ?? 1, lineNumber: 0, notes: [] });

// `totals`: how many pages there are, as far as it is known, for the fields that say so.
export function layPage(context: Context, sections: Sections, start: PageStart, index: number, totals: Totals | undefined): LaidPage {
  const section = sections.list[start.section]!, { props } = section, { settings } = context.document;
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
      lay(section.footers[variant], (own) => height - props.footerDistance - own)] as const;
    facts.styled = undefined;
    return both;
  };
  const [header, footer] = layBoth();
  const top = header && props.marginTop >= 0 ? Math.max(margins.y, header.content.y + header.content.height) : margins.y;
  const lowest = footer && props.marginBottom >= 0 ? Math.min(margins.y + margins.height, footer.content.y) : margins.y + margins.height;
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

// The page's own answers to fields, noting whether the number of pages was asked for.
class Facts implements PageFacts {
  readonly number: PageNumber;
  readonly section: number;
  readonly notesByPage: boolean;
  readonly #context: Context;
  readonly #totals: Totals | undefined;
  readonly #start: PageStart;
  readonly #rules: NoteProps;
  readonly #here: Note[] = [];             // the footnotes seen on this page, where they are counted by page
  usesTotals = false;
  readonly quoted: Omit<Quoted, 'text'>[] = [];
  reached: PageStart | undefined;          // where the text of the page ends, once that is known

  constructor(context: Context, { index, props }: Section, number: PageNumber, totals: Totals | undefined, start: PageStart) {
    this.#start = start;
    this.number = number;
    this.section = index + 1;
    this.#context = context;
    this.#totals = totals;
    this.#rules = { ...context.document.settings.footnotes, ...props.footnotes };
    this.notesByPage = this.#rules.restart === 'page';
  }

  // Answered only while headers are laid out. Elsewhere such a field looks back from where it is, and what it found is stored.
  styled: PageFacts['styled'];
  readonly quote = (style: string, last: boolean, number: boolean): string | undefined => {
    const quote = { style, last, number };
    if (!this.quoted.some((known) => equal(known, quote))) this.quoted.push(quote);
    return this.reached && quoteOf(this.#context, quote, this.#start.at.block, this.reached);
  };

  get pages(): number | undefined { this.usesTotals = true; return this.#totals?.pages; }
  get sectionPages(): number | undefined { this.usesTotals = true; return this.#totals?.sections[this.section - 1]; }

  noteNumber(note: Note): string {
    if (note.type !== 'footnote' || !this.notesByPage || note.mark !== undefined) return this.#context.source.numberOf(note);
    if (!this.#here.includes(note)) this.#here.push(note);
    return formatNumber(this.#here.indexOf(note) + (this.#rules.start ?? 1), this.#rules.format ?? 'decimal');
  }
  sizeOf(...object: Parameters<PageFacts['sizeOf']>): ReturnType<PageFacts['sizeOf']> { return this.#context.sizeOf(...object, this); }
}

// What a page's headers repeat of its text.
export function quoteOf({ source }: Context, { style, last, number }: Omit<Quoted, 'text'>, from: number, to: PageStart): string
  | undefined {
  const all = source.styled(style), end = to.at.block + (to.at.offset || to.at.row ? 1 : 0),
    before = all.findLastIndex((block) => block < end);
  const first = all.findIndex((block) => block >= from), block = all[last || first < 0 || all[first]! >= end ? before : first];
  if (block === undefined) return undefined;
  return number ? source.labelOf(block) : plainText({ blocks: [source.document.body.blocks[block]!] }).replace(/[\v\f\x0e]/g, ' ').trim();
}

// With what floats in it, for the text of the page to go around.
function layHeader(
  context: Context, facts: PageFacts, id: string | undefined, margins: Rect, page: Rect, mirrored: boolean, top: (height: number) => number,
): HeaderFragment & { readonly around: readonly Obstacle[] } | undefined {
  const text = id === undefined ? undefined : context.document.headers[id];
  if (!text) return undefined;
  const lay = (y: number) => layStory({
    context, facts, x: margins.x, y, width: margins.width, height: Infinity, spaceAbove: true,
    surroundings: { page, margin: margins, column: { ...margins, y }, mirrored },
  }, context.source.story(text));
  let laid = lay(top(0));
  const own = top(laid.fragment.height);
  if (own !== top(0)) laid = lay(own); // a footer's floats go by where it begins
  return { id: id!, content: laid.fragment, around: laid.around ?? [] };
}

type Filled = Pick<LaidPage, 'bands' | 'notes' | 'separators' | 'next' | 'reach'>;

interface Columns {
  readonly flows: readonly Flowed[];
  readonly areas: readonly NoteArea[];
  readonly tables: readonly Cursor[];
  readonly next?: Cursor;
  readonly stop?: Stop;
}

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
    let at = start.at, above: Above | undefined, endnotes = start.endnotes;
    for (let index = start.section; ; index++) {
      const section = list[index]!, following = list[index + 1], to = starts[index + 1]!;
      const goesOn = following !== undefined && continues(following, section);
      const boxes = columnBoxes(section.props, this.#across(section));
      let last = { column: 0, y: this.#y }, before: Above | undefined, broken = false; // broken: by a page break at its end
      if (at.block < to || this.#rests.length || this.#tables.length) { // notes and tables may go on after the text has ended
        const laid = this.#columns(section, boxes, at, to, above, goesOn);
        if (!laid) return undefined;
        last = this.#settle(section, boxes, laid, goesOn);
        before = laid.flows.at(-1)!.above;
        broken = laid.next !== undefined && laid.next.block >= to && following !== undefined;
        if (laid.next && !broken) {
          return this.#goOn(index, { section: index, at: laid.next,
            ...(laid.stop !== 'full' && { hard: true, ...this.#taken(before, laid.next.block) }) });
        }
        if (this.#tables.length && !goesOn) return this.#goOn(index, { section: index, at: { block: to } });
        above = boxes.length === 1 ? laid.flows.at(-1)!.above : undefined;
        if (above) this.#y -= above.after;
      }
      const rest = this.#endnotes(index, boxes, last, endnotes);
      if (rest) return this.#goOn(index, { section: index, at: { block: to }, endnotes: rest });
      endnotes = undefined;
      at = { block: to };
      if (!following) {
        // Footnotes that are still not done get pages of their own.
        return this.#rests.length ? this.#goOn(index, { section: index, at, endnotes: { index: Infinity, from: { block: 0 } } })
          : this.#done();
      }
      if (!goesOn || broken || following.props.start === 'nextColumn') {
        const { start: number } = following.props.pageNumbers ?? {};
        return this.#goOn(index, { section: index + 1, at, fresh: true, hard: true, ...(before && this.#taken(before, to)),
          ...(number !== undefined && { number }) });
      }
    }
  }

  // After a break the space above the text on the next page is less by the space below the text before the break, and
  // there is none between paragraphs that want none between them.
  #taken({ after, paragraph }: Above, next: number): Pick<PageStart, 'spaceTaken'> | undefined {
    const format = next < this.#context.document.body.blocks.length ? this.#context.source.body.format(next) : undefined;
    if (format?.kind !== 'paragraph' || !format.before) return undefined;
    const alike = paragraph?.style === format.style, taken = alike && format.props.contextualSpacing ? format.before : alike
      && paragraph.props.contextualSpacing ? 0 : after;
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

  #columns(section: Section, boxes: readonly ColumnBox[], at: Cursor, to: number, above: Above | undefined,
    goesOn: boolean): Columns | undefined {
    const height = Math.max(this.#bottom - this.#y, 0);
    const laid = this.#fillColumns(section, boxes, at, to, above, height);
    if (!laid || !goesOn || boxes.length === 1 || laid.next || laid.tables.length) return laid;
    if (laid.flows.slice(0, -1).some((flowed) => flowed.stop === 'column')) return laid;
    // The section ends here and another follows below: its columns are made equally long.
    let low = 0, high = height, best: Columns = laid;
    const total = laid.flows.reduce((sum, flowed) => sum + flowed.bottom, 0);
    low = total / boxes.length / 2;
    high = Math.min(height, Math.max(...laid.flows.map((flowed) => flowed.bottom)));
    while (high - low > 0.5) {
      const middle = (low + high) / 2, tried = this.#fillColumns(section, boxes, at, to, above, middle);
      if (!tried) return undefined;
      if (tried.next || tried.flows.some((flowed) => flowed.bottom > middle + 0.05)) low = middle;
      else {
        best = tried;
        high = Math.min(middle, Math.max(...tried.flows.map((flowed) => flowed.bottom)));
      }
    }
    return best;
  }

  #fillColumns(section: Section, boxes: readonly ColumnBox[], at: Cursor, to: number, above: Above | undefined,
    height: number): Columns | undefined {
    const flows: Flowed[] = [], areas: NoteArea[] = [], story = this.#context.source.body;
    const occupied = this.#y > this.#body.y + 0.05;
    // Tables go on in the first text of the page. If this is not it, they are done already or wait for the next page.
    const waiting = this.#bands.length ? this.#tables : [];
    let from: Cursor | undefined = at, stop: Stop | undefined, tables = this.#bands.length ? [] : this.#tables;
    for (const [i, { x, width }] of boxes.entries()) {
      const notes = new NoteArea(this.#context, this.#facts, width, height, i ? [] : this.#rests, this.#vertical);
      const flowed: Flowed | undefined = flow({
        context: this.#context, facts: this.#facts, x, y: this.#y, width, height, breaks: true, notes, obstacles: this.#obstacles,
        surroundings: { page: this.#asText({ x: 0, y: 0, width: section.props.width, height: section.props.height }),
          margin: this.#body, column: { x, y: this.#body.y, width, height: this.#body.height }, mirrored: this.#mirrored },
        ...(this.#vertical && { vertical: this.#vertical }), ...(occupied && !i && { occupied }), ...(above && !i && { above }),
        ...((stop ? stop === 'column' : !i && this.#start.hard && !this.#bands.length || occupied) && { spaceAbove: true }),
        ...(!i && !this.#bands.length && this.#start.spaceTaken && { spaceTaken: this.#start.spaceTaken }),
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

  // Takes over what was laid out, and gives where its text ends.
  #settle(section: Section, boxes: readonly ColumnBox[], { flows, areas, tables, next }: Columns, goesOn: boolean): { column: number; y: number } {
    const beneath = (section.props.footnotes ?? this.#context.document.settings.footnotes)?.position === 'beneathText';
    const bottom = this.#bottom, height = Math.max(...flows.map(({ fragment }) => fragment.height));
    this.#bands.push({ section, columns: flows.map((flowed) => flowed.fragment), x: boxes[0]!.x, y: this.#y,
      width: boxes.at(-1)!.x + boxes.at(-1)!.width - boxes[0]!.x, height });
    const rests: NoteRest[] = [];
    for (const [i, area] of areas.entries()) {
      const end = beneath ? this.#y + flows[i]!.fragment.height + area.height : bottom, settled = area.settle(boxes[i]!.x, end);
      this.#notes.push(...settled.notes);
      this.#separators.push(...settled.separators);
      rests.push(...settled.rests);
      if (!beneath) this.#bottom = Math.min(this.#bottom, bottom - area.height);
    }
    this.#rests = rests;
    this.#tables = tables;
    const column = flows.length - 1, last = { column, y: this.#y + flows[column]!.fragment.height };
    if (!next || goesOn) this.#y += height;
    return last;
  }

  // ---- endnotes ----

  // Puts notes where the section, or the document, ends. Gives where to go on if they do not all fit.
  #endnotes(index: number, boxes: readonly ColumnBox[], from: { column: number; y: number },
    begun: PageStart['endnotes']): PageStart['endnotes'] {
    const list = this.#context.source.endnotes(index);
    let { column, y } = from, at = begun ?? { index: 0, from: { block: 0 } }, occupied = y > this.#body.y + 0.05;
    if (at.index >= list.length) return undefined;
    const separator = this.#context.separator('endnote', begun !== undefined, boxes[column]!.width, this.#facts);
    this.#separators.push({ ...separator, x: boxes[column]!.x, y });
    y += separator.height;
    while (at.index < list.length) {
      const { note, place } = list[at.index]!, { x, width } = boxes[column]!;
      const lay = (height: number) => layStory({
        context: this.#context, facts: this.#facts, x, y, width, height, spaceAbove: true, ...(occupied && { occupied }),
        ...(this.#vertical && { vertical: this.#vertical }),
      }, this.#context.source.note(note), at.from);
      const height = this.#bottom - y, whole = lay(height), notice = whole.next && column === boxes.length - 1
        ? this.#context.notice('endnote', width, this.#facts) : undefined;
      const flowed = notice ? lay(Math.max(height - notice.height, 0)) : whole;
      if (flowed.fragment.blocks.length) {
        this.#notes.push({ note, place, content: flowed.fragment });
        occupied = true;
      }
      y += flowed.fragment.height;
      at = flowed.next ? { index: at.index, from: flowed.next } : { index: at.index + 1, from: { block: 0 } };
      if (!flowed.next) continue;
      if (notice) this.#separators.push({ ...notice, x, y });
      if (++column === boxes.length) return at;
      y = this.#bands.at(-1)?.y ?? this.#body.y;
      occupied = false;
    }
    this.#y = Math.max(this.#y, y);
    return undefined;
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

const moved = (band: Band, by: number): Band =>
  ({ ...band, y: band.y + by, columns: band.columns.map((column) => ({ ...column, y: column.y + by })) });

// Paragraphs moved apart until they fill the page.
function spread(column: StoryFragment, free: number): StoryFragment {
  const gaps = column.blocks.length - 1;
  if (gaps < 1 || free <= 0) return column;
  return { ...column, height: column.height + free,
    blocks: column.blocks.map((block, i) => ({ ...block, y: block.y + (free * i) / gaps })) };
}
