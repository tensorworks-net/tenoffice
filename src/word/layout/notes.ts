// The footnotes at the bottom of a column. A line and the notes it refers to have to be on the same page, so before a
// line goes in, its notes ask here for room. The last of them may be broken and go on on the next page.
import type { Note } from '../model.ts';
import type { Context } from './context.ts';
import { layStory, type Flowed } from './flow.ts';
import type { PageFacts } from './format.ts';
import type { Cursor, NoteFragment, NotePlace, NoteRest, Rule } from './types.ts';

export interface NoteReference {
  readonly note: Note;
  readonly place: NotePlace;
}

interface Piece {
  readonly note: Note;
  readonly place: NotePlace;
  readonly flowed: Flowed;
}

export class NoteArea {
  readonly #context: Context;
  readonly #facts: PageFacts;
  readonly #width: number;
  readonly #room: number;                  // the height of the column, which text and notes share
  readonly #pieces: Piece[] = [];
  readonly #continued: boolean;
  #height = 0;

  constructor(context: Context, facts: PageFacts, width: number, room: number, rests: readonly NoteRest[]) {
    this.#context = context;
    this.#facts = facts;
    this.#width = width;
    this.#room = room;
    this.#continued = rests.length > 0;
    // What is left of the notes of the page before comes first. A line of text has to remain possible.
    for (const { note, place, from } of rests) this.#add({ note, place }, from, room - this.#height - this.#ruleHeight - 12, true);
  }

  get count(): number { return this.#pieces.length; }
  get height(): number { return this.#height; }

  // Whether text down to `bottom` and these notes fit. If so, they are in.
  take(notes: readonly NoteReference[], bottom: number, forced: boolean): boolean {
    const before = this.#pieces.length;
    if (!notes.length) return forced || bottom + this.#height <= this.#room + 0.05;
    if (this.#pieces.at(-1)?.flowed.next && !forced) return false;
    for (const reference of notes) {
      const rule = this.#pieces.length ? 0 : this.#ruleHeight;
      if (this.#add(reference, undefined, this.#room - bottom - this.#height - rule, forced)) continue;
      this.back(before);
      return false;
    }
    return true;
  }

  back(count: number): void {
    if (this.#pieces.length === count) return;
    this.#pieces.length = count;
    this.#height = count ? this.#pieces.reduce((sum, { flowed }) => sum + flowed.fragment.height, this.#ruleHeight) : 0;
  }

  get #ruleHeight(): number { return this.#context.noteRule('footnote', this.#continued, this.#width).height; }

  #add(reference: NoteReference, from: Cursor | undefined, height: number, forced: boolean): boolean {
    const story = this.#context.story(reference.note.content);
    const lay = (room: number): Flowed => layStory({ context: this.#context, facts: this.#facts, x: 0, y: 0, width: this.#width, height: room, spaceAbove: true }, story, from);
    let flowed = from ? lay(Infinity) : this.#context.cell(story, this.#width, this.#facts);
    if (flowed.bottom > height + 0.05) {
      const first = firstLineHeight(flowed);
      if (first > height + 0.05 && !forced) return false;
      flowed = lay(Math.max(height, first));
    }
    if (!this.#pieces.length) this.#height = this.#ruleHeight;
    this.#pieces.push({ ...reference, flowed });
    this.#height += flowed.fragment.height;
    return true;
  }

  // Everything where it is on the page, from the bottom of the column upwards, or right below the text.
  settle(x: number, bottom: number): { notes: NoteFragment[]; rule?: Rule; rests: NoteRest[] } {
    const notes: NoteFragment[] = [], rests: NoteRest[] = [];
    if (!this.#pieces.length) return { notes, rests };
    const { height, ...rule } = this.#context.noteRule('footnote', this.#continued, this.#width);
    const top = bottom - this.#height;
    let y = top + height;
    for (const { note, place, flowed } of this.#pieces) {
      notes.push({ note, place, content: { ...flowed.fragment, x, y } });
      if (flowed.next) rests.push({ note, place, from: flowed.next });
      y += flowed.fragment.height;
    }
    return { notes, rests, rule: { ...rule.line, x: x + rule.line.x, y: top + rule.line.y } };
  }
}

const firstLineHeight = ({ fragment }: Flowed): number => {
  const first = fragment.blocks.find((block) => block.type !== 'empty');
  if (first?.type === 'paragraph') return first.y + first.textTop + first.layout.lines[first.first]!.height;
  return first?.type === 'table' ? first.y + first.rows[0]!.height : 0;
};
