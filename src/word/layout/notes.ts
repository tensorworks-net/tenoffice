// The footnotes at the bottom of a column. A line and the notes it refers to have to be on the same page, so before a
// line goes in, its notes ask here for room. The last of them may be broken and go on on the next page.
import type { Note } from '../model.ts';
import { TOLERANCE } from './breaks.ts';
import type { Context, Vertical } from './context.ts';
import { layStory, type Flowed } from './flow.ts';
import type { PageFacts } from './format.ts';
import type { Cursor, NoteFragment, NotePlace, NoteRest, StoryFragment } from './types.ts';

export interface NoteReference {
  readonly note: Note;
  readonly place: NotePlace;
}

interface Piece {
  readonly note: Note;
  readonly place: NotePlace;
  readonly flowed: Flowed;
}

const LINE = 12;                           // points kept for text, about a line of it

export class NoteArea {
  readonly #context: Context;
  readonly #facts: PageFacts;
  readonly #width: number;
  readonly #room: number;                  // the height of the column, which text and notes share
  readonly #pieces: Piece[] = [];
  readonly #continued: boolean;
  readonly #vertical: Vertical;
  readonly #inColumns: boolean;
  #height = 0;                             // of the line above, the notes and the notice below

  constructor(context: Context, facts: PageFacts, width: number, room: number, rests: readonly NoteRest[], vertical?: Vertical,
    inColumns = false) {
    this.#context = context;
    this.#facts = facts;
    this.#width = width;
    this.#room = room;
    this.#continued = rests.length > 0;
    this.#vertical = vertical;
    this.#inColumns = inColumns;
    // What is left of the notes of the page before comes first. A line of text has to remain possible.
    for (const { note, place, from } of rests) this.#add({ note, place }, from, room - this.#height - this.#separator.height - LINE, true);
  }

  get rests(): readonly NoteRest[] { return this.#pieces.flatMap(({ note, place, flowed: { next } }) => (next ? [{ note, place, from: next }] : [])); }
  get count(): number { return this.#pieces.length; }
  get height(): number { return this.#height - this.#spaceBelow; }
  // The space after the last paragraph takes no room at the bottom of a page, as in the text.
  get #spaceBelow(): number {
    const last = this.#pieces.at(-1)?.flowed;
    return last && !this.#goesOn ? Math.max(last.fragment.height - last.bottom, 0) : 0;
  }

  // Whether text down to `bottom` and these notes fit. If so, they are in.
  take(notes: readonly NoteReference[], bottom: number, forced: boolean): boolean {
    const before = this.#pieces.length;
    if (this.#goesOn && !forced) return false; // the page is full, though the lines kept together may leave some room
    if (!notes.length) return forced || bottom + this.height <= this.#room + TOLERANCE;
    for (const reference of notes) {
      const rule = this.#pieces.length ? 0 : this.#separator.height;
      if (this.#add(reference, undefined, this.#room - bottom - this.#height - rule, forced)) continue;
      this.back(before);
      return false;
    }
    return true;
  }

  back(count: number): void {
    if (this.#pieces.length === count) return;
    this.#pieces.length = count;
    this.#height = count ? this.#pieces.reduce((sum, { flowed }) => sum + flowed.fragment.height, this.#separator.height
      + (this.#goesOn ? this.#noticeHeight : 0)) : 0;
  }

  get #goesOn(): boolean { return this.#pieces.some(({ flowed }) => flowed.next); }
  get #notice(): StoryFragment | undefined { return this.#context.notice('footnote', this.#width, this.#facts); }
  get #noticeHeight(): number { return this.#notice?.height ?? 0; }
  get #separator(): StoryFragment { return this.#context.separator('footnote', this.#continued, this.#width, this.#facts); }

  #add(reference: NoteReference, from: Cursor | undefined, height: number, forced: boolean): boolean {
    const story = this.#context.source.note(reference.note, this.#facts.noteNumber(reference.note));
    const lay = (room: number): Flowed => layStory({ context: this.#context, facts: this.#facts, x: 0, y: 0, width: this.#width,
      height: room, spaceAbove: true, ...(!from && { occupied: true }), ...(this.#vertical && { vertical: this.#vertical }) }, story, from);
    let flowed = from ? lay(Infinity) : this.#context.cell(story, this.#width, this.#facts, this.#vertical);
    if (flowed.bottom > height + TOLERANCE) {
      const first = firstLineHeight(flowed);
      // In columns the line goes on to the next with all of its note (word-watertight-stops.docx SP1).
      if ((this.#inColumns || first > height + TOLERANCE) && !forced) return false;
      flowed = lay(Math.max(height - this.#noticeHeight, first));
      if (flowed.next && !this.#goesOn) this.#height += this.#noticeHeight;
    }
    if (!this.#pieces.length) this.#height += this.#separator.height;
    this.#pieces.push({ ...reference, flowed });
    this.#height += flowed.fragment.height;
    return true;
  }

  // Everything where it is on the page, from the bottom of the column upwards, or right below the text.
  settle(x: number, bottom: number): { readonly notes: readonly NoteFragment[]; readonly separators: readonly StoryFragment[];
    readonly rests: readonly NoteRest[] } {
    const notes: NoteFragment[] = [], { rests } = this;
    if (!this.#pieces.length) return { notes, rests, separators: [] };
    const separator = { ...this.#separator, x, y: bottom - this.height };
    let y = separator.y + separator.height;
    for (const { note, place, flowed } of this.#pieces) {
      // One whose lines may not be parted there goes to the next page as a whole.
      if (flowed.fragment.blocks.length) notes.push({ note, place, content: { ...flowed.fragment, x, y } });
      y += flowed.fragment.height;
    }
    const notice = rests.length ? this.#notice : undefined;
    return { notes, rests, separators: [...(notes.length ? [separator] : []), ...(notice ? [{ ...notice, x, y }] : [])] };
  }
}

const firstLineHeight = ({ fragment }: Flowed): number => {
  const first = fragment.blocks.find((block) => block.type !== 'empty');
  if (first?.type === 'paragraph') return first.y + first.textTop + first.layout.lines[first.first]!.height;
  return first?.type === 'table' ? first.y + first.rows[0]!.height : 0;
};
