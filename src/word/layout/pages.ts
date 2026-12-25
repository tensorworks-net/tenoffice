// Makes one page: its headers, then the sections on it one below the other, each in its columns, and the notes. What a
// page comes to depends on nothing but its `PageStart` (and what is in the document from there on), so pages can be made
// one at a time, and an edit costs no more than the pages it changes.
import type { Rect } from '../../core/paint/scene.ts';
import type { Surroundings } from './anchors.ts';
import type { Context } from './context.ts';
import { flow, layStory, type Above, type Flowed, type Stop } from './flow.ts';
import type { PageFacts } from './format.ts';
import { numberLines } from './line-numbers.ts';
import { NoteArea } from './notes.ts';
import { Obstacles, type Obstacle } from './obstacles.ts';
import { columnBoxes, continues, marginBox, variantOf, type ColumnBox, type Section, type Sections } from './sections.ts';
import type { Band, Cursor, HeaderFragment, LaidPage, NoteFragment, NoteRest, PageStart, Rule, StoryFragment } from './types.ts';

export const firstPage = ({ list }: Sections): PageStart =>
  ({ section: 0, at: { block: 0 }, fresh: true, hard: true, number: list[0]!.props.pageNumbers?.start ?? 1, lineNumber: 0, notes: [] });

// How many pages there are, as far as it is known, for the fields that say so.
export interface Totals {
  readonly pages: number;
  readonly sections: readonly number[];    // pages of each section
}

export function layPage(context: Context, sections: Sections, start: PageStart, index: number, totals: Totals | undefined): LaidPage {
  const section = sections.list[start.section]!, { props } = section, { settings } = context.document;
  const { width, height } = props, number = { value: start.number, text: context.source.pageNumber(start.number, props) };
  const margins = marginBox(props, start.number, settings);
  const parity = start.fresh && index > 0 ? props.start : undefined;
  if ((parity === 'evenPage' && start.number % 2 !== 0) || (parity === 'oddPage' && start.number % 2 === 0)) {
    return {
      index, number, section, width, height, blank: true, body: margins, bands: [], notes: [], rules: [], lineNumbers: [], start, reach: start.at.block,
      next: { ...start, number: start.number + 1 },
    };
  }
  const facts = new Facts(context, section, number.text, totals);
  const page = { x: 0, y: 0, width, height };
  const variant = variantOf(section, start.fresh === true, start.number, settings);
  const mirrored = settings.mirrorMargins === true && start.number % 2 === 0;
  const header = layHeader(context, facts, section.headers[variant], margins, page, mirrored, () => props.headerDistance);
  const footer = layHeader(context, facts, section.footers[variant], margins, page, mirrored, (own) => height - props.footerDistance - own);
  const top = header && props.marginTop >= 0 ? Math.max(margins.y, header.content.y + header.content.height) : margins.y;
  const lowest = footer && props.marginBottom >= 0 ? Math.min(margins.y + margins.height, footer.content.y) : margins.y + margins.height;
  const body = { x: margins.x, y: top, width: margins.width, height: Math.max(lowest - top, 1) };

  const obstacles = new Obstacles([header, footer].flatMap((story) => (story ? floatObstacles(story.content) : [])));
  let filled: Filled | undefined;
  while (!(filled = new PageFiller(context, sections, facts, start, body, page, mirrored, obstacles).fill()) || obstacles.dismiss()) obstacles.again();
  return {
    index, number, section, width, height, body, start, ...(header && { header }), ...(footer && { footer }), ...filled,
    ...(facts.usesTotals && { usesTotals: true }), ...numberLines(context, filled.bands, start.lineNumber, filled.next),
  };
}

// The page's own answers to fields, noting whether the number of pages was asked for.
class Facts implements PageFacts {
  readonly page: string;
  readonly section: string;
  readonly #totals: Totals | undefined;
  readonly #context: Context;
  readonly #index: number;
  usesTotals = false;

  constructor(context: Context, section: Section, page: string, totals: Totals | undefined) {
    this.#context = context;
    this.#totals = totals;
    this.#index = section.index;
    this.page = page;
    this.section = String(section.index + 1);
  }
  get pages(): string | undefined {
    this.usesTotals = true;
    return this.#totals && String(this.#totals.pages);
  }
  get sectionPages(): string | undefined {
    this.usesTotals = true;
    return this.#totals && String(this.#totals.sections[this.#index]);
  }
}

function layHeader(context: Context, facts: PageFacts, id: string | undefined, margins: Rect, page: Rect, mirrored: boolean, top: (height: number) => number): HeaderFragment | undefined {
  const text = id === undefined ? undefined : context.document.headers[id];
  if (!text) return undefined;
  const lay = (y: number): StoryFragment => layStory({
    context, facts, x: margins.x, y, width: margins.width, height: Infinity, spaceAbove: true,
    surroundings: { page, margin: margins, column: { ...margins, y }, mirrored },
  }, context.source.story(text)).fragment;
  let content = lay(top(0));
  if (top(content.height) !== top(0)) content = lay(top(content.height)); // a footer's floats go by where it begins
  return { id: id!, content };
}

// What floats in a header, for the text of the page to go around.
function floatObstacles(story: StoryFragment): Obstacle[] {
  return story.floats.flatMap(({ drawing, x, y, width, height }) => {
    const wrap = drawing?.anchor?.wrap;
    if (!drawing || !wrap || wrap === 'none') return [];
    const margin = drawing.margin ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const box = { x: story.x + x - margin.left, y: story.y + y - margin.top, width: width + margin.left + margin.right, height: height + margin.top + margin.bottom };
    return [{ owner: drawing, box, wrap: wrap === 'topAndBottom' ? wrap : 'square', ...(drawing.anchor!.wrapSide && { side: drawing.anchor!.wrapSide }) } as const];
  });
}

type Filled = Pick<LaidPage, 'bands' | 'notes' | 'rules' | 'next' | 'reach'>;

interface Columns {
  readonly flows: readonly Flowed[];
  readonly areas: readonly NoteArea[];
  readonly next?: Cursor;
  readonly stop?: Stop;
}

class PageFiller {
  readonly #context: Context;
  readonly #sections: Sections;
  readonly #facts: PageFacts;
  readonly #start: PageStart;
  readonly #body: Rect;
  readonly #page: Rect;
  readonly #mirrored: boolean;
  readonly #obstacles: Obstacles;
  readonly #bands: Band[] = [];
  readonly #notes: NoteFragment[] = [];
  readonly #rules: Rule[] = [];
  #rests: readonly NoteRest[];
  #y: number;
  #bottom: number;                         // of the room that is left: notes of earlier sections are below it
  #reach = 0;

  constructor(context: Context, sections: Sections, facts: PageFacts, start: PageStart, body: Rect, page: Rect, mirrored: boolean, obstacles: Obstacles) {
    this.#context = context;
    this.#sections = sections;
    this.#facts = facts;
    this.#start = start;
    this.#body = body;
    this.#page = page;
    this.#mirrored = mirrored;
    this.#obstacles = obstacles;
    this.#rests = start.notes;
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
      let last = { column: 0, y: this.#y };
      if (at.block < to) {
        const laid = this.#columns(section, boxes, at, to, above, goesOn);
        if (!laid) return undefined;
        last = this.#settle(section, boxes, laid, goesOn);
        if (laid.next) return this.#done({ section: index, at: laid.next, ...(laid.stop !== 'full' && { hard: true }), number: this.#numberAfter(index), lineNumber: 0, notes: this.#rests });
        above = boxes.length === 1 ? laid.flows.at(-1)!.above : undefined;
        if (above) this.#y -= above.after;
      }
      const rest = this.#endnotes(index, boxes, last, endnotes);
      if (rest) return this.#done({ section: index, at: { block: to }, endnotes: rest, number: this.#numberAfter(index), lineNumber: 0, notes: this.#rests });
      endnotes = undefined;
      at = { block: to };
      if (!following) {
        // Footnotes that are still not done get pages of their own.
        return this.#done(this.#rests.length ? { section: index, at, number: this.#numberAfter(index), lineNumber: 0, notes: this.#rests, endnotes: { index: Infinity, from: { block: 0 } } } : undefined);
      }
      if (!goesOn || following.props.start === 'nextColumn') {
        return this.#done({ section: index + 1, at, fresh: true, hard: true, number: following.props.pageNumbers?.start ?? this.#numberAfter(index), lineNumber: 0, notes: this.#rests });
      }
    }
  }

  #done(next: PageStart | undefined): Filled {
    return { bands: this.#aligned(), notes: this.#notes, rules: this.#rules, reach: this.#reach, ...(next && { next }) };
  }

  // The number of the next page. A section that begins in the middle of a page counts that page as its first.
  #numberAfter(index: number): number {
    const own = index > this.#start.section ? this.#sections.list[index]!.props.pageNumbers?.start : undefined;
    return (own ?? this.#start.number) + 1;
  }

  // Sections on one page may have margins of their own at the sides, not above and below.
  #across(section: Section): Pick<Rect, 'x' | 'width'> {
    return section.index === this.#start.section ? this.#body : marginBox(section.props, this.#start.number, this.#context.document.settings);
  }

  // ---- columns ----

  #columns(section: Section, boxes: readonly ColumnBox[], at: Cursor, to: number, above: Above | undefined, goesOn: boolean): Columns | undefined {
    const height = Math.max(this.#bottom - this.#y, 0);
    const laid = this.#fillColumns(boxes, at, to, above, height);
    if (!laid || !goesOn || boxes.length === 1 || laid.next) return laid;
    if (laid.flows.slice(0, -1).some((flowed) => flowed.stop === 'column')) return laid;
    // The section ends here and another follows below: its columns are made equally long.
    let low = 0, high = height, best: Columns = laid;
    const total = laid.flows.reduce((sum, flowed) => sum + flowed.bottom, 0);
    low = total / boxes.length / 2;
    high = Math.min(height, Math.max(...laid.flows.map((flowed) => flowed.bottom)));
    while (high - low > 0.5) {
      const middle = (low + high) / 2, tried = this.#fillColumns(boxes, at, to, above, middle);
      if (!tried) return undefined;
      if (tried.next || tried.flows.some((flowed) => flowed.bottom > middle + 0.05)) low = middle;
      else {
        best = tried;
        high = Math.min(middle, Math.max(...tried.flows.map((flowed) => flowed.bottom)));
      }
    }
    return best;
  }

  #fillColumns(boxes: readonly ColumnBox[], at: Cursor, to: number, above: Above | undefined, height: number): Columns | undefined {
    const flows: Flowed[] = [], areas: NoteArea[] = [], story = this.#context.source.body;
    const count = this.#obstacles.count, occupied = this.#y > this.#body.y + 0.05;
    this.#obstacles.back(count);
    let from: Cursor | undefined = at, stop: Stop | undefined;
    for (const [i, { x, width }] of boxes.entries()) {
      const notes = new NoteArea(this.#context, this.#facts, width, height, i ? [] : this.#rests);
      const flowed: Flowed | undefined = flow({
        context: this.#context, facts: this.#facts, x, y: this.#y, width, height, breaks: true, notes, obstacles: this.#obstacles,
        surroundings: { page: this.#page, margin: this.#body, column: { x, y: this.#body.y, width, height: this.#body.height }, mirrored: this.#mirrored },
        ...(occupied && !i && { occupied }), ...(above && !i && { above }),
        ...((stop ? stop === 'column' : !i && this.#start.hard && !this.#bands.length || occupied) && { spaceAbove: true }),
      }, story, from, to);
      if (!flowed) return undefined;
      flows.push(flowed);
      areas.push(notes);
      this.#reach = Math.max(this.#reach, flowed.reach);
      from = flowed.next;
      stop = flowed.stop;
      if (!from || stop === 'page') break;
      this.#obstacles.settle({ x, y: this.#y, width, height: flowed.bottom });
    }
    return { flows, areas, ...(from && { next: from, stop: stop! }) };
  }

  // Takes over what was laid out, and gives where its text ends.
  #settle(section: Section, boxes: readonly ColumnBox[], { flows, areas, next }: Columns, goesOn: boolean): { column: number; y: number } {
    const beneath = (section.props.footnotes ?? this.#context.document.settings.footnotes)?.position === 'beneathText';
    const bottom = this.#bottom, height = Math.max(...flows.map(({ fragment }) => fragment.height));
    this.#bands.push({ section, columns: flows.map((flowed) => flowed.fragment), x: boxes[0]!.x, y: this.#y, width: boxes.at(-1)!.x + boxes.at(-1)!.width - boxes[0]!.x, height });
    const rests: NoteRest[] = [];
    for (const [i, area] of areas.entries()) {
      const end = beneath ? this.#y + flows[i]!.fragment.height + area.height : bottom, settled = area.settle(boxes[i]!.x, end);
      this.#notes.push(...settled.notes);
      if (settled.rule) this.#rules.push(settled.rule);
      rests.push(...settled.rests);
      if (!beneath) this.#bottom = Math.min(this.#bottom, bottom - area.height);
    }
    this.#rests = rests;
    const column = flows.length - 1, last = { column, y: this.#y + flows[column]!.fragment.height };
    if (!next || goesOn) this.#y += height;
    return last;
  }

  // ---- endnotes ----

  // Puts notes where the section, or the document, ends. Gives where to go on if they do not all fit.
  #endnotes(index: number, boxes: readonly ColumnBox[], from: { column: number; y: number }, begun: PageStart['endnotes']): PageStart['endnotes'] {
    const list = this.#context.source.endnotes(index);
    let { column, y } = from, at = begun ?? { index: 0, from: { block: 0 } }, occupied = y > this.#body.y + 0.05;
    if (at.index >= list.length) return undefined;
    const rule = this.#context.noteRule('endnote', begun !== undefined, boxes[column]!.width);
    this.#rules.push({ ...rule.line, x: boxes[column]!.x + rule.line.x, y: y + rule.line.y });
    y += rule.height;
    while (at.index < list.length) {
      const { note, place } = list[at.index]!, { x, width } = boxes[column]!;
      const flowed = layStory({
        context: this.#context, facts: this.#facts, x, y, width, height: this.#bottom - y, spaceAbove: true, ...(occupied && { occupied }),
      }, this.#context.source.story(note.content), at.from);
      if (flowed.fragment.blocks.length) {
        this.#notes.push({ note, place, content: flowed.fragment });
        occupied = true;
      }
      y += flowed.fragment.height;
      at = flowed.next ? { index: at.index, from: flowed.next } : { index: at.index + 1, from: { block: 0 } };
      if (!flowed.next) continue;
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

const moved = (band: Band, by: number): Band => ({ ...band, y: band.y + by, columns: band.columns.map((column) => ({ ...column, y: column.y + by })) });

// Paragraphs moved apart until they fill the page.
function spread(column: StoryFragment, free: number): StoryFragment {
  const gaps = column.blocks.length - 1;
  if (gaps < 1 || free <= 0) return column;
  return { ...column, height: column.height + free, blocks: column.blocks.map((block, i) => ({ ...block, y: block.y + (free * i) / gaps })) };
}

export type { Surroundings };
