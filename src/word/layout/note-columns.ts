// Notes one below the other, in one column or in several: from the first column on, and where all of them fit in columns as
// long as each other. So Word has footnotes (word-footnotes-in-columns.docx) and endnotes (word-stops-endnotes-columns1.docx).
import type { Note } from '../model.ts';
import { splitsKept, TOLERANCE } from './breaks.ts';
import type { Context, Vertical } from './context.ts';
import { layStory, type Flowed } from './flow.ts';
import type { PageFacts } from './format.ts';
import type { ColumnBox } from './sections.ts';
import type { NoteFragment, NoteRest, StoryFragment } from './types.ts';

export interface NoteRoom {
  readonly context: Context;
  readonly facts: PageFacts;
  readonly vertical: Vertical;
  readonly type: Note['type'];
  readonly boxes: readonly ColumnBox[];
  readonly tops: readonly [number, number]; // of the first column and of the others
  readonly height: number;
  readonly occupied: boolean;              // there is something above: if not, at least a line of them goes in
}

export interface NoteColumns {
  readonly notes: readonly NoteFragment[];
  readonly rests: readonly NoteRest[];     // what did not fit
  readonly height: number;                 // of the longest column, with the space below its last note
  readonly bottom: number;                 // and without that
  readonly notice?: StoryFragment;         // below notes that go on on the next page
}

// In a single column, complete notes already known to fit can stay where they are when
// the next reference is reached. Columns of equal height require all notes each time.
export function layNotes(room: NoteRoom, list: readonly NoteRest[], before?: NoteColumns): NoteColumns {
  const { boxes } = room, laid = fill(room, list, room.height, boxes.length === 1 ? before : undefined);
  if (laid.rests.length || boxes.length === 1) return laid;
  return levelled(laid, laid.total / boxes.length / 2, laid.height, (most) => fill(room, list, most), ({ height }) => height)!;
}

function fill({ context, facts, vertical, type, boxes, tops, occupied }: NoteRoom, list: readonly NoteRest[],
  most: number, before?: NoteColumns): NoteColumns & { readonly total: number } {
  const notes: NoteFragment[] = before ? [...before.notes] : [];
  let index = notes.length, current = list[index];
  let notice: StoryFragment | undefined, height = 0, bottom = 0, total = 0;
  for (const [column, { x, width }] of boxes.entries()) {
    const y = tops[column ? 1 : 0];
    let down = before?.height ?? 0, last = before?.bottom ?? 0, isOccupied = occupied || before !== undefined, endsPage = false;
    while (current) {
      const { note, place, from }: NoteRest = current, story = context.source.note(note, facts.noteNumber(note));
      const lay = (room: number): Flowed => layStory({ context, facts, x, y: y + down, width, height: room, spaceAbove: true,
        ...(isOccupied && { occupied: true }), ...(vertical && { vertical }) }, story, from);
      const whole = from ? undefined : context.cell(story, width, facts, vertical);
      let laid = whole && whole.bottom <= most - down + TOLERANCE ? whole : lay(most - down);
      if (laid.next) {
        endsPage = column === boxes.length - 1 || (!context.spacesColumns && splitsKept(story, laid.next));
        if (endsPage) notice = context.notice(type, width, facts);
      }
      if (notice) laid = lay(Math.max(most - down - notice.height, 0));
      const { fragment, next } = laid;
      if (fragment.blocks.length) {
        notes.push({ note, place, content: { ...fragment, x, y: y + down } });
        isOccupied = true;
        last = down + laid.bottom;
      }
      down += fragment.height;
      if (next) {
        current = { note, place, ...((next.block || next.offset !== undefined || next.row !== undefined) && { from: next }) };
        break;
      }
      current = list[++index];
    }
    if (notice) {
      notice = { ...notice, x, y: y + down };
      down += notice.height;
      last = down;
    }
    height = Math.max(height, down);
    bottom = Math.max(bottom, last);
    total += down;
    if (endsPage) break;
  }
  const rests = current ? [current, ...list.slice(index + 1)] : [];
  return { notes, rests, height, bottom, total, ...(notice && { notice }) };
}

// The columns at the least height, to half a point, at which everything is in them. Undefined if a try is.
export function levelled<T extends { readonly next?: unknown; readonly rests?: readonly unknown[] }>(
  first: T, least: number, most: number, lay: (height: number) => T | undefined, longest: (columns: T) => number): T | undefined {
  let best = first, low = least, high = most;
  while (high - low > 0.5) {
    const middle = (low + high) / 2, tried = lay(middle);
    if (!tried) return undefined;
    if (tried.next || tried.rests?.length || longest(tried) > middle + TOLERANCE) low = middle;
    else {
      best = tried;
      high = Math.min(middle, longest(tried));
    }
  }
  return best;
}
