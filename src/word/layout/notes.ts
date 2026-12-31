// The footnotes at the bottom of a page. A line and the notes it refers to have to be on the same page, so before a line
// goes in, its notes ask here for room. The last of them may be broken and go on on the next page.
//
// Since Word 2013 all footnotes of a page are in one place, in the columns of the section with the first of them, and the text of
// every column ends above them (word-footnotes-in-columns.docx). So where text is in several columns, what a note takes in
// the last of them moves lines of the first: `aboveNotes` lays such text out again until text and notes agree. Older modes
// and Writer have the notes of each column below it, and an area for each.
import type { Note } from '../model.ts';
import { TOLERANCE } from './breaks.ts';
import type { Context, Vertical } from './context.ts';
import type { PageFacts } from './format.ts';
import { layNotes, type NoteColumns } from './note-columns.ts';
import type { ColumnBox } from './sections.ts';
import type { NoteFragment, NotePlace, NoteRest, StoryFragment } from './types.ts';

export interface NoteReference {
  readonly note: Note;
  readonly place: NotePlace;
}

export interface RowReference extends NoteReference {
  readonly bottom: number;                 // how much of the row has to fit for the reference to be here
}

// The notes on the page after a line, or a row, that refers to some.
interface Taken {
  readonly list: readonly NoteRest[];
  readonly laid: NoteColumns;
  readonly column: number;                 // which one the line is in,
  readonly isFirst: boolean;               // whether at its top,
  readonly bottom: number;                 // and how far down it goes
}

const HALF = 0.5;                          // a point: so close the height of a broken note is looked for
const NONE: NoteColumns = { notes: [], rests: [], height: 0, bottom: 0 };

export class NoteArea {
  readonly #context: Context;
  readonly #facts: PageFacts;
  readonly #vertical: Vertical;
  readonly #isContinued: boolean;
  #boxes: readonly ColumnBox[];
  #before: Taken;                          // what is there from the page before and of sections above
  #taken: Taken[] = [];
  #room = 0;                               // the height that the text of a section and all notes share,
  #beside = 0;                             // and how much of it text in columns beside takes
  // Where text is in several columns: which one is being filled, and how many lines with notes may go in.
  // `isDone`: the notes are known, and the text is only made equally long in its columns.
  #columns: { readonly column: number; readonly most: number; readonly isDone?: boolean } | undefined;

  constructor(context: Context, facts: PageFacts, boxes: readonly ColumnBox[], room: number, rests: readonly NoteRest[], vertical: Vertical) {
    this.#context = context;
    this.#facts = facts;
    this.#vertical = vertical;
    this.#boxes = boxes;
    this.#isContinued = rests.length > 0;
    // What is left of the notes of the page before comes first, and may take all of it (word-notes-across-pages.docx NP1).
    this.#before = { list: rests, laid: this.#lay(rests, room, true), column: 0, isFirst: false, bottom: 0 };
  }

  get isContinued(): boolean { return this.#isContinued; }
  get isUsed(): boolean { return this.#now.list.length > 0; }
  get rests(): readonly NoteRest[] { return this.#now.laid.rests; }
  get height(): number { return this.#heightOf(this.#now.laid); }
  get #now(): Taken { return this.#taken.at(-1) ?? this.#before; }
  get #separator(): StoryFragment { return this.#context.separator('footnote', this.#isContinued, this.#boxes[0]!.width, this.#facts); }
  // Unlike a body paragraph at the page break, even the final footnote keeps its space after.
  // Word 2021 reserves it before deciding whether the reference fits (modes 14 and 15).
  #heightOf({ notes, height, bottom }: NoteColumns): number {
    return notes.length ? this.#separator.height + (this.#context.document.settings.textRules === 'writer' ? bottom : height) : 0;
  }

  // `most`: the room for them and the line above.
  #lay(list: readonly NoteRest[], most: number, forced = false, previous?: Taken): NoteColumns {
    if (!list.length) return NONE;
    const height = Math.max(most - this.#separator.height, 0);
    const before = previous?.laid, last = before?.notes.at(-1)?.content;
    const fits = before && last && before.notes.length === previous?.list.length && !before.rests.length
      && !before.notice && last.y + last.height <= before.height && before.height <= height;
    const laid = layNotes({ context: this.#context, facts: this.#facts, vertical: this.#vertical, type: 'footnote', boxes: this.#boxes,
      tops: [0, 0], height, occupied: !this.#isContinued }, list, fits ? before : undefined);
    // If the note cannot move, shorten excess space after it before pushing its text off the page.
    return forced && laid.height > height ? { ...laid, height: Math.max(height, laid.bottom) } : laid;
  }

  // The text of a section follows, in these columns and with so much room, of which text beside it takes some.
  begin(boxes: readonly ColumnBox[], room: number, beside = 0): void {
    this.#before = this.#now;
    this.#taken = [];
    if (!this.#before.list.length) this.#boxes = boxes;
    [this.#room, this.#beside, this.#columns] = [room, beside, undefined];
  }

  // Word gives a footnote its room at the line in a table that calls for it, before the rest of the
  // row. If the note itself goes on to the next page, that line ends the row here (0957-doc.doc).
  // Find the last such line that fits. This is a trial only: take() receives the notes of the actual piece.
  roomForRow(notes: readonly RowReference[], top: number, least: number): number {
    if (this.#columns || this.rests.length || this.#context.document.settings.textRules === 'writer') return Infinity;
    const room = this.#room - top;
    if (!notes.length) return this.isUsed ? room - this.height : Infinity;
    const ordered = [...notes].sort((a, b) => a.bottom - b.bottom);
    let low = 0, high = ordered.length, allowed = room - this.height;
    while (low < high) {
      const count = high === ordered.length ? high : Math.ceil((low + high) / 2);
      const last = ordered[count - 1]!, bottom = Math.max(least, last.bottom);
      const most = this.#room - Math.max(top + bottom, this.#beside);
      const laid = this.#lay([...this.#now.list, ...ordered.slice(0, count)], most, false, this.#now), [rest] = laid.rests;
      if (this.#heightOf(laid) <= most + TOLERANCE && (!rest || (laid.rests.length === 1 && rest.from && rest.note === last.note))) {
        low = count;
        allowed = rest ? bottom : room - this.#heightOf(laid);
      } else high = count - 1;
    }
    // Leave the first line whose note didn't fit for the next page.
    return low === ordered.length ? allowed : Math.min(allowed, ordered[low]!.bottom - 2 * TOLERANCE);
  }

  // Whether text down to `bottom` and these notes fit. If so, they are in. `isKept`: with the line above.
  take(notes: readonly NoteReference[], bottom: number, forced: boolean, isKept = false): boolean {
    const { list, laid: previous } = this.#now, first = previous.rests[0];
    if (this.#columns) {
      if (!notes.length || this.#columns.isDone) return true;
      if (this.isFull) return false;
      this.#taken.push({ list: [...list, ...notes], laid: NONE, column: this.#columns.column, isFirst: forced, bottom });
      return true;
    }
    const most = this.#room - Math.max(bottom, this.#beside), isCut = first?.from !== undefined, fits = this.#heightOf(previous) <= most + TOLERANCE;
    if (!notes.length && (forced || !isCut)) return forced || fits;
    // A note that goes on leaves the page full, though the lines kept together may leave some room, but for text that has
    // to stay with its line (word-watertight-stops.docx SP4).
    if (isCut && !forced && !(isKept && this.count)) return false;
    const all = notes.length ? [...list, ...notes] : list, laid = this.#lay(all, most, forced, this.#now), [rest, ...others] = laid.rests;
    // Only the last note may go on on the next page, and as much of it as has to be together begins here: if not, the line
    // goes with it (word-probes.docx U2a, word-watertight-stops.docx SP3). After one too high for any page there is room for
    // more text, the notes of which come after it (word-watertight-notes.docx FN8).
    const isWell = first ? isCut ? rest!.note === first.note && rest!.from !== undefined : fits
      : !rest ? this.#heightOf(laid) <= most + TOLERANCE : !others.length && rest.from !== undefined && rest.note === notes.at(-1)!.note;
    if (!isWell && !forced) return false;
    this.#taken.push({ list: all, laid, column: 0, isFirst: forced, bottom });
    return true;
  }

  // Marks for what was taken, to give it back.
  get count(): number { return this.#taken.length; }
  back(count: number): void { this.#taken.length = Math.min(this.#taken.length, count); }

  // ---- text in several columns ----

  // The text is about to be laid out from the first column on, with room for notes set apart, and at most so many lines with notes.
  restart(most: number): void {
    if (this.#columns?.isDone) return;
    this.#taken = [];
    this.#columns = { column: 0, most };
  }
  set column(column: number) { if (this.#columns) this.#columns = { ...this.#columns, column }; }
  get isFull(): boolean { return this.#columns !== undefined && !this.#columns.isDone && this.count >= this.#columns.most; }

  // Whether a line with notes went in, and above so much.
  holds(index: number, bottom: number): boolean { return this.count > index && this.#taken[index]!.bottom <= bottom + TOLERANCE; }

  // The first line whose notes, and those before them, need more than so much room.
  lacking(room: number): { readonly index: number; readonly needed: number; readonly column: number; readonly isFirst: boolean; readonly waits: boolean } | undefined {
    const neededBy = ({ list }: Taken): number => this.#heightOf(this.#lay(list, Infinity));
    if (!this.count || neededBy(this.#now) <= room + TOLERANCE) return undefined;
    const index = this.#taken.findIndex((taken) => neededBy(taken) > room + TOLERANCE), taken = this.#taken[index]!;
    const needed = neededBy(taken);
    const waits = !index && needed > this.#room && !this.#lay(taken.list, this.#room).notes.length;
    return { index, needed, column: taken.column, isFirst: taken.isFirst, waits };
  }

  // These notes it is, in so much room.
  settle(room: number): void {
    this.#before = { ...this.#now, laid: this.#lay(this.#now.list, room, true) };
    this.#taken = [];
    this.#columns = { column: 0, most: 0, isDone: true };
  }

  // ---- what comes of it ----

  // Everything where it is on the page, from `bottom` upwards.
  place(bottom: number): { readonly notes: readonly NoteFragment[]; readonly separators: readonly StoryFragment[] } {
    const { notes, notice } = this.#now.laid, line = this.#separator, y = bottom - this.height, down = y + line.height;
    if (!notes.length) return { notes, separators: [] };
    return { notes: notes.map((note) => ({ ...note, content: { ...note.content, y: note.content.y + down } })),
      separators: [{ ...line, x: this.#boxes[0]!.x, y }, ...(notice ? [{ ...notice, y: notice.y + down }] : [])] };
  }
}

// Lays out text in several columns so that all of them end above the notes. A line whose notes then do not fit goes to the
// next page with all of them (word-watertight-stops.docx SP1b), but for one before the last column or at its top: its notes
// begin here and take all the room that keeps the line on the page (word-watertight-notes.docx FN2, FN3).
// `lay` fills the columns down to a height.
export function aboveNotes<T>(area: NoteArea, room: number, columns: number, lay: (height: number) => T | undefined): T | undefined {
  const layWith = (kept: number, most = Infinity): T | undefined => {
    area.restart(most);
    return lay(Math.max(room - kept, 0));
  };
  let kept = area.height, laid = layWith(kept);
  for (let lacking; laid && (lacking = area.lacking(kept));) {
    const { index, needed, column, isFirst, waits } = lacking;
    // A note that cannot even start in a full column goes on a page of its own. Its reference
    // goes to the top of a fresh page first, with the text after it (word-notes-across-pages.docx NP2).
    if (waits) {
      laid = layWith(kept, isFirst && !column ? Infinity : index);
      break;
    }
    const tried = needed < room ? layWith(needed) : undefined;
    if (tried && area.holds(index, room - needed)) {
      [laid, kept] = [tried, needed];
      continue;
    }
    const goesOn = isFirst || column < columns - 1;
    for (let high = Math.min(needed, room); goesOn && high - kept > HALF;) {
      const middle = (kept + high) / 2;
      if (layWith(middle, index + 1) && area.holds(index, room - middle)) kept = middle;
      else high = middle;
    }
    laid = layWith(kept, goesOn ? index + 1 : index);
    if (goesOn) kept += HALF;
    break;
  }
  area.settle(kept);
  return laid;
}
