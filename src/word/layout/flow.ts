// Fills a room with a story, block after block, until one is full or the other is done. Pages, columns, cells, headers,
// notes, frames and text boxes are all laid out by this.
//
// What does not fit goes on elsewhere, from the cursor this returns. Where a break may be is decided backwards: when a
// block does not fit, the blocks before it that must stay with it are taken out again.
import type { Drawing } from '../../core/drawing/model.ts';
import { invertMatrix, type Rect } from '../../core/paint/scene.ts';
import { equal } from '../../core/equal.ts';
import { caretAt, openingOf, type Line, type ParagraphLayout } from '../../core/text/layout.ts';
import type { Anchor, FrameProps } from '../model.ts';
import { anchoredSize, followsText, needsLine, pageAround, placeAnchored, placeBeside, turnedSurroundings, type Positions, type Surroundings } from './anchors.ts';
import { breakableAt, breaksBefore, breaksHere, firstLine, frameAround, isDivided, keepsWithNext, onlyMark, reachesUp, restIsEmpty, TOLERANCE } from './breaks.ts';
import { withDrawingsOnPage } from './cell-drawings.ts';
import type { Context, Vertical } from './context.ts';
import type { BlockFormat, PageFacts, ParagraphBorders, ParagraphFormat, Story, TableFormat } from './format.ts';
import type { NoteArea, NoteReference } from './notes.ts';
import { aroundDrawing, grown, Obstacles, overhangOf, turnedObstacle, type Obstacle } from './obstacles.ts';
import { floatBottom, overhang } from './measure-table.ts';
import { isVisible, roomOfBorder } from '../../core/text/strokes.ts';
import { shadowOf } from './paragraph.ts';
import { isKeptWithNext, layTable } from './tables.ts';
import { placeTogether } from './together.ts';
import { turnedRect, turnMatrix, type Turn } from './turn.ts';
import type { BlockFragment, Cursor, FloatFragment, ParagraphFragment, RowFragment, StoryFragment } from './types.ts';

export interface Room {
  readonly context: Context;
  readonly facts: PageFacts;
  readonly x: number;                      // where it is, in the coordinates of the obstacles
  readonly y: number;
  readonly width: number;
  readonly height: number;                 // Infinity where nothing is ever broken
  readonly breaks?: boolean;               // page and column breaks mean something: in the body
  readonly occupied?: boolean;             // there is text above on this page, so moving on to the next page makes room
  readonly afterColumn?: boolean;          // the page has an earlier column
  readonly wider?: number;                 // a later column that may fit a whole paragraph
  readonly spaceAbove?: boolean;           // the space above the first paragraph counts,
  readonly spaceTaken?: number;            // but for this: the space below the text that came before it
  readonly framed?: boolean;               // it is that of a frame: what is in it does not go to one
  readonly vertical?: Vertical;            // it will be turned to run down
  readonly above?: Above;                  // the text goes on from other text right above it
  readonly goesOver?: boolean;             // text over what floats in it instead of beside that
  readonly isCell?: boolean;               // of a table
  readonly isParted?: boolean;             // and of a row that does not go in whole: the space below the text has to go in too
  readonly holdsFloats?: true;             // a cell: as high as what text goes around in it, not only as its text
  readonly surroundings?: Omit<Surroundings, 'paragraph' | 'line' | 'character'>; // absent: the room itself
  readonly obstacles?: Obstacles;          // absent: what floats here stays in here
  readonly notes?: NoteArea;
  readonly tables?: readonly Cursor[];     // floating ones from before that go on here
  readonly enough?: Enough;                // the view without pages: when to stop, though there is room without end
}
// So high at least, or only as high as `least` before one of the blocks that other stretches begin with already.
export interface Enough {
  readonly height: number;
  readonly least: number;
  readonly known: ReadonlySet<number>;
}
export interface Above {
  readonly after: number;
  readonly gone?: number;                  // space that is not there, though the space above what follows is less by it
  readonly lines?: number;                 // what a multiple of the line height has added below the last line: part of that line's height
  readonly paragraph?: LowerEdge;
  readonly mark?: string;                  // the style of the mark that ends the table
}
// What a paragraph means for the one after it.
export type LowerEdge = Pick<ParagraphFormat, 'style' | 'borders' | 'shading' | 'frame' | 'automaticAfter'> & {
  readonly props: Pick<ParagraphFormat['props'], 'contextualSpacing' | 'list' | 'boxShadow' | 'indentStart' | 'indentEnd' | 'indentFirst'> };

export interface Flowed {
  readonly reach: number;                  // one beyond the last block that was looked at
  readonly fragment: StoryFragment;        // its height is that of what is in it, with the space below the last paragraph
  readonly next?: Cursor;                  // where to go on, if not all was placed
  readonly stop?: Stop;
  readonly tables: readonly Cursor[];      // floating ones that go on elsewhere while the text went on beside them
  readonly above: Above;                   // what text right below has to know
  readonly bottom: number;                 // of the last paragraph, without the space below it,
  readonly hanging: number;                // and how much of that may be beyond the end of the room
  readonly around?: readonly Obstacle[];   // what of it floats and has text beside it
}
export type Stop = 'full' | 'page' | 'column';

// The story, or as much of it as goes in. `undefined`: something that floats was found to take room from text that has
// been placed already, and the page has to begin again.
export function flow(room: Room & { readonly obstacles: Obstacles }, story: Story, from: Cursor, to: number): Flowed | undefined {
  return new Flow(room, story, from, to).run();
}

// The same for a text that has what floats in it to itself.
export function layStory(room: Room, story: Story, from: Cursor = { block: 0 }, to = story.text.blocks.length): Flowed {
  const obstacles = new Obstacles([], room.goesOver);
  for (;;) {
    const flowed = flow({ ...room, obstacles }, story, from, to);
    if (flowed) return { ...flowed, around: obstacles.found };
    obstacles.again();
  }
}

type Step =
  | { readonly fragment: BlockFragment; readonly next?: Cursor; readonly stop?: Stop }
  | 'over'                                 // it does not fit
  | 'again';                               // see `flow`

// The lines of a paragraph from `first` on. Their tops count from `origin`.
interface Lines {
  readonly layout: ParagraphLayout;
  readonly first: number;
  readonly origin: number;
}

interface Mark {
  readonly y: number;
  readonly hanging: number;
  readonly above: Above;
  readonly floats: number;
  readonly notes: number;
  readonly obstacles: number;
  readonly tables: number;
}

const NO_NOTES: readonly NoteReference[] = [];

class Flow {
  readonly #room: Room & { readonly obstacles: Obstacles };
  readonly #story: Story;
  readonly #from: Cursor;
  readonly #to: number;
  readonly #blocks: BlockFragment[] = [];
  readonly #floats: FloatFragment[] = [];
  readonly #tables: Cursor[] = [];         // floating ones that are not done
  readonly #marks: Mark[] = [];            // the state before each block, to go back to
  #y = 0;                                  // the bottom of what has been placed,
  #hanging = 0;                            // and how much of it need not go in
  #above: Above;
  #reach = 0;
  #started = false;                        // something that takes up room has been placed

  constructor(room: Room & { readonly obstacles: Obstacles }, story: Story, from: Cursor, to: number) {
    this.#room = room;
    this.#story = story;
    this.#from = from;
    this.#to = to;
    this.#above = room.above ?? { after: 0 };
  }

  run(): Flowed | undefined {
    for (const from of this.#room.tables ?? []) {
      if (this.#floatingTable(from.block, this.#story.format(from.block) as TableFormat, from) === 'again') return undefined;
    }
    let index = this.#from.block;
    while (index < this.#to) {
      const format = this.#story.format(index);
      this.#reach = Math.max(this.#reach, Math.min(index + 2, this.#to));
      const count = this.#place(index, format);
      if (count === 'again') return undefined;
      if (typeof count === 'object') return count;
      index += count;
      if (index < this.#to && this.#isEnough(index)) return this.#done({ block: index });
    }
    return this.#done();
  }

  // Places a block, or several that belong together. Gives how many, or what came out if this was the last here.
  #place(index: number, format: BlockFormat): number | Flowed | 'again' {
    const from = index === this.#from.block ? this.#from : { block: index };
    this.#marks.push({ y: this.#y, hanging: this.#hanging, above: this.#above, floats: this.#floats.length, notes: this.#room.notes?.count ?? 0,
      obstacles: this.#room.obstacles.count, tables: this.#tables.length });
    if (format.kind === 'empty') {
      const { paragraph } = this.#above, { style } = format;
      if (paragraph && style !== undefined && style !== paragraph.style) this.#above = { ...this.#above, paragraph: { ...paragraph, style } };
      return this.#empty();
    }
    const around = frameAround(format), frame = around && this.#leavesText(around) ? around : undefined;
    if (!frame && format.kind === 'paragraph' && (this.#endsCell(index, format) || (this.#lastBlock() && this.#endsSection(index, format)))) return 1;
    if (this.#breaksBefore(format, from)) return this.#done({ block: index }, 'page');
    if (frame) return this.#frame(index, format, frame);
    const step = format.kind === 'table' ? this.#table(index, format, from) : this.#paragraph(index, format, from.offset ?? 0);
    if (step === 'again') return 'again';
    if (step === 'over') return this.#retreat(index);
    this.#blocks.push(step.fragment);
    this.#started = true;
    if (step.next) return this.#done(step.next, step.stop);
    if (step.stop) {
      const along = step.stop === 'page' && index + 1 < this.#to && this.#endsSection(index + 1, this.#story.format(index + 1));
      return this.#done({ block: index + (along ? 2 : 1) }, step.stop);
    }
    return 1;
  }

  #isEnough(index: number): boolean {
    const { enough } = this.#room;
    return enough !== undefined && this.#y >= (enough.known.has(index) ? enough.least : enough.height) && this.#nothingBelow(this.#y)
      && !reachesUp(this.#story.format(index));
  }
  #nothingBelow(y: number): boolean {
    return !this.#room.obstacles.reachBelow(y) && this.#floats.every((float) => float.y + float.height <= y + TOLERANCE);
  }

  // Whether a paragraph is nothing but the mark of a section break. That takes no room and has no borders: only the space
  // below what is above it is there (word-balance2.docx, word-stops-text.docx PB2). It is on the same page as a page break
  // before it. But as all there is of a section, and since Word 2013 after a table, it is a line like any other (word-header-columns.docx).
  // Until Word 2010 a table or frame that stands beside the text does not count as what is above it (asked of Word 2021 with 170 documents).
  #endsSection(index: number, format: BlockFormat): boolean {
    if (!this.#isSectionMark(index, format)) return false;
    const { paragraph, after } = this.#above;
    this.#withoutRoom(format, paragraph?.props.contextualSpacing && paragraph.style === format.style ? 0 : after);
    this.#above = { after: 0, gone: format.after, paragraph: { style: format.style, props: {} } };
    return true;
  }
  #isSectionMark(index: number, format: BlockFormat): format is ParagraphFormat {
    if (format.kind !== 'paragraph' || !format.props.section || format.frame || this.#room.context.document.settings.textRules === 'writer') return false;
    let at = index - 1;
    if (this.#room.context.looksPastFloats) while (at >= 0 && standsBeside(this.#story.format(at))) at--;
    const before = at >= 0 ? this.#story.format(at) : undefined;
    return (before?.kind === 'paragraph' ? !before.props.section : before?.kind === 'table' && this.#room.context.looksPastFloats) && this.#isEmpty(format);
  }
  #lastBlock(): BlockFragment | undefined {
    return this.#room.context.looksPastFloats ? this.#blocks.findLast(({ type }) => type !== 'empty') : this.#blocks.at(-1);
  }

  // Where that mark has a line, a table or frame right before it does not move it: it stays behind that, since Word 2013 only if it begins above.
  #staysBehind(format: ParagraphFormat, top: number): boolean {
    const { context, obstacles, y } = this.#room, index = this.#from.block + this.#blocks.length, last = obstacles.found.at(-1);
    return index > 0 && format.props.section !== undefined && last !== undefined && standsBeside(this.#story.format(index - 1)) && this.#isEmpty(format)
      && context.document.settings.textRules !== 'writer' && (context.looksPastFloats || y + top < last.box.y - 0.01);
  }

  // The paragraph that every cell has to end with takes no room after a table (word-nested-tables.docx, word-stops-tables.docx RW2).
  // So it is in Writer, unless there is a bookmark in it.
  #endsCell(index: number, format: ParagraphFormat): boolean {
    const { isCell, context: { document: { settings } } } = this.#room, { length } = this.#story.text.blocks;
    if (!isCell || !index || index !== length - 1 || settings.olderSpacing?.lineAtCellEnd || (settings.textRules === 'writer' && format.block.content.length)) return false;
    const before = this.#story.format(index - 1);
    if (before.kind !== 'table' || before.props.floating || !this.#isEmpty(format)) return false;
    this.#withoutRoom(format);
    this.#above = { after: 0, paragraph: format };
    return true;
  }

  #isEmpty(format: ParagraphFormat): boolean {
    const { context, facts, width } = this.#room, text = format.text(facts, width), { lines } = context.lines(text, width, 0);
    return lines.length === 1 && !text.label && !format.floats.length && onlyMark(lines[0]!);
  }

  // Places a paragraph without any height.
  #withoutRoom(format: ParagraphFormat, below = 0): void {
    const { context, facts, width } = this.#room, layout = context.lines(format.text(facts, width), width, 0);
    this.#y += below;
    this.#blocks.push({ type: 'paragraph', format, layout, first: 0, last: 1, begins: true, x: 0, y: this.#y, width, height: 0, textTop: 0 });
  }

  #empty(): number {
    this.#blocks.push({ type: 'empty', y: this.#y });
    return 1;
  }

  // What is next to a block, but for hidden paragraphs and marks, as where a content control or a bookmark begins: those come
  // between nobody (BusinessLetter_TP10067038.dotx).
  #shownBefore(index: number): BlockFragment | undefined {
    let at = index - 1;
    while (at >= this.#from.block && this.#story.format(at).kind === 'empty') at--;
    return at < this.#from.block ? undefined : this.#blocks[at - this.#from.block];
  }
  #shownAfter(index: number): number {
    let at = index + 1;
    while (at < this.#to && this.#story.format(at).kind === 'empty') at++;
    return at;
  }

  get #occupied(): boolean {
    return this.#started || this.#room.occupied === true || this.#room.tables !== undefined;
  }

  // Where a table or something in a frame begins: below the space after the last paragraph.
  get #below(): number { return this.#y + (this.#started || this.#room.above ? this.#above.after : 0); }

  // ---- breaks ----

  // Also before a frame, and after nothing but frames: a page of a converted file is often made of them alone.
  #breaksBefore(format: ParagraphFormat | TableFormat, from: Cursor): boolean {
    if (!this.#room.breaks || !(this.#occupied || this.#floats.length) || from.offset || from.row) return false;
    return breaksBefore(format);
  }

  // The block does not fit. What has to stay with it goes to the next page too, unless that is all there is here: then
  // it cannot be helped.
  #retreat(index: number): Flowed {
    const first = this.#from.block;
    let at = index;
    while (at > first && this.#keepsWithNext(at - 1)) at--;
    const rows = at > first ? this.#rowsBefore(at - 1) : undefined; // of a table above, those that need not go along
    // Keeping part of the first table still leaves something on the page. In that case `at`
    // must keep pointing to the table whose rows we are about to lay out again.
    if (rows !== undefined) at--;
    else if (at === first && (!(this.#room.occupied || this.#room.afterColumn) || this.#from.offset !== undefined || this.#from.row !== undefined)) at = index;
    const mark = this.#marks[at - first]!;
    [this.#y, this.#hanging] = [mark.y, mark.hanging];
    this.#above = mark.above;
    this.#blocks.length = at - first;
    this.#floats.length = mark.floats;
    this.#tables.length = mark.tables;
    this.#room.notes?.back(mark.notes);
    this.#room.obstacles.back(mark.obstacles);
    const from = at === first ? this.#from : { block: at };
    if (rows === undefined) return this.#done(from, 'full');
    const step = this.#table(at, this.#story.format(at) as TableFormat, from, rows);
    if (typeof step !== 'object') return this.#done(from, 'full');
    this.#blocks.push(step.fragment);
    return this.#done(step.next ?? { block: at + 1 }, 'full');
  }

  // The last rows of a table may have to stay with what follows it. How high the others are, if there are any.
  #rowsBefore(index: number): number | undefined {
    const table = this.#blocks[index - this.#from.block];
    if (table?.type !== 'table' || !isKeptWithNext(table.format, table.rows.at(-1)!.row)) return undefined;
    const last = table.rows.findLastIndex(({ row, repeated }) => repeated || !isKeptWithNext(table.format, row));
    return last < 0 || table.rows[last]!.repeated ? undefined : table.rows[last + 1]!.y;
  }

  // A floating table stays with the text beside it, if there is room for any. In a cell Word keeps no paragraph with the next: rows are
  // broken between such, whatever the mode (0596-docx.docx, 0626-docx.docx).
  #keepsWithNext(index: number): boolean {
    const format = this.#story.format(index);
    const table = format.kind === 'table' ? this.#floats.find((float) => float.block === index - this.#from.block) : undefined;
    return keepsWithNext(format) && !(this.#room.isCell && format.kind === 'paragraph') && (!table || table.width <= this.#room.width - NARROW);
  }

  #done(next?: Cursor, stop: Stop = 'full'): Flowed {
    const { x, y, width } = this.#room;
    const at = this.#blocks.findLastIndex(({ type }) => type !== 'empty'), last = this.#blocks[at];
    if (next && !this.#room.enough && last?.type === 'paragraph' && last.joinsBelow) this.#blocks[at] = { ...last, joinsBelow: false };
    const { after, lines = 0, paragraph } = this.#above;
    const height = this.#y + (next || paragraph?.automaticAfter ? 0 : this.#room.isCell ? this.#cellEnd(after, lines) : after), lowest = this.#lowest();
    const fragment: StoryFragment = {
      text: this.#story.text, from: this.#from, x, y, width, height: Math.max(height, lowest),
      blocks: this.#blocks, floats: this.#floats,
    };
    return { fragment, reach: this.#reach, tables: this.#tables, above: this.#above, bottom: Math.max(this.#y, lowest),
      hanging: lowest > this.#y ? 0 : this.#hanging,
      ...(next && { next, stop }) };
  }

  // What the last paragraph of a cell adds to the height of its lines.
  #cellEnd(after: number, lines: number): number {
    const { belowCellText } = this.#room.context.olderSpacing;
    return belowCellText === undefined ? after : (belowCellText === 'space' ? after : 0) - lines;
  }

  // Whether a drawing that text goes around and that is placed by its paragraph would end below the text's room, if only in the margin
  // of the page. Then the paragraph goes to the next page or column with it (word-floats.docx F20, word-floats2.docx G11, G12, G17),
  // but not before Word 2013 (asked of Word 2021 with 460 documents).
  #floatsHangOver(first: Line): boolean {
    const { height, isCell, breaks, context } = this.#room;
    if (isCell || !breaks || context.drawingsHangOver) return false;
    for (let i = this.#marks.at(-1)!.floats; i < this.#floats.length; i++) {
      const { drawing, y, height: own, offset } = this.#floats[i]!;
      if (drawing && drawing.anchor!.wrap !== 'none' && followsText(drawing.anchor!.y)
        && y + own > height + TOLERANCE && (this.#occupied || (context.drawingsMoveUp && own > height + TOLERANCE && offset < first.end))) return true;
    }
    return false;
  }

  // How far down a cell has to reach for what floats in it.
  #lowest(): number {
    return this.#room.holdsFloats ? floatBottom(this.#room.context, this.#floats) : 0;
  }

  // ---- paragraphs ----

  #paragraph(index: number, format: ParagraphFormat, offset: number): Step {
    const { context, facts, width, breaks } = this.#room;
    const text = format.text(facts, width), borders = format.borders, opening = openingOf(text), begins = offset === opening;
    // What floats and is anchored from here on goes to the next page with its line.
    let until = breaks && format.floats.length ? context.lines(text, width, 0).lines.find((line) => line.end > offset
      && breaksHere(line))?.end ?? Infinity : Infinity;
    if (this.#occupied && !offset && this.#room.obstacles.unwanted(format.floats.filter((float) => float.offset < until))) return 'over';
    const upper = this.#shownBefore(index), lower = this.#shownAfter(index);
    const joinsAbove = begins && (upper ? upper.type === 'paragraph' : this.#room.enough !== undefined) && joined(this.#above.paragraph, format);
    const following = lower < this.#to ? this.#story.format(lower) : undefined;
    const joinsBelow = following?.kind === 'paragraph' && joined(format, following) && !this.#isSectionMark(lower, following);
    const gap = this.#gapAt(index, format, offset, opening, () => context.lines(text, width, 0).lines[0]!), top = this.#y + gap;
    const shade = shadowOf(format.props), above = !begins ? 0 : joinsAbove ? roomBetween(this.#above.paragraph?.borders?.between, borders?.between) : roomOfBorder(borders?.top) + shade.top;
    const below = joinsBelow ? 0 : roomOfBorder(borders?.bottom) + shade.bottom;
    const suppress = breaks && !this.#occupied && context.document.settings.compatibility.suppressTopSpacing === true && !isVisible(borders?.top);
    const textTop = top + above - (suppress ? suppressedSpacing(text.lineSpacing) : 0);

    const space = context.document.settings.textRules === 'writer' ? 0 : this.#ownSpace(gap);
    let laid = this.#lines(format, text, offset, textTop, space), count = 0, stop: Stop | undefined;
    for (;;) {
      const floats = format.floats.filter((float) => float.offset >= offset && float.offset < until);
      const lowest = context.countsMargins ? laid.layout.lines.at(-1) : undefined, height = lowest ? lowest.top + lowest.height - laid.origin : 0;
      const placed = this.#floating(index, floats, format.turn, laid, { x: this.#room.x, y: this.#room.y + top, width, height }, textTop, gap);
      if (placed === 'again') return 'again';
      const over = placed && !offset && this.#floatsHangOver(laid.layout.lines[laid.first]!);
      if (this.#occupied && (over || this.#lowest() > this.#room.height + TOLERANCE)) { count = laid.first; break; }
      // A drawing taller than the page's text cannot go further. Word keeps one full-width line
      // with it on an empty page before it wraps any of the paragraph (word-floats2.docx G16).
      if (placed && !over) laid = this.#lines(format, text, offset, textTop, space);
      // In a split row Word keeps the space below the last paragraph on each page.
      // Automatic spacing vanishes only at the actual end of the cell.
      const end = this.#room.isParted && (following ? context.document.settings.textRules !== 'writer' : !format.automaticAfter)
        ? this.#cellEnd(format.after, 0) : 0;
      ({ count, stop } = this.#fit(index, format, laid, offset > opening, textTop, below + end, over));
      // Those of lines that do not go in go on with them. If none does, it may be because of those of the first (word-floats2.docx G12).
      const next = laid.layout.lines[Math.max(count, laid.first + 1)]?.start;
      if (next === undefined || !floats.some((float) => float.offset >= next)) break;
      this.#undoFloats();
      until = next;
      laid = this.#lines(format, text, offset, textTop, space);
    }

    const { layout, first, origin } = laid, { lines } = layout;
    if (count === first) {
      this.#undoFloats();
      return 'over';
    }
    const anchored = count < lines.length && format.floats.some((float) => float.offset >= lines[count]!.start);
    const ended = count === lines.length || (stop && !anchored && restIsEmpty(layout, count, context.breakTakesMark));
    // What is left after a page break, where something floats from it, has no height.
    const nothing = (offset > 0 && count === lines.length && first === count - 1 && this.#blocks.length === 0
      && restIsEmpty(layout, first, context.breakTakesMark)) || (stop === 'column' && offset < opening && !context.breaksTakeRoom);
    const last = lines[count - 1]!, moved = lines[first]!.top - origin; // down, past something that takes all the width
    const added = nothing ? 0 : addedTo(last, format), bottom = nothing ? textTop : textTop + last.top + last.height - origin + (ended ? below : 0);
    const fragment: ParagraphFragment = {
      type: 'paragraph', format, layout, first, last: count, begins, x: 0, y: top + moved, width, height: bottom - top - moved,
      textTop: textTop - top,
      ...(joinsAbove && { joinsAbove, gapAbove: gap }), ...(joinsBelow && ended && !stop && { joinsBelow }),
      ...(context.addsBelowBoxes && (borders ?? format.shading) && ended && !joinsBelow && added && { outside: added }),
    };
    [this.#y, this.#hanging] = [bottom, nothing ? 0 : this.#hangs(last, ended ? below : 0)];
    this.#above = { after: format.after, lines: added, paragraph: format };
    if (ended) return { fragment, ...(stop && breaks && { stop }) };
    return { fragment, next: { block: index, offset: lines[count]!.start }, stop: stop ?? 'full' };
  }

  // The space below what is above and that above something else.
  #together(before: number, after = this.#above.after): number {
    return this.#room.context.addsSpacing ? after + before : Math.max(after, before);
  }

  // Where a paragraph begins with breaks its own space is behind them. A drawing anchored before a break
  // makes the paragraph begin on the first page, even if the first word is on the next (0527-doc.doc).
  #gapAt(index: number, format: ParagraphFormat, offset: number, opening: number, line: () => Line): number {
    if (!opening || format.floats.some((float) => float.offset < opening)) return offset ? 0 : this.#gap(format, line);
    if (!offset) {
      const gap = this.#gap(format, line);
      return gap - this.#ownSpace(gap);
    }
    if (offset !== opening || this.#room.context.olderSpacing.noneAtStart) return 0;
    let at = index - 1;
    while (at >= 0 && this.#story.format(at).kind === 'empty') at--;
    const before = at < 0 ? undefined : this.#story.format(at);
    if (before?.kind !== 'paragraph') return format.before;
    return Math.max(this.#between({ after: before.after, paragraph: before }, format, line) - before.after, 0);
  }

  // The space above a paragraph at the top of a page counts in a new section only, until Word 2010 also if the paragraph has
  // begun the page itself (word-rules.docx P2a, P2b, word-rules2.docx Q2c, and 104 documents asked in four modes).
  // The space between the paragraph before and this one: that below the one before, and what that above this one is more than
  // it. That is less also by a space below that is not there, as between paragraphs of the same style (word-rules2.docx Q1).
  #gap(format: ParagraphFormat, line: () => Line): number {
    const { above, spaceAbove, spaceTaken = 0, context } = this.#room;
    const inCell = this.#room.isCell && this.#from.block > 0;
    if (!this.#started && !above) return !context.olderSpacing.noneAtStart && ((spaceAbove && (!format.automaticBefore || inCell)) || (format.props.pageBreakBefore && context.spacesAfterBreaks))
      ? Math.max(format.before - spaceTaken, 0) : 0;
    return this.#between(this.#above, format, line);
  }
  #between(above: Above, format: ParagraphFormat, line: () => Line): number {
    const { context } = this.#room, { paragraph: before, lines = 0, gone = 0 } = above;
    if (!before) return this.#together(format.props.contextualSpacing && above.mark !== undefined && above.mark === format.style ? 0 : format.before, above.after);
    const alike = before.style === format.style, list = format.props.list?.id, items = list !== undefined && before.props.list?.id === list;
    const below = items && before.automaticAfter ? 0 : above.after + gone, after = alike && before.props.contextualSpacing ? 0 : below - gone;
    const less = context.addsSpacing ? 0 : below - after;
    const own = (alike && format.props.contextualSpacing) || (items && format.automaticBefore) ? 0 : Math.max(format.before - less, 0);
    if (context.olderSpacing.linesAbove) {
      const added = Math.max(lines, addedTo(line(), format));
      return (context.addsSpacing ? after + own + added : Math.max(after, own, added)) - lines;
    }
    return context.addsSpacing ? after + own : Math.max(after, own);
  }

  // The part of it that belongs to the paragraph below: what its space above is more than that below the one before.
  #ownSpace(gap: number): number { return this.#above.paragraph ? Math.max(gap - this.#above.after, 0) : gap; }

  // `top` is where the first of the lines goes. Around what floats this has its `space` above it with it: it goes below something
  // that takes all the width with that space again (word-floats.docx F37), and is as narrow as beside something that ends in it.
  #lines(format: ParagraphFormat, text: ReturnType<ParagraphFormat['text']>, offset: number, top: number, space: number): Lines {
    const { context, obstacles, x, y, width, vertical } = this.#room;
    const free = context.lines(text, width, offset, vertical), first = firstLine(free, offset), origin = free.lines[first]!.top;
    if (!obstacles.near(x, width, y + top - space, free.height - origin + space) || this.#staysBehind(format, top)) return { layout: free, first, origin };
    const empty = free.lines.length === 1 && onlyMark(free.lines[0]!);
    const closed: { readonly from: number; readonly to: number }[] = []; // below breaks that clear what floats
    const lay = (): ParagraphLayout => {
      let start = y + top;                 // of the first line, as far down as it has been looked for
      return context.linesAround(text, width, offset, start, (lineTop, height) => {
        const over = closed.find(({ from, to }) => lineTop >= from - 0.01 && lineTop < to - 0.01), above = Math.abs(lineTop - start) < 0.01 ? space : 0;
        if (over) return { spans: [], next: over.to };
        const { spans, next } = obstacles.free(x, width, lineTop - above, height + above, context.narrowestGap, empty);
        if (above && next !== undefined) start = next + above;
        return { spans: spans.map((span) => ({ x: span.x - x, width: span.width })), ...(next !== undefined && { next: next + above }) };
      });
    };
    let layout = lay();
    for (const { offset: at, side } of format.clears) {
      const line = layout.lines.find((candidate) => at >= candidate.start && at < candidate.end);
      if (!line) continue;
      const from = y + top + line.top + line.height, to = obstacles.below(side, x, width, from);
      if (to <= from) continue;
      closed.push({ from, to });
      layout = lay();
    }
    return { layout, first: 0, origin: 0 };
  }

  // How many lines go in, up to which one, and what else ends them here.
  #fit(index: number, format: ParagraphFormat, { layout, first, origin }: Lines, continued: boolean, textTop: number,
    below: number, onlyFirst: boolean): { count: number; stop?: Stop } {
    const { notes, height, breaks, context, obstacles, x, y, width } = this.#room, marks: number[] = [], { lines } = layout;
    let count = first;
    for (; count < lines.length; count++) {
      const line = lines[count]!, ended = count === lines.length - 1 ? below : 0;
      const referred = notes && format.notes.length ? this.#notesOn(index, format, line) : NO_NOTES;
      // In Word 2013 and later the space after the paragraph must clear the page's footnotes,
      // even when their references were earlier (review-for-word-word15-accepted.docx).
      const gap = count === lines.length - 1 && !context.notesByColumn && (referred.length || notes?.isUsed) ? format.after : 0;
      const top = textTop + line.top - origin, bottom = top + line.height + ended + gap - this.#hangs(line, ended, !!referred.length);
      marks.push(notes?.count ?? 0);
      const ending = breaks === true && breaksHere(line), afterTable = lines.length === 1 && this.#blocks.at(-1)?.type === 'table'
        && format.props.section !== undefined;
      // A break alone needs no room, but with the mark of its paragraph it does (asked of Word 2021 with 288 documents).
      const isAlone = afterTable || (ending && !restIsEmpty(layout, count + 1, context.breakTakesMark));
      const forced = count === first && (!this.#occupied || (isAlone && onlyMark(line)));
      if (bottom > height + TOLERANCE && !forced) break;
      // Until Word 2010 the space below must fit too if something the text goes around reaches between
      // the last line and the bottom of the page, even when anchored earlier (testWORD_numbered_list.doc).
      if (!forced && breaks && context.drawingsHangOver && count === lines.length - 1 && bottom + format.after > height + TOLERANCE
        && obstacles.near(x, width, y + top, height - top)) break;
      if (notes) {
        // A split note can give back room for lines that must stay with its reference. Otherwise
        // the note takes all the space and widow control moves the reference itself (word-probes.docx U2j).
        const withLine = count > first && notes.count > marks[0]! && breakableAt(format, lines.length, first, count, continued, true) === first;
        const kept = withLine || (count < 2 && index > this.#from.block && this.#keepsWithNext(index - 1));
        if (!notes.take(referred, bottom, forced, kept)) break;
      }
      if (ending) return { count: count + 1, stop: line.ends as Stop };
      if (onlyFirst) return { count: count + 1 };
    }
    let occupied = this.#occupied;
    if (count < lines.length && !occupied && !continued && format.props.keepLines) {
      // Before splitting an overlong paragraph on an empty page Word tries a wider column
      // (word-column-stops.docx CS3). A split never starts in the column after other text.
      const { afterColumn, wider, facts, vertical } = this.#room;
      occupied = !!afterColumn || (wider !== undefined && textTop + context.lines(format.text(facts, wider), wider, 0, vertical).height + below <= height + TOLERANCE);
    }
    let kept = breakableAt(format, lines.length, first, count, continued, occupied);
    if (context.keepsWordsOnPage && kept < lines.length) {
      // The first line on an empty page must fit, even when every line ends in a divided word.
      const least = occupied ? first : first + 1;
      while (kept > least && isDivided(lines[kept - 1]!)) {
        kept = breakableAt(format, lines.length, first, kept - 1, continued, occupied);
      }
    }
    if (kept < count) notes?.back(marks[kept - first]!);
    return { count: kept };
  }

  // Extra leading on the last line needs room above a border and, since Word 2013, above footnotes
  // (word-stops-text2.docx PB7e, word-stops-text3.docx PB7h, 968262.rtf).
  #hangs({ added = 0 }: Line, below: number, refers = false): number {
    const { isCell, context, notes } = this.#room;
    if (!added || below || isCell) return 0;
    return (refers || notes?.isUsed) && (!context.notesByColumn || context.document.settings.textRules === 'writer') ? 0 : added;
  }

  #notesOn(block: number, { notes }: ParagraphFormat, line: Line): readonly NoteReference[] {
    // In paragraph order, even for a paragraph made from several with hidden marks.
    let low = 0, high = notes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (notes[middle]!.offset < line.start) low = middle + 1;
      else high = middle;
    }
    if (low === notes.length || notes[low]!.offset >= line.end) return NO_NOTES;
    const referred: NoteReference[] = [];
    for (let i = low; i < notes.length && notes[i]!.offset < line.end; i++) {
      const { offset, note } = notes[i]!;
      referred.push({ note, place: { block, path: [offset] } });
    }
    return referred;
  }

  // ---- what floats ----

  // Finds places for the drawings anchored in a paragraph. True if its lines have to go around one. In text that is turned
  // they are where the page as it is seen says, and only then where that is in the text.
  #floating(index: number, floats: ParagraphFormat['floats'], turn: Turn | undefined, lines: Lines, paragraph: Rect, textTop: number, gap: number): boolean | 'again' {
    if (!floats.length) return false;
    const { context, facts, obstacles } = this.#room;
    const sized = floats.map((float) => ({ ...float, own: context.drawingSize(float.drawing, facts, this.#room.width) }));
    const seen = turn && turnMatrix(turn, 0, 0), back = seen && invertMatrix(seen);
    // Word counts from the top of the space above a paragraph, OpenDocument says from where (word-floats.docx F15, word-floats2.docx G7, G23).
    const above = { gap, space: this.#ownSpace(gap) }, usual = context.document.settings.textRules === 'writer' ? undefined : 'space';
    const page = pageAround(sized.map(({ drawing, own }) => ({ y: drawing.anchor!.y, height: own.height })), this.#surroundings(paragraph));
    const placed = sized.map(({ offset: at, drawing, own }) => {
      const anchor = drawing.anchor!, from = anchor.y?.above ?? usual, higher = from && above[from];
      const inText = needsLine(anchor) ? { ...page, ...this.#lineAt(lines, at, textTop) } : higher ? { ...page, paragraph: { ...paragraph, y: paragraph.y - higher } } : page;
      const surroundings = seen ? turnedSurroundings(inText, seen) : inText;
      // Without pages there is other text beside it than its document was made for, which it would cover.
      const covers = facts.endless === true && anchor.wrap === 'none' && !anchor.behind && !isHollow(drawing.drawing);
      // In a cell a wrapped drawing must reach its requested position for #lowest to tell if the paragraph fits.
      const mayLeave = context.drawingsLeavePaper && (this.#room.isCell ? anchor.wrap !== 'none' && !context.drawingsHangOver : anchor.wrap === 'none');
      const found = placeAnchored(anchor, anchoredSize(anchor, own, surroundings), surroundings, context.countsMargins ? drawing.margin : overhangOf(drawing), mayLeave);
      const box = turn ? found : this.#movedUp(found, anchor, () => this.#textAt(lines, at, textTop));
      return { offset: at, drawing, covers, box: back ? turnedRect(back, box) : box,
        ...(covers && { line: this.#textAt(lines, at, textTop) }) };
    });
    const boxes = facts.endless ? placeTogether(placed, page, obstacles) : placed.map(({ box }) => box);
    let around = false;
    for (const [i, { offset: at, drawing, covers }] of placed.entries()) {
      const anchor = drawing.anchor!, wrap = covers ? 'square' : anchor.wrap;
      const wanted = (!facts.endless && obstacles.stays(drawing)) || boxes[i]!;
      const box = anchor.overlap === false ? obstacles.besideOthers(wanted, drawing, page.page, anchor.x?.align === 'right') : wanted;
      this.#float({ ...box, block: index - this.#from.block, offset: at, z: anchor.z ?? 0, drawing, ...(turn && { turn }),
        ...(anchor.behind && { behind: true }) });
      if (wrap === 'none') continue;
      const room = aroundDrawing(drawing, seen ? turnedRect(seen, box) : box, wrap, context.source.options);
      const added = this.#avoid({ ...(turn && back ? turnedObstacle(room, turn, back) : room), ...(covers && { overEmpty: true }) });
      if (added === 'again') return 'again';
      around = true;
    }
    return around;
  }

  // It is not that far down if there is room for it between the line of its anchor and the end of the text.
  #movedUp(box: Rect, anchor: Anchor, line: () => Rect): Rect {
    const { y, height, isCell, breaks, context } = this.#room, end = y + height - box.height;
    if (!context.drawingsMoveUp || isCell || !breaks || anchor.wrap === 'none' || !followsText(anchor.y) || box.y <= end) return box;
    const { y: top, height: own } = line();
    return top + own <= end + TOLERANCE ? { ...box, y: end } : box;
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

  #surroundings(paragraph: Rect): Surroundings {
    const { x, y, width, height, surroundings, facts } = this.#room;
    const own = { x, y, width, height: Number.isFinite(height) ? height : 0 };
    return { page: own, margin: own, column: own, ...surroundings, paragraph, ...(facts.endless && { endless: true }) };
  }

  // The text of the line in which something is anchored.
  #textAt({ layout, origin }: Lines, offset: number, textTop: number): Rect {
    const { x, top, width, height } = lineOf(layout, offset);
    return { x: this.#room.x + x, y: this.#room.y + textTop + top - origin, width, height };
  }

  // For Word the letter is the one before the drawing, unless that begins a line (word-floats2.docx G19, word-stops-drawings.docx DR3).
  #lineAt({ layout, origin }: Lines, offset: number, textTop: number): Pick<Surroundings, 'line' | 'character'> {
    const line = lineOf(layout, offset), { fonts, document } = this.#room.context;
    const letter = document.settings.textRules === 'writer' || offset === line.start ? offset : offset - 1;
    return {
      line: { x: this.#room.x, y: this.#room.y + textTop + line.top - origin, width: this.#room.width, height: line.height },
      character: this.#room.x + caretAt(layout, letter, fonts).x,
    };
  }

  // In a cell paragraphs stay in the text, whatever they say of a frame. Word writes the place of a floating table into them.
  #leavesText({ dropCap }: FrameProps): boolean {
    return !this.#room.framed && (dropCap !== undefined || !this.#room.holdsFloats);
  }

  // Paragraphs and tables in a frame: they are laid out on their own, and the text after them goes around.
  #frame(index: number, format: ParagraphFormat | TableFormat, frame: NonNullable<ParagraphFormat['frame']>): number | 'again' {
    const { context, facts, x, y, width } = this.#room;
    let count = 1;
    while (index + count < this.#to && equal(frameAround(this.#story.format(index + count)), frame)) count++;
    const top = this.#below, surroundings = this.#surroundings({ x, y: y + top, width, height: 0 }), { turn, vertical } = frame, wanted = frame.height;
    const inside = (roomWidth: number) =>
      layStory({ context, facts, x: 0, y: 0, width: roomWidth, height: Infinity, spaceAbove: true, framed: true, ...(vertical && { vertical }) }, this.#story,
      { block: index }, index + count);
    // Along the lines, which where they run down or up are as long as it is high.
    // A Word frame with no width fits one paragraph, but fills the column when several share it.
    const long = turn ? surroundings.margin.height : width;
    const fitText = count === 1 || turn || frame.dropCap || facts.endless || context.document.settings.textRules === 'writer';
    const wide = (turn ? wanted?.points : frame.width) ?? (fitText ? Math.min(long, widest(inside(long).fragment)) : long);
    const along = this.#room.enough && !turn ? Math.min(wide, width) : wide, { fragment } = inside(along + 0.01);
    const own = turn ? frame.width ?? fragment.height : along, height = turn ? along : wanted?.rule === 'exactly' ? wanted.points : Math.max(fragment.height, wanted?.points ?? 0);
    const marginX = frame.marginX ?? 0, marginY = frame.marginY ?? 0;
    const positions: Positions = frame.dropCap === 'margin' ? { x: { relativeTo: 'column', offset: -own - marginX } }
      : frame.dropCap ? {} : frame;
    let box = placeBeside(positions, { width: own, height }, surroundings, { left: marginX, right: marginX });
    if (facts.endless && !frame.dropCap) box = this.#room.obstacles.clearOfEarlier(box);
    else if (!frame.dropCap) {
      const around = grown(box, { left: marginX, right: marginX, top: marginY, bottom: marginY });
      const across = frame.x?.relativeTo === 'page' ? surroundings.page : frame.x?.relativeTo === 'margin' ? surroundings.margin : surroundings.column;
      const clear = this.#room.obstacles.besideOthers(around, format.props, across, frame.x?.align === 'right', !frame.suppressOverlap);
      box = { ...box, x: clear.x + marginX, y: clear.y + marginY };
    }
    this.#float({ ...box, block: index - this.#from.block, offset: 0, z: 0, ...(turn ? { turn, content: fragment } : { content: { ...fragment, height } }) });
    for (let i = 0; i < count; i++) {
      if (i) this.#marks.push(this.#marks.at(-1)!);
      this.#empty();
    }
    if (frame.wrap === 'none' || frame.dropCap === 'margin') return count;
    // A drop cap is as high as its lines, which are not exactly those of the text beside it.
    // Tables begin before the frame in documents of old, and what is beside it keeps as far away at either side.
    const over = turn ? 0 : fragment.blocks.reduce((most, block) => (block.type === 'table' ? Math.max(most, -block.x) : most), 0);
    const kept = frame.dropCap ? { ...box, width: own + marginX, height: Math.max(height - DROP_CAP_SLACK, 1) }
      : grown(box, { top: marginY, right: marginX + over, bottom: marginY, left: marginX + over });
    return this.#avoid({ owner: format.props, box: kept, wrap: frame.wrap === 'notBeside' ? 'topAndBottom' : 'square',
      ...(frame.suppressOverlap && { keepsFramesOff: true }),
      ...(!frame.dropCap && { leastBeside: context.leastBesideFrames }) }) ?? count;
  }

  // ---- tables ----

  // `limit`: how high it may be, if there is a reason besides the room there is.
  #table(index: number, format: TableFormat, from: Cursor, limit = Infinity): Step {
    if (format.props.floating) return this.#floatingTable(index, format, from);
    const { context, facts, x, y, width, height, notes, obstacles, enough } = this.#room;
    const before = from.row === undefined ? format.props.spaceBefore ?? 0 : 0, { paragraph: above } = this.#above;
    // For contextual spacing the first paragraph of a table comes right after the one before the table (asked with ten tables).
    const alike = above?.props.contextualSpacing && above.style === format.begins;
    const top = this.#y + (this.#started || this.#room.above ? this.#together(before, alike ? 0 : undefined) : context.olderSpacing.noneAtStart ? 0 : before);
    // The grid goes on with the table, even where the column that it continues in
    // is narrower than the one where it began (word-watertight-stops.docx SP16).
    const columnWidth = from.columnWidth ?? width, measured = context.table(format, columnWidth, facts);
    // A table does not go around things: it moves beside them, or below.
    let left = measured.x, down = top;
    while (obstacles.near(x, width, y + down, 1)) {
      const { spans, next } = obstacles.free(x, width, y + down, 1, context.narrowestGap);
      const span = spans.find((candidate) => candidate.width >= measured.width - 1);
      if (span) { left = Math.max(left, span.x - x); break; }
      const lower = next ?? obstacles.nextBelow(x, width, y + down);
      if (lower === undefined) break;
      down = lower - y;
    }
    const laid = layTable({
      measured, from, facts, context, height: Math.min(height - down, limit), page: height, forced: !this.#occupied && !this.#room.afterColumn,
      repeatsHeaders: this.#repeatsHeaders, ...(enough && this.#nothingBelow(down) && { enough: enough.height - down }),
      ...(notes && { roomForNotes: (found, top, least) => notes.roomForRow(found, down + top, least),
        takeNotes: (found, bottom, forced) => notes.take(found, down + bottom, forced) }),
    });
    if (!laid) return 'over';
    [this.#y, this.#hanging] = [down + laid.height, 0];
    this.#above = laid.next ? { after: 0 } : { after: format.props.spaceAfter ?? 0, ...(format.ends !== undefined && { mark: format.ends }) };
    return {
      fragment: { type: 'table', format, grid: measured.grid, x: left, y: down, width: measured.width, height: laid.height,
        rows: this.#withDrawingsOnPage(laid.rows, left, down), ...laid.parted },
      ...(laid.next && { next: { block: index, ...laid.next, ...(this.#room.breaks && !context.spacesColumns && { columnWidth }) }, stop: laid.stop ?? 'full' }),
    };
  }

  // Word repeats them in the text itself, not in cells and notes (word-stops-tables.docx RW1, word-watertight-stops.docx SP3d).
  get #repeatsHeaders(): boolean {
    return !this.#room.enough && (this.#room.breaks === true || this.#room.context.document.settings.textRules === 'writer');
  }

  // What is in a cell waits for the table around it.
  #withDrawingsOnPage(rows: readonly RowFragment[], left: number, top: number): readonly RowFragment[] {
    const { context, facts, x, y, width, isCell } = this.#room;
    return isCell || facts.endless || !context.drawingsLeaveCells ? rows
      : withDrawingsOnPage(rows, x + left, y + top, this.#surroundings({ x, y: y + top, width, height: 0 }));
  }

  // A table that stands beside the text. What does not fit goes on at the top of the next page, at the same place across,
  // and the text after the table goes there with the last of it, or right on beside the first part if the document wants it
  // so. One that is placed on the page always begins where it is to be; one placed in the text only if a row goes in.
  #floatingTable(index: number, format: TableFormat, from: Cursor): Step {
    const { context, facts, x, y, width, height, notes, obstacles } = this.#room, floating = format.props.floating!;
    const measured = context.table(format, width, facts), begun = from.row !== undefined,
      inText = (floating.y?.relativeTo ?? 'paragraph') === 'paragraph' || this.#room.enough !== undefined;
    const top = this.#below;
    const surroundings = this.#surroundings({ x, y: y + top, width, height: 0 }), { page } = surroundings;
    const lay = (limit: number, down = 0) => layTable({
      measured, from, facts, context, height: limit, page: height, forced: !inText || !this.#occupied, repeatsHeaders: this.#repeatsHeaders,
      ...(notes && Number.isFinite(limit)
        && { takeNotes: (found, bottom, forced) => notes.take(found, inText ? down + bottom : 0,
          forced || limit === ENDLESS) }),
    });
    // Before Word 2013 it is the text in a table that is placed, at either side and in the middle, and what stands out of its place does not count.
    // Since then its borders stand within (floating-table-caption.docx).
    const { left, right } = overhang(context, format), { margin } = floating;
    // A continuation starts at the top, and a paragraph anchor with nothing in its way is already placed.
    // Measuring all remaining rows again on every page would make long floating tables quadratic.
    const needHeight = !context.breaksFloatingTables || (!begun && (!inText || !obstacles.empty));
    const fullHeight = needHeight ? lay(Infinity)!.height : 0;
    const placed = placeBeside(floating, { width: measured.width - left - right, height: inText ? 0 : fullHeight },
      surroundings, { left: (margin?.start ?? 0) + left, right: (margin?.end ?? 0) + right }), inside = { ...placed, x: placed.x - left, width: measured.width };
    // Measured widths end halfway through the outer borders. Keep text clear of the other half too.
    const around = { top: margin?.top ?? 0, bottom: margin?.bottom ?? 0,
      left: (margin?.start ?? 0) - Math.min(0, left), right: (margin?.end ?? 0) - Math.min(0, right) };
    let box = { ...inside, height: fullHeight };
    if (begun) box.y = y;
    else if (floating.overlap === false) {
      // If possible a second table stands beside the first, at the height it asked for. Allow the full
      // thickness of its border between the two, measured from the grid (word-floats3.docx H14).
      const space = { ...around, left: around.left - Math.min(0, left), right: around.right - Math.min(0, right) };
      const beside = obstacles.besideOthers(grown(box, space), format.table, page, floating.x?.align === 'right');
      box.x = beside.x + space.left;
      box.y = beside.y + space.top;
    } else box = obstacles.clearOf(box, format.table);
    const end = !Number.isFinite(height) ? Infinity : !inText && context.tablesFillMargin
      ? Math.max(page.y + page.height, y + height) : y + height;
    const fits = box.y + fullHeight <= end + TOLERANCE;
    if (!fits && !context.breaksFloatingTables && inText && this.#occupied) return 'over';
    const laid = lay(fits || context.breaksFloatingTables ? end - box.y : ENDLESS, box.y - y);
    if (!laid) return 'over';
    const table: BlockFragment = { type: 'table', format, grid: measured.grid, x: 0, y: 0, width: measured.width,
      height: laid.height, rows: this.#withDrawingsOnPage(laid.rows, box.x - x, box.y - y), ...laid.parted };
    const own = { ...box, height: laid.height };
    this.#float({
      ...own, block: index - this.#from.block, offset: 0, z: 0,
      content: { text: this.#story.text, from: { ...from, block: index }, x: 0, y: 0, width: own.width, height: own.height,
        blocks: [table], floats: [] },
    });
    if (this.#avoid({ owner: format.table, box: grown(own, around), wrap: 'square' })) return 'again';
    // The table separates the paragraphs. The space after the first has already been taken when the
    // space before the second is measured, even if they fit beside the table (word-floats3.docx H9).
    if (!begun) {
      this.#y = top;
      this.#above = { after: 0 };
    }
    const fragment: BlockFragment = { type: 'empty', y: this.#y }, next = laid.next && { block: index, ...laid.next };
    if (!next || !this.#room.breaks || !context.textGoesOnBeside) return { fragment, ...(next && { next, stop: laid.stop ?? 'full' }) };
    this.#tables.push(next);
    return { fragment };
  }
}

const ENDLESS = 1e6; // higher than any page, for what is not to be broken

// With suppressTopSpacing Word takes back the part over 9.6 points of the requested minimum,
// or of the baseline (80% of an exact height). It keeps the rest of the line and any space
// above its paragraph. The same limit applies to 11 and 24 point text (word-stops-top-spacing 1 to 4).
function suppressedSpacing(spacing: ParagraphFormat['props']['lineSpacing']): number {
  if (!spacing || 'multiple' in spacing) return 0;
  const requested = 'exactly' in spacing ? 0.8 * spacing.exactly : spacing.atLeast;
  return Math.max(0, requested - 9.6);
}

// What a multiple of the line height adds to a line.
const addedTo = ({ added = 0 }: Line, { props: { lineSpacing } }: ParagraphFormat): number => (lineSpacing && 'multiple' in lineSpacing ? added : 0);
const lineOf = ({ lines }: ParagraphLayout, offset: number): Line => lines.find(({ end }) => offset < end) ?? lines.at(-1)!;
// An outline and nothing else, as around text, covers nothing.
const isHollow = (drawing: Drawing): boolean => drawing.type === 'shape' && drawing.fill?.type === 'none' && !drawing.text;

const DROP_CAP_SLACK = 2;
const NARROW = 36; // beside a table that leaves less than this there is no text

const standsBeside = (format: BlockFormat): boolean => (format.kind === 'table' && format.props.floating !== undefined) || frameAround(format) !== undefined;

// The line between two paragraphs is that of the upper one, with the space of either (word-stops-text.docx PB1).
const roomBetween = (upper: ParagraphBorders['between'], lower: ParagraphBorders['between']): number =>
  roomOfBorder(upper) + Math.max((lower?.space ?? 0) - (upper?.space ?? 0), 0);

// Paragraphs with the same borders around them and the same indents share one box.
function joined(a: LowerEdge | undefined, b: ParagraphFormat): boolean {
  if (!a?.borders && !a?.shading) return false;
  return equal({ ...a.borders, between: undefined }, { ...b.borders, between: undefined }) && equal(a.shading, b.shading) && equal(a.props.boxShadow, b.props.boxShadow) && (a.props.indentStart ?? 0) === (b.props.indentStart ?? 0) &&
    (a.props.indentEnd ?? 0) === (b.props.indentEnd ?? 0)
      && Math.min(a.props.indentFirst ?? 0, 0) === Math.min(b.props.indentFirst ?? 0, 0) && equal(a.frame, b.frame);
}

const widest = (fragment: StoryFragment): number => fragment.blocks.reduce((most, block) => Math.max(most,
  block.type === 'paragraph' ? block.layout.width : block.type === 'table' ? block.width : 0), 0);
