// Fills a room with a story, block after block, until one is full or the other is done. Pages, columns, cells, headers,
// notes, frames and text boxes are all laid out by this.
//
// What does not fit goes on elsewhere, from the cursor this returns. Where a break may be is decided backwards: when a
// block does not fit, the blocks before it that must stay with it are taken out again.
import type { Rect } from '../../core/paint/scene.ts';
import { equal } from '../../core/equal.ts';
import type { Line, ParagraphLayout } from '../../core/text/layout.ts';
import { isParagraph } from '../../core/text/text.ts';
import type { FrameProps } from '../model.ts';
import { anchoredSize, needsLine, placeAnchored, type Positions, type Surroundings } from './anchors.ts';
import type { Context } from './context.ts';
import type { BlockFormat, PageFacts, ParagraphBorders, ParagraphFormat, Story, TableFormat } from './format.ts';
import type { NoteArea, NoteReference } from './notes.ts';
import { Obstacles, type Obstacle } from './obstacles.ts';
import { layTable, notesInRow } from './tables.ts';
import type { BlockFragment, Cursor, FloatFragment, ParagraphFragment, StoryFragment } from './types.ts';

export interface Room {
  readonly context: Context;
  readonly facts: PageFacts;
  readonly x: number;                      // where it is, in the coordinates of the obstacles
  readonly y: number;
  readonly width: number;
  readonly height: number;                 // Infinity where nothing is ever broken
  readonly breaks?: boolean;               // page and column breaks mean something: in the body
  readonly occupied?: boolean;             // there is text above on this page, so moving on to the next page makes room
  readonly spaceAbove?: boolean;           // the space above the first paragraph counts
  readonly above?: Above;                  // the text goes on from other text right above it
  readonly surroundings?: Omit<Surroundings, 'paragraph' | 'line' | 'character'>; // absent: the room itself
  readonly obstacles?: Obstacles;          // absent: what floats here stays in here
  readonly notes?: NoteArea;
}
export interface Above {
  readonly after: number;
  readonly paragraph?: ParagraphFormat;
}

export interface Flowed {
  readonly fragment: StoryFragment;        // its height is that of what is in it, with the space below the last paragraph
  readonly next?: Cursor;                  // where to go on, if not all was placed
  readonly stop?: Stop;
  readonly above: Above;                   // what text right below has to know
  readonly bottom: number;                 // of the last paragraph, without the space below it
}
export type Stop = 'full' | 'page' | 'column';

const TOLERANCE = 0.05; // what is over by less than this fits: files round to a twentieth of a point

// The story, or as much of it as goes in. `undefined`: something that floats was found to take room from text that has
// been placed already, and the page has to begin again.
export function flow(room: Room & { readonly obstacles: Obstacles }, story: Story, from: Cursor, to: number): Flowed | undefined {
  return new Flow(room, story, from, to).run();
}

// The same for a text that has what floats in it to itself.
export function layStory(room: Room, story: Story, from: Cursor = { block: 0 }, to = story.text.blocks.length): Flowed {
  const obstacles = new Obstacles();
  for (;;) {
    const flowed = flow({ ...room, obstacles }, story, from, to);
    if (flowed) return flowed;
    obstacles.again();
  }
}

type Step =
  | { readonly fragment: BlockFragment; readonly next?: Cursor; readonly stop?: Stop }
  | 'over'                                 // it does not fit
  | 'again';                               // see `flow`

interface Mark {
  readonly y: number;
  readonly above: Above;
  readonly floats: number;
  readonly notes: number;
  readonly obstacles: number;
}

class Flow {
  readonly #room: Room & { readonly obstacles: Obstacles };
  readonly #story: Story;
  readonly #from: Cursor;
  readonly #to: number;
  readonly #blocks: BlockFragment[] = [];
  readonly #floats: FloatFragment[] = [];
  readonly #marks: Mark[] = [];            // the state before each block, to go back to
  #y = 0;                                  // the bottom of what has been placed
  #above: Above;
  #started = false;                        // something that takes up room has been placed

  constructor(room: Room & { readonly obstacles: Obstacles }, story: Story, from: Cursor, to: number) {
    this.#room = room;
    this.#story = story;
    this.#from = from;
    this.#to = to;
    this.#above = room.above ?? { after: 0 };
  }

  run(): Flowed | undefined {
    let index = this.#from.block;
    while (index < this.#to) {
      const format = this.#story.format(index);
      const count = this.#place(index, format);
      if (count === 'again') return undefined;
      if (typeof count === 'object') return count;
      index += count;
    }
    return this.#done();
  }

  // Places a block, or several that belong together. Gives how many, or what came out if this was the last here.
  #place(index: number, format: BlockFormat): number | Flowed | 'again' {
    const from = index === this.#from.block ? this.#from : { block: index };
    this.#marks.push({ y: this.#y, above: this.#above, floats: this.#floats.length, notes: this.#room.notes?.count ?? 0, obstacles: this.#room.obstacles.count });
    if (format.kind === 'empty') return this.#empty();
    if (format.kind === 'paragraph' && format.frame) return this.#frame(index, format, format.frame);
    if (this.#breaksBefore(format, from)) return this.#done({ block: index }, 'page');
    const step = format.kind === 'table' ? this.#table(index, format, from) : this.#paragraph(index, format, from.offset ?? 0);
    if (step === 'again') return 'again';
    if (step === 'over') return this.#retreat(index);
    this.#blocks.push(step.fragment);
    this.#started = true;
    if (step.next) return this.#done(step.next, step.stop);
    if (step.stop) return this.#done({ block: index + 1 }, step.stop);
    return 1;
  }

  #empty(): number {
    this.#blocks.push({ type: 'empty', y: this.#y });
    return 1;
  }

  get #occupied(): boolean {
    return this.#started || this.#room.occupied === true;
  }

  // ---- breaks ----

  #breaksBefore(format: ParagraphFormat | TableFormat, from: Cursor): boolean {
    if (!this.#room.breaks || !this.#occupied || from.offset || from.row) return false;
    return breaksBefore(format);
  }

  // The block does not fit. What has to stay with it goes to the next page too, unless that is all there is here: then
  // it cannot be helped.
  #retreat(index: number): Flowed {
    const first = this.#from.block;
    let at = index;
    while (at > first && keepsWithNext(this.#story.format(at - 1))) at--;
    if (at === first && (!this.#room.occupied || this.#from.offset !== undefined || this.#from.row !== undefined)) at = index;
    const mark = this.#marks[at - first]!;
    this.#y = mark.y;
    this.#above = mark.above;
    this.#blocks.length = at - first;
    this.#floats.length = mark.floats;
    this.#room.notes?.back(mark.notes);
    this.#room.obstacles.back(mark.obstacles);
    return this.#done(at === first ? this.#from : { block: at }, 'full');
  }

  #done(next?: Cursor, stop: Stop = 'full'): Flowed {
    const { x, y, width } = this.#room;
    const last = this.#blocks.at(-1);
    if (next && last?.type === 'paragraph' && last.joinsBelow) this.#blocks[this.#blocks.length - 1] = { ...last, joinsBelow: false };
    const fragment: StoryFragment = {
      text: this.#story.text, from: this.#from, x, y, width, height: this.#y + (next ? 0 : this.#above.after), blocks: this.#blocks, floats: this.#floats,
    };
    return { fragment, above: this.#above, bottom: this.#y, ...(next && { next, stop }) };
  }

  // ---- paragraphs ----

  #paragraph(index: number, format: ParagraphFormat, offset: number): Step {
    const { context, facts, width, breaks } = this.#room;
    if (this.#room.obstacles.unwanted(format.floats) && this.#occupied && !offset) return 'over';
    const text = format.text(facts), borders = format.borders;
    const joinsAbove = !offset && joined(this.#above.paragraph, format) && this.#blocks.at(-1)?.type === 'paragraph';
    const following = index + 1 < this.#to ? this.#story.format(index + 1) : undefined;
    const joinsBelow = following?.kind === 'paragraph' && joined(format, following);
    const gap = offset ? 0 : this.#gap(format), top = this.#y + gap;
    const above = offset ? 0 : joinsAbove ? thickness(borders?.between) : thickness(borders?.top);
    const below = joinsBelow ? 0 : thickness(borders?.bottom);
    const textTop = top + above;

    const measure = (): ParagraphLayout => this.#lines(text, offset, textTop);
    let layout = measure(), count = 0, stop: Stop | undefined;
    let until = Infinity; // what floats and is anchored from here on goes to the next page with its line
    for (;;) {
      const floats = format.floats.filter((float) => float.offset >= offset && float.offset < until);
      const placed = this.#floating(index, floats, layout, offset, { x: this.#room.x, y: this.#room.y + top, width, height: 0 }, textTop);
      if (placed === 'again') return 'again';
      if (placed) layout = measure();
      ({ count, stop } = this.#fit(index, format, layout, offset, textTop, below));
      const end = layout.lines[count]?.start;
      if (end === undefined || !floats.some((float) => float.offset >= end)) break;
      this.#undoFloats();
      until = end;
      layout = measure();
    }

    const { lines } = layout, first = firstLine(layout, offset);
    if (count === first) {
      this.#undoFloats();
      return 'over';
    }
    const ended = count === lines.length || (stop && restIsEmpty(layout, count, context.breakTakesMark));
    const last = lines[count - 1]!;
    const bottom = textTop + last.top + last.height - lines[first]!.top + (ended ? below : 0) + (offset ? 0 : 0);
    const fragment: ParagraphFragment = {
      type: 'paragraph', format, layout, first, last: count, x: 0, y: top, width, height: bottom - top, textTop: textTop - top,
      ...(joinsAbove && { joinsAbove, gapAbove: gap }), ...(joinsBelow && ended && !stop && { joinsBelow }),
    };
    this.#y = bottom;
    this.#above = { after: format.after, paragraph: format };
    if (ended) return { fragment, ...(stop && breaks && { stop }) };
    return { fragment, next: { block: index, offset: lines[count]!.start }, stop: stop ?? 'full' };
  }

  // The space between the paragraph before and this one.
  #gap(format: ParagraphFormat): number {
    const { above, spaceAbove, context } = this.#room, before = this.#above.paragraph;
    if (!this.#started && !above) return spaceAbove || format.props.pageBreakBefore ? (format.automaticBefore ? 0 : format.before) : 0;
    if (!before) return format.before;
    const alike = before.style === format.style;
    const after = alike && before.props.contextualSpacing ? 0 : this.#above.after;
    const own = alike && format.props.contextualSpacing ? 0 : format.before;
    return context.addsSpacing ? after + own : Math.max(after, own);
  }

  #lines(text: ReturnType<ParagraphFormat['text']>, offset: number, top: number): ParagraphLayout {
    const { context, obstacles, x, y, width } = this.#room;
    const layout = context.lines(text, width, offset);
    if (!obstacles.near(x, width, y + top, layout.height)) return layout;
    return context.linesAround(text, offset, y + top, (lineTop, height) => {
      const { spans, next } = obstacles.free(x, width, lineTop, height);
      return { spans: spans.map((span) => ({ x: span.x - x, width: span.width })), ...(next !== undefined && { next }) };
    });
  }

  // How many lines go in, up to which one, and what else ends them here.
  #fit(index: number, format: ParagraphFormat, layout: ParagraphLayout, offset: number, textTop: number, below: number): { count: number; stop?: Stop } {
    const { notes, height, breaks } = this.#room, { lines } = layout;
    const first = firstLine(layout, offset), start = lines[first]!.top, marks: number[] = [];
    let count = first;
    for (; count < lines.length; count++) {
      const line = lines[count]!, bottom = textTop + line.top - start + line.height + (count === lines.length - 1 ? below : 0);
      marks.push(notes?.count ?? 0);
      const forced = count === first && !this.#occupied;
      if (bottom > height + TOLERANCE && !forced) break;
      if (notes && !notes.take(this.#notesOn(index, format, line), bottom, forced)) break;
      if (breaks && (line.ends === 'page' || line.ends === 'column')) return { count: count + 1, stop: line.ends };
    }
    const kept = breakableAt(format, lines.length, first, count, offset > 0, this.#occupied);
    if (kept < count) notes?.back(marks[kept - first]!);
    return { count: kept };
  }

  #notesOn(block: number, format: ParagraphFormat, line: Line): NoteReference[] {
    return format.notes.filter(({ offset }) => offset >= line.start && offset < line.end)
      .map(({ offset, note }) => ({ note, place: { block, path: [offset] } }));
  }

  // ---- what floats ----

  // Finds places for the drawings anchored in a paragraph. True if its lines have to go around one.
  #floating(index: number, floats: ParagraphFormat['floats'], layout: ParagraphLayout, offset: number, paragraph: Rect, textTop: number): boolean | 'again' {
    const { context, obstacles } = this.#room;
    let around = false;
    for (const { offset: at, drawing } of floats) {
      const anchor = drawing.anchor!, surroundings = this.#surroundings(paragraph, needsLine(anchor) ? this.#lineAt(layout, offset, at, textTop) : {});
      const own = context.drawingSize(drawing), size = anchoredSize(anchor, own, surroundings);
      let box = placeAnchored(anchor, size, surroundings);
      if (anchor.overlap === false) box = obstacles.clearOf(box);
      this.#float({ ...box, block: index - this.#from.block, offset: at, z: anchor.z ?? 0, drawing, ...(anchor.behind && { behind: true }) });
      if (anchor.wrap === 'none') continue;
      const margin = drawing.margin ?? { top: 0, right: 0, bottom: 0, left: 0 };
      const outline = anchor.wrap === 'square' || anchor.wrap === 'topAndBottom' ? undefined : anchor.wrapPolygon;
      const added = this.#avoid({
        owner: drawing, wrap: anchor.wrap === 'through' ? 'tight' : anchor.wrap, box: grown(turnedBox(box, drawing.drawing.frame?.rotation ?? 0), margin),
        ...(anchor.wrapSide && { side: anchor.wrapSide }),
        ...(outline && { outline: outline.map(([x, y]) => [box.x + x * box.width, box.y + y * box.height] as const) }),
      });
      if (added === 'again') return 'again';
      around = true;
    }
    return around;
  }

  // Keeps text away from something. The text above it on the page may have to move too: then all begins again, with
  // the obstacle known from the start.
  #avoid(obstacle: Obstacle): 'again' | undefined {
    const { obstacles, x, y, width } = this.#room;
    return obstacles.add(obstacle, { x, y, width, height: this.#started ? this.#y : 0 }) ? undefined : 'again';
  }

  // Takes a float up, from the coordinates of the page to the story's own.
  #float(float: FloatFragment): void {
    this.#floats.push({ ...float, x: float.x - this.#room.x, y: float.y - this.#room.y });
  }

  #undoFloats(): void {
    const mark = this.#marks.at(-1)!;
    this.#floats.length = mark.floats;
    this.#room.obstacles.back(mark.obstacles);
  }

  #surroundings(paragraph: Rect, line: Pick<Surroundings, 'line' | 'character'> = {}): Surroundings {
    const { x, y, width, height, surroundings } = this.#room;
    const own = { x, y, width, height: Number.isFinite(height) ? height : 0 };
    return { page: own, margin: own, column: own, ...surroundings, ...line, paragraph };
  }

  #lineAt(layout: ParagraphLayout, from: number, offset: number, textTop: number): Pick<Surroundings, 'line' | 'character'> {
    const first = layout.lines[firstLine(layout, from)]!;
    const line = layout.lines.find((candidate) => offset < candidate.end) ?? layout.lines.at(-1)!;
    const fragment = line.fragments.find((candidate) => candidate.end > offset) ?? line.fragments.at(-1);
    return {
      line: { x: this.#room.x, y: this.#room.y + textTop + line.top - first.top, width: this.#room.width, height: line.height },
      character: this.#room.x + (fragment?.x ?? line.x),
    };
  }

  // Paragraphs in a frame: they are laid out on their own, and the text after them goes around.
  #frame(index: number, format: ParagraphFormat, frame: FrameProps): number | 'again' {
    const { context, facts, x, y, width } = this.#room;
    let count = 1;
    for (let next; index + count < this.#to && (next = this.#story.format(index + count)).kind === 'paragraph' && equal(next.frame, frame); count++);
    const top = this.#y + (this.#started || this.#room.above ? this.#above.after : 0);
    const inside = (roomWidth: number) => layStory({ context, facts, x: 0, y: 0, width: roomWidth, height: Infinity, spaceAbove: true }, this.#story, { block: index }, index + count);
    const own = frame.width ?? Math.min(width, widest(inside(width).fragment));
    const { fragment } = inside(own + 0.01), wanted = frame.height;
    const height = wanted?.rule === 'exactly' ? wanted.points : Math.max(fragment.height, wanted?.points ?? 0);
    const surroundings = this.#surroundings({ x, y: y + top, width, height: 0 });
    const marginX = frame.marginX ?? 0, marginY = frame.marginY ?? 0;
    const positions: Positions = frame.dropCap === 'margin' ? { x: { relativeTo: 'column', offset: -own - marginX } } : frame.dropCap ? {} : frame;
    const box = placeAnchored(positions, { width: own, height }, surroundings);
    this.#float({ ...box, block: index - this.#from.block, offset: 0, z: 0, content: { ...fragment, height } });
    for (let i = 0; i < count; i++) {
      if (i) this.#marks.push(this.#marks.at(-1)!);
      this.#empty();
    }
    if (frame.wrap === 'none' || frame.dropCap === 'margin') return count;
    // A drop cap is as high as its lines, which are not exactly those of the text beside it.
    const kept = frame.dropCap ? { ...box, width: own + marginX, height: Math.max(height - DROP_CAP_SLACK, 1) } : grown(box, { top: marginY, right: marginX, bottom: marginY, left: marginX });
    return this.#avoid({ owner: format.props, box: kept, wrap: frame.wrap === 'notBeside' ? 'topAndBottom' : 'square' }) ?? count;
  }

  // ---- tables ----

  #table(index: number, format: TableFormat, from: Cursor): Step {
    const { context, facts, x, y, width, height, notes, obstacles } = this.#room;
    const top = this.#y + (this.#started || this.#room.above ? this.#above.after : 0);
    if (format.props.floating && !from.row && !from.cells) {
      const floated = this.#floatingTable(index, format, top);
      if (floated) return floated;
    }
    const measured = context.table(format, width, facts);
    // A table does not go around things: it moves beside them, or below.
    let left = measured.x, down = top;
    for (;;) {
      if (!obstacles.near(x, width, y + down, 1)) break;
      const { spans, next } = obstacles.free(x, width, y + down, 1);
      const span = spans.find((candidate) => candidate.width >= measured.width - 1);
      if (span) { left = Math.max(left, Math.min(span.x - x, left + width)); if (span.x - x > left) left = span.x - x; break; }
      const lower = next ?? obstacles.nextBelow(y + down);
      if (lower === undefined) break;
      down = lower - y;
    }
    const laid = layTable({
      measured, from, facts, context, height: height - down, forced: !this.#occupied,
      ...(notes && { takeNotes: (row, bottom, forced) => notes.take(notesInRow(row, format).map((found) => ({ note: found.note, place: { block: index, path: [0, ...found.path] } })), down + bottom, forced) }),
    });
    if (!laid) return 'over';
    this.#y = down + laid.height;
    this.#above = { after: 0 };
    return {
      fragment: { type: 'table', format, grid: measured.grid, x: left, y: down, width: measured.width, height: laid.height, rows: laid.rows },
      ...(laid.next && { next: { block: index, ...laid.next }, stop: laid.stop ?? 'full' }),
    };
  }

  // A table that stands beside the text. One too wide for that, or too long for what is left of the page, is laid
  // out like any other.
  #floatingTable(index: number, format: TableFormat, top: number): Step | undefined {
    const { context, facts, x, y, width, height } = this.#room, floating = format.props.floating!;
    const measured = context.table(format, width, facts);
    const surroundings = this.#surroundings({ x, y: y + top, width, height: 0 });
    const laid = layTable({ measured, from: { block: index }, facts, context, height: Infinity, forced: true })!;
    let box = placeAnchored(floating, { width: measured.width, height: laid.height }, surroundings);
    const inText = (floating.y?.relativeTo ?? 'paragraph') === 'paragraph';
    if (inText && (top + laid.height > height || measured.width > width - 36)) return undefined;
    box = this.#room.obstacles.clearOf(box);
    const table: BlockFragment = { type: 'table', format, grid: measured.grid, x: 0, y: 0, width: measured.width, height: laid.height, rows: laid.rows };
    this.#float({
      ...box, block: index - this.#from.block, offset: 0, z: 0,
      content: { text: this.#story.text, from: { block: index }, x: 0, y: 0, width: box.width, height: box.height, blocks: [table], floats: [] },
    });
    const margin = floating.margin, kept = grown(box, { top: margin?.top ?? 0, bottom: margin?.bottom ?? 0, left: margin?.start ?? 0, right: margin?.end ?? 0 });
    if (this.#avoid({ owner: format.table, box: kept, wrap: 'square' })) return 'again';
    return { fragment: { type: 'empty', y: this.#y } };
  }
}

const DROP_CAP_SLACK = 2;

export function breaksBefore(format: BlockFormat): boolean {
  if (format.kind === 'paragraph') return format.props.pageBreakBefore === true && !format.frame;
  const first = format.kind === 'table' ? format.rows[0]?.cells[0]?.story.format(0) : undefined;
  return first !== undefined && breaksBefore(first);
}

export function keepsWithNext(format: BlockFormat): boolean {
  if (format.kind === 'paragraph') return format.props.keepWithNext === true || format.frame !== undefined;
  return format.kind === 'table' && format.props.floating !== undefined;
}

// How many lines may stay when only those before `count` fit: two at least on each side of a break, all or none of a
// paragraph whose lines are kept together. If there is nothing above to go on without, they stay as they fit.
function breakableAt(format: ParagraphFormat, total: number, first: number, count: number, continued: boolean, occupied: boolean): number {
  if (count === total) return count;
  const { keepLines, widowControl = true } = format.props;
  if (keepLines && occupied && !continued) return first;
  if (!widowControl) return count;
  const kept = Math.min(count, total - 2);
  if (kept >= first + (continued ? 1 : 2)) return kept;
  return occupied ? first : Math.max(count, first + 1);
}

// The line that a cursor points to. A layout from an offset begins there; one of the whole paragraph is used again if
// a line of it begins there too.
export function firstLine(layout: ParagraphLayout, offset: number): number {
  if (!offset) return 0;
  const index = layout.lines.findIndex((line) => line.start >= offset);
  return index < 0 ? layout.lines.length - 1 : index;
}

// After a page break at the end of a paragraph there is only its mark, which stays on the page.
function restIsEmpty({ lines }: ParagraphLayout, count: number, takesMark: boolean): boolean {
  return !takesMark && count === lines.length - 1 && lines[count]!.fragments.every((fragment) => fragment.kind === 'mark' || !fragment.width);
}

const thickness = (border: ParagraphBorders['top']): number => (border && border.style !== 'none' ? border.width + (border.space ?? 0) : 0);

// Paragraphs with the same borders and indents share one box.
function joined(a: ParagraphFormat | undefined, b: ParagraphFormat): boolean {
  if (!a?.borders && !a?.shading) return false;
  return equal(a.borders, b.borders) && equal(a.shading, b.shading) && (a.props.indentStart ?? 0) === (b.props.indentStart ?? 0) &&
    (a.props.indentEnd ?? 0) === (b.props.indentEnd ?? 0) && Math.min(a.props.indentFirst ?? 0, 0) === Math.min(b.props.indentFirst ?? 0, 0) && equal(a.frame, b.frame);
}

const grown = (box: Rect, by: { top: number; right: number; bottom: number; left: number }): Rect =>
  ({ x: box.x - by.left, y: box.y - by.top, width: box.width + by.left + by.right, height: box.height + by.top + by.bottom });

// The upright box around one that is turned about its middle.
function turnedBox(box: Rect, degrees: number): Rect {
  if (!degrees) return box;
  const angle = (degrees * Math.PI) / 180, cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  const width = box.width * cos + box.height * sin, height = box.width * sin + box.height * cos;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

const widest = (fragment: StoryFragment): number => fragment.blocks.reduce((most, block) => Math.max(most,
  block.type === 'paragraph' ? block.layout.width : block.type === 'table' ? block.width : 0), 0);

export const isText = (story: Story, index: number): boolean => isParagraph(story.text.blocks[index]);
