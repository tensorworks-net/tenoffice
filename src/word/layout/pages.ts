// Makes one page: its headers, then the sections on it one below the other, each in its columns, and the notes. What a
// page comes to depends on nothing but its `PageStart` (and what is in the document from there on), so pages can be made
// one at a time, and an edit costs no more than the pages it changes.
import { entryOf } from '../../core/entries.ts';
import { invertMatrix, type Rect } from '../../core/paint/scene.ts';
import type { HeaderRoom, SectionProps } from '../model.ts';
import { thicknessOf } from '../../core/text/strokes.ts';
import type { Surroundings } from './anchors.ts';
import { breaksBefore, splitsKept, TOLERANCE } from './breaks.ts';
import type { Context, Vertical } from './context.ts';
import { Facts, quoteOf } from './facts.ts';
import { flow, layStory, type Above, type Flowed, type Room, type Stop } from './flow.ts';
import type { PageFacts } from './format.ts';
import { numberLines } from './line-numbers.ts';
import { layNotes, levelled } from './note-columns.ts';
import { aboveNotes, NoteArea } from './notes.ts';
import { Obstacles, type Obstacle } from './obstacles.ts';
import { columnBoxes, continues, continuesInColumn, marginBox, noteBoxes, propsOn, variantOf, type ColumnBox, type Section, type Sections } from './sections.ts';
import { turnedRect, turnMatrix, turnOf, verticalOf } from './turn.ts';
import type { Band, Cursor, HeaderFragment, LaidPage, NoteFragment, NoteRest, PageStart, StoryFragment, Totals } from './types.ts';

// Word rounds a conflicting first number up to the side requested by the section.
// This also applies to the first section, where there is never a blank page before it.
export function firstNumber({ start, pageNumbers }: SectionProps, next = 1): number {
  const number = pageNumbers?.start ?? next;
  return (start === 'evenPage' && number % 2 !== 0) || (start === 'oddPage' && number % 2 === 0) ? number + 1 : number;
}

export const firstPage = ({ list }: Sections): PageStart =>
  ({ section: 0, at: { block: 0 }, fresh: true, hard: true, number: firstNumber(list[0]!.props), lineNumber: 0, notes: [] });

// `totals`: how many pages there are, as far as it is known, for the fields that say so.
export function layPage(context: Context, sections: Sections, start: PageStart, index: number, totals: Totals | undefined): LaidPage {
  const section = sections.list[start.section]!, { settings } = context.document, props = propsOn(section, start.fresh === true);
  const { width, height } = props, number = context.source.pageNumber(start.number, props, start.at.block);
  const margins = marginBox(props, start.number, settings);
  const facts = new Facts(context, section, number, totals, start);
  if (start.afterBlank !== undefined) {
    const { afterBlank, ...rest } = start;
    return {
      index, number, section, facts, width, height, blank: true, body: margins, bands: [], notes: [], separators: [],
      lineNumbers: [], start, reach: start.at.block,
      next: { ...rest, number: afterBlank },
    };
  }
  const page = { x: 0, y: 0, width, height };
  const variant = variantOf(section, start.fresh === true, start.number, settings);
  const mirrored = start.number % 2 === 0; // whatever the document says of its margins (asked of Word 2021 with 12)
  const lay = (id: string | undefined, room: HeaderRoom | undefined, top: (height: number) => number) => layHeader(context, facts, id, { page, margin: margins, mirrored, headers: props }, room, top);
  const layBoth = () => {
    facts.styled = facts.quote;
    const both = [lay(section.headers[variant], props.headerRoom, () => props.headerDistance),
      lay(section.footers[variant], props.footerRoom, (own) => height - props.footerDistance - (props.footerRoom ? roomOf(props.footerRoom, own) - props.footerRoom.gap : own))] as const;
    facts.styled = undefined;
    return both;
  };
  const [header, footer] = layBoth();
  const top = props.headerRoom ? props.headerDistance + roomOf(props.headerRoom, header?.height ?? 0) : header && props.marginTop >= 0 ? Math.max(margins.y, header.content.y + header.content.height) : margins.y;
  const lowest = props.footerRoom ? height - props.footerDistance - roomOf(props.footerRoom, footer?.height ?? 0) : footer && props.marginBottom >= 0 ? Math.min(margins.y + margins.height, footer.content.y) : margins.y + margins.height;
  const turn = turnOf(props.direction) && turnMatrix(turnOf(props.direction), width, height), asText = (rect: Rect): Rect =>
    (turn ? turnedRect(invertMatrix(turn), rect) : rect);
  const body = inGrid(asText({ x: margins.x, y: top, width: margins.width, height: Math.max(lowest - top, 1) }), props, context, start.section);

  const around = [header, footer].flatMap((laid) => laid?.around ?? []);
  const obstacles = new Obstacles(turn ? around.map(({ owner, box }) => ({ owner, box: asText(box), wrap: 'square' })) : around);
  let filled: Filled | undefined;
  while (!(filled = new PageFiller(context, sections, facts, start, body, asText, mirrored, obstacles).fill())
    || obstacles.dismiss()) obstacles.again();
  // Headers that repeat something of the text could not know it before.
  facts.reached = filled.next ?? { ...start, at: { block: Infinity } };
  if (facts.chapterStart !== undefined) facts.number = context.source.pageNumber(start.number, props, start.at.block, facts.reached.at);
  const [upper, lower] = facts.quoted.length || facts.number.text !== number.text ? layBoth() : [header, footer];
  // With the body and endnotes finished, a page of continued footnotes keeps its section's
  // headers, margins and columns. Word prints it on the next section's paper (forcepoint-3.rtf).
  const paper = start.endnotes?.index === Infinity ? sections.list[start.section + 1]?.props : undefined;
  return {
    index, number: facts.number, section, facts, width, height, body, start, ...(turn && { turn }),
    ...(upper && { header: { id: upper.id, content: upper.content, ...(upper.box && { box: upper.box }) } }),
    ...(lower && { footer: { id: lower.id, content: lower.content, ...(lower.box && { box: lower.box }) } }), ...filled,
    ...(paper && { width: paper.width, height: paper.height, reach: sections.starts[start.section + 2]! }),
    ...(facts.quoted.length && { quoted: facts.quoted.map((quote) =>
      ({ ...quote, text: quoteOf(context, quote, start.at.block, facts.reached!) })) }),
    ...(facts.usesTotals && { totals: totals ?? 'unknown' }), ...numberLines(context, filled.bands, start.lineNumber, filled.next),
  };
}

// Pages of OpenDocument have as many lines as their grid says, 20 if it does not, in the middle of the room for them unless
// there are footnotes, which need that below them.
const USUAL_LINES = 20;
function inGrid(body: Rect, { grid: { type, linePitch: pitch, lines = USUAL_LINES } = {} }: SectionProps, { document, source }: Context, section: number): Rect {
  if (!type || document.settings.plainEastAsianLines !== true) return body;
  const unit = source.gridWidth(section);
  const width = unit && unit <= body.width ? Math.floor(body.width / unit + 0.001) * unit : body.width;
  const height = pitch && pitch <= body.height && !source.hasFootnotes ? Math.min(lines, Math.floor(body.height / pitch + 0.001)) * pitch : body.height;
  return { x: body.x + (body.width - width) / 2, width, y: body.y + (body.height - height) / 2, height };
}

const roomOf = ({ least, gap, exact }: HeaderRoom, content: number): number => (exact ? least : Math.max(least, content + gap));

// With what floats in it, for the text of the page to go around. `height`: with its borders, which `content` does not have.
function layHeader(
  context: Context, facts: PageFacts, id: string | undefined, at: Pick<Surroundings, 'page' | 'margin' | 'mirrored' | 'headers'>, room: HeaderRoom | undefined, top: (height: number) => number,
): HeaderFragment & { readonly height: number; readonly around: readonly Obstacle[] } | undefined {
  const text = id === undefined ? undefined : entryOf(context.document.headers, id);
  if (!text) return undefined;
  const { borders, fill } = room ?? {}, [above, below, left, right] = [borders?.top, borders?.bottom, borders?.left, borders?.right].map((line) => thicknessOf(line) + (line?.space ?? 0)) as [number, number, number, number];
  const { margin: margins } = at, lay = (y: number) => layStory({
    context, facts, x: margins.x + left, y: y + above, width: Math.max(1, margins.width - left - right), height: Infinity, spaceAbove: true, goesOver: context.headersGoOver,
    surroundings: { ...at, column: { ...margins, y } },
  }, context.source.story(text));
  const heightOf = ({ fragment, bottom }: Flowed): number => (context.olderSpacing.noneBelowHeaders ? bottom : fragment.height);
  let laid = lay(top(0));
  const own = top(heightOf(laid) + above + below);
  if (own !== top(0)) laid = lay(own); // a footer's floats go by where it begins
  const height = heightOf(laid) + above + below, box = room && (borders || fill) && { x: margins.x, y: own, width: margins.width, height: roomOf(room, height) - room.gap };
  return { id: id!, content: { ...laid.fragment, height: heightOf(laid) }, height, around: laid.around ?? [], ...(box && { box }) };
}

type Filled = Pick<LaidPage, 'bands' | 'notes' | 'separators' | 'next' | 'reach'>;

type NoteCursor = NonNullable<PageStart['endnotes']>;

interface Columns {
  readonly flows: readonly Flowed[];
  readonly areas: readonly NoteArea[];     // of the notes below each column, through Word 2010 and in Writer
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
  #end: number;                            // of the room that is left: in Writer notes of earlier sections are below it
  readonly #area: NoteArea;                // the footnotes of the page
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
    this.#end = body.y + body.height;
    const section = sections.list[start.section]!, boxes = noteBoxes(section.props, body);
    this.#area = new NoteArea(context, facts, boxes, body.height, this.#hasOwnAreas(section, boxes) ? [] : start.notes, this.#vertical);
  }

  get #bottom(): number { return this.#end - this.#area.height; }
  #hasOwnAreas(section: Section, boxes: readonly ColumnBox[]): boolean {
    return this.#context.notesByColumn && !section.props.noteColumns && boxes.length > 1;
  }

  fill(): Filled | undefined {
    const { list, starts } = this.#sections, start = this.#start;
    // Of sections that begin in the next column: the columns that are left, and how far down the text of the others goes.
    let columnsLeft: readonly ColumnBox[] | undefined, taken: Pick<PageStart, 'spaceTaken'> | undefined, lowest = 0;
    let at = start.at, above: Above | undefined, endnotes = start.endnotes;
    const restsOnly = start.notes.length > 0 && start.at.block >= starts[start.section + 1]!;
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
        const top = this.#y, laid = this.#columns(section, boxes, at, to, lead, goesOn || hasNotes, columnsLeft && lowest - top);
        if (!laid) return undefined;
        this.#settle(section, boxes, laid, goesOn || hasNotes);
        before = laid.flows.at(-1)!.above;
        if (!laid.next && following && laid.flows.length < boxes.length && !boxes[laid.flows.length]?.missing && continuesInColumn(following, section)) {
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
            ...(laid.stop !== 'full' && this.#spacesAfterBreak(laid.next, index) && { hard: true, ...this.#taken(before, laid.next.block) }) });
        }
        if (this.#tables.length && !goesOn) return this.#goOn(index, { section: index, at: { block: to } });
        above = boxes.length === 1 || this.#context.spacesColumns ? before : undefined;
        if (above) this.#y -= boxes.length === 1 ? above.after : heightOf(laid) - Math.max(...laid.flows.map(({ bottom }) => bottom));
      }
      const rest = this.#endnotes(index, boxes, endnotes, boxes.length === 1 ? above?.after : undefined);
      if (rest) return this.#goOn(index, { section: index, at: { block: to }, endnotes: rest });
      endnotes = undefined;
      at = { block: to };
      // Footnotes that are still not done get pages of their own (word-stops-notes.docx NT2a), but for Writer's.
      if (this.#rests.length && !(following && this.#context.spacesColumns)) {
        return this.#goOn(index, { section: index, at, endnotes: { index: Infinity, from: { block: 0 } } });
      }
      if (!following) return this.#done();
      if (!goesOn || broken || (restsOnly && !this.#context.spacesColumns)) {
        // At a restart Word inserts a blank page to keep recto and verso only for
        // mirrored margins or separate even-page headers (including a plain next-page break).
        const next = this.#numberAfter(index), number = firstNumber(following.props, next);
        const { mirrorMargins, evenAndOddHeaders } = this.#context.document.settings;
        const blank = (following.props.pageNumbers?.start === undefined || mirrorMargins || evenAndOddHeaders) && (number - next) % 2 !== 0;
        return this.#goOn(index, { section: index + 1, at, fresh: true, hard: true, ...(before && this.#taken(before, to)),
          ...(blank ? { afterBlank: number } : { number }) });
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
    const { props } = this.#sections.list[this.#start.section]!, { settings } = this.#context.document, last = this.#bands.at(-1);
    const isBeneath = (props.footnotes ?? settings.footnotes)?.position === 'beneathText';
    const { notes, separators } = this.#area.place(isBeneath ? Math.max(this.#y, last ? last.y + last.height : 0) + this.#area.height : this.#end);
    return { bands: this.#aligned(), notes: [...this.#notes, ...notes], separators: [...this.#separators, ...separators], reach: this.#reach,
      ...(next && { next }) };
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

  #spacesAfterBreak({ block }: Cursor, section: number): boolean {
    const { spacesAfterBreaks, spacesColumns, source } = this.#context;
    // Even in Word 2013 a paragraph that starts a continuous section on a new page gets the
    // section's usual spacing, less that of its preceding mark (word-probes.docx U7a, U7c).
    return spacesColumns || ((spacesAfterBreaks || block === this.#sections.starts[section]) && breaksBefore(source.body.format(block)));
  }

  // ---- columns ----

  #columns(section: Section, boxes: readonly ColumnBox[], at: Cursor, to: number, lead: Lead | undefined,
    goesOn: boolean, beside: number | undefined): Columns | undefined {
    const height = Math.max(this.#end - this.#y, 0), isAbove = boxes.length > 1 && !this.#hasOwnAreas(section, boxes);
    const lay = (most: number): Columns | undefined => this.#fillColumns(section, boxes, at, to, lead, most);
    this.#area.begin(noteBoxes(section.props, this.#across(section)), height, beside);
    const laid = isAbove ? aboveNotes(this.#area, height, boxes.length, lay) : lay(height);
    if (!laid || !goesOn || boxes.length === 1 || laid.next || laid.tables.length || boxes.some((box) => box.missing)) return laid;
    if (laid.flows.slice(0, -1).some((flowed) => flowed.stop === 'column')) return laid;
    // The section ends here and another follows below: its columns are made equally long.
    const total = laid.flows.reduce((sum, flowed) => sum + flowed.bottom, 0);
    const longest = ({ flows }: Columns): number => Math.max(...flows.map((flowed) => flowed.bottom - flowed.hanging));
    return levelled(laid, total / boxes.length / 2, Math.min(height, longest(laid)), lay, longest);
  }

  #fillColumns(section: Section, boxes: readonly ColumnBox[], at: Cursor, to: number, lead: Lead | undefined,
    height: number): Columns | undefined {
    const flows: Flowed[] = [], areas: NoteArea[] = [], story = this.#context.source.body;
    const occupied = this.#y > this.#body.y + TOLERANCE, isOwn = this.#hasOwnAreas(section, boxes);
    // Tables go on in the first text of the page. If this is not it, they are done already or wait for the next page.
    const waiting = this.#bands.length ? this.#tables : [];
    let from: Cursor | undefined = at, stop: Stop | undefined, tables = this.#bands.length ? [] : this.#tables;
    let earlier = occupied;
    const widest = boxes.length > 1 && !this.#context.spacesColumns ? Math.max(...boxes.map(({ width }) => width)) : 0;
    for (const [i, { x, width }] of boxes.entries()) {
      if (isOwn) areas.push(new NoteArea(this.#context, this.#facts, [{ x, width }], height, areas.at(-1)?.rests ?? this.#rests, this.#vertical));
      const notes = areas.at(-1) ?? this.#area, isFull = i > 0 && notes.isFull; // of notes: it is not made room for
      if (isOwn) notes.begin([{ x, width }], height);
      else notes.column = i;
      const flowed: Flowed | undefined = flow({
        context: this.#context, facts: this.#facts, x, y: this.#y, width, height, breaks: true, notes, obstacles: this.#obstacles,
        surroundings: { page: this.#asText({ x: 0, y: 0, width: section.props.width, height: section.props.height }),
          margin: this.#body, column: { x, y: this.#body.y, width, height: this.#body.height }, mirrored: this.#mirrored, headers: section.props },
        ...(this.#vertical && { vertical: this.#vertical }), ...((i ? isFull : occupied || notes.isContinued) && { occupied: true }), ...(!i && lead),
        ...(i > 0 && earlier && !this.#context.spacesColumns && { afterColumn: true }), ...(!i && widest > width && { wider: widest }),
        ...((stop ? stop === 'column' && this.#context.spacesColumns : !i && this.#start.hard && !this.#bands.length || (occupied && (boxes.length === 1 || !this.#context.spacesColumns))) && { spaceAbove: true }),
        ...(tables.length && { tables }),
      }, story, from, to);
      if (!flowed) return undefined;
      flows.push(flowed);
      this.#reach = Math.max(this.#reach, flowed.reach);
      from = flowed.next ?? (flowed.tables.length ? { block: to } : undefined);
      ({ stop, tables } = flowed);
      if (!from || stop === 'page') break;
      if (stop === 'full' && !this.#context.spacesColumns) {
        if (splitsKept(story, from)) break;
        // A row whose exact height runs off the page is the last of that page (RW19b).
        if (flowed.bottom > height + TOLERANCE && flowed.fragment.blocks.at(-1)?.type === 'table') break;
      }
      earlier ||= flowed.fragment.blocks.length > 0;
      // Without a width for the next column Word 2021 keeps the text, but prints
      // nothing more in this section, even below the bottom of the page.
      if (boxes[i + 1]?.missing) {
        this.#reach = Math.max(this.#reach, to);
        from = undefined;
        tables = [];
        break;
      }
      this.#obstacles.settle({ x, y: this.#y, width, height: flowed.bottom });
    }
    return { flows, areas, tables: [...waiting, ...tables], ...(from && flows.at(-1)!.next && { next: from, stop: stop! }) };
  }

  // Takes over what was laid out.
  #settle(section: Section, boxes: readonly ColumnBox[], { flows, areas, tables, next }: Columns,
    goesOn: boolean): void {
    const height = this.#context.spacesColumns ? heightOf({ flows }) : reachOf(flows);
    this.#bands.push({ section, columns: flows.map((flowed) => flowed.fragment), x: boxes[0]!.x, y: this.#y,
      width: boxes.at(-1)!.x + boxes.at(-1)!.width - boxes[0]!.x, height });
    for (const area of areas) {
      const { notes, separators } = area.place(this.#end);
      this.#notes.push(...notes);
      this.#separators.push(...separators);
    }
    this.#end -= Math.max(0, ...areas.map((area) => area.height));
    this.#rests = (areas.at(-1) ?? this.#area).rests;
    this.#tables = tables;
    if (!next || goesOn) this.#y += height;
  }

  // ---- endnotes ----

  // Puts notes where the section, or the document, ends: below its text and in as many columns. Gives where to go on if
  // they do not all fit. `gap`: the space below the text, which stays above them, and which what comes after them does not have again.
  #endnotes(index: number, boxes: readonly ColumnBox[], begun: NoteCursor | undefined, gap = 0): NoteCursor | undefined {
    const all = this.#context.source.endnotes(index), start = begun ?? { index: 0, from: { block: 0 } }, top = this.#y + gap;
    if (start.index >= all.length) return undefined;
    const goesOn = start.index > 0 || start.from.block > 0 || start.from.offset !== undefined || start.from.row !== undefined;
    const separator = this.#context.separator('endnote', goesOn, boxes[0]!.width, this.#facts), y = top + separator.height;
    // The line above notes that go on takes nothing from the room for them (word-watertight-endnotes1.docx),
    // and is in the first column only.
    const isBeside = goesOn && !this.#context.spacesColumns, below = isBeside ? top : y;
    const [first, ...others] = all.slice(start.index), { notes, rests, notice, height } = layNotes({ context: this.#context, facts: this.#facts,
      vertical: this.#vertical, type: 'endnote', boxes, tops: [y, below], height: this.#bottom - below,
      occupied: this.#bands.length > 0 && top > this.#body.y + TOLERANCE }, [{ ...first!, ...(goesOn && { from: start.from }) }, ...others]);
    if (notes.length) this.#separators.push({ ...separator, x: boxes[0]!.x, y: top }, ...notice ? [notice] : []);
    this.#notes.push(...notes);
    this.#y = y + height - gap;
    return rests.length ? { index: all.length - rests.length, from: rests[0]!.from ?? { block: 0 } } : undefined;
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
