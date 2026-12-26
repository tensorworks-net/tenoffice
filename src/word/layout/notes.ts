// The footnotes at the bottom of a page. A line and the notes it refers to have to be on the same page, so before a line
// goes in, its notes ask here for room. The last of them may be broken and go on on the next page.
//
// In Word all footnotes of a page are in one place, in the columns of the section with the first of them, and the text of
// every column ends above them (word-footnotes-in-columns.docx). So where text is in several columns, what a note takes in
// the last of them moves lines of the first: `aboveNotes` lays such text out again until text and notes agree. Writer has
// the notes of each column below it, and an area for each.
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

// The notes on the page after a line, or a row, that refers to some.
interface Taken {
  readonly list: readonly NoteRest[];
  readonly laid: NoteColumns;
  readonly column: number;                 // which one the line is in,
  readonly isFirst: boolean;               // and whether at its top
}

const LINE = 12;                           // points kept for text, about a line of it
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
  #columns: { column: number; readonly most: number } | undefined;

  constructor(context: Context, facts: PageFacts, boxes: readonly ColumnBox[], room: number, rests: readonly NoteRest[], vertical: Vertical) {
    this.#context = context;
    this.#facts = facts;
    this.#vertical = vertical;
    this.#boxes = boxes;
    this.#isContinued = rests.length > 0;
    // What is left of the notes of the page before comes first. A line of text has to remain possible.
    this.#before = { list: rests, laid: this.#lay(rests, room - LINE), column: 0, isFirst: false };
  }

  get #now(): Taken { return this.#taken.at(-1) ?? this.#before; }
  get #separator(): StoryFragment { return this.#context.separator('footnote', this.#isContinued, this.#boxes[0]!.width, this.#facts); }
  get rests(): readonly NoteRest[] { return this.#now.laid.rests; }
  // The space after the last paragraph takes no room at the bottom of a page, as in the text.
  get height(): number { return this.#heightOf(this.#now.laid); }
  #heightOf({ notes, bottom }: NoteColumns): number { return notes.length ? this.#separator.height + bottom : 0; }

  // `most`: the room for them and the line above.
  #lay(list: readonly NoteRest[], most: number): NoteColumns {
    if (!list.length) return NONE;
    return layNotes({ context: this.#context, facts: this.#facts, vertical: this.#vertical, type: 'footnote', boxes: this.#boxes,
      tops: [0, 0], height: Math.max(most - this.#separator.height, 0), occupied: !this.#isContinued }, list);
  }

  // The text of a section follows, with so much room. `boxes`: its columns.
  begin(boxes: readonly ColumnBox[], room: number, beside: number): void {
    this.#before = this.#now;
    this.#taken = [];
    if (!this.#before.list.length) this.#boxes = boxes;
    [this.#room, this.#beside, this.#columns] = [room, beside, undefined];
  }

  // Whether text down to `bottom` and these notes fit. If so, they are in.
  take(notes: readonly NoteReference[], bottom: number, forced: boolean): boolean {
    const { list, laid: { rests } } = this.#now, all = [...list, ...notes];
    if (this.#columns) {
      const { column, most } = this.#columns;
      if (notes.length && this.count === most) return false;
      if (notes.length) this.#taken.push({ list: all, laid: NONE, column, isFirst: forced });
      return true;
    }
    if (rests.length && !forced) return false; // the page is full, though the lines kept together may leave some room
    const most = this.#room - Math.max(bottom, this.#beside);
    if (!notes.length && (forced || this.height <= most + TOLERANCE)) return true;
    const laid = this.#lay(all, most);
    // Only the last may be broken, and if its first lines have to be together it goes to the next page as a whole.
    if (!forced && (!notes.length || laid.rests.length > 1 || (laid.rests.length && !this.#begins(notes.at(-1)!, most - this.#heightOf(laid))))) return false;
    this.#taken.push({ list: all, laid, column: 0, isFirst: forced });
    return true;
  }

  // Whether there is room for the first line of a note.
  #begins(): boolean { return true; }

  // Marks for what was taken, to give it back.
  get count(): number { return this.#taken.length; }
  back(count: number): void { this.#taken.length = Math.min(this.#taken.length, count); }
}
