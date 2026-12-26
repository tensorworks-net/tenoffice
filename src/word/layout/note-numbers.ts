// The numbers of a document's notes, counted through it or through each section.
import { isParagraph, type Block } from '../../core/text/text.ts';
import type { Note, TableRow, WordDocument } from '../model.ts';
import { formatNumber } from '../resolve/index.ts';
import type { NoteReference } from './notes.ts';
import type { Sections } from './sections.ts';
import { within, withinRow, type Within } from './within.ts';

type FoundNote = Within & { readonly embed: Note };
const isNote = (found: Within): found is FoundNote => found.embed.type === 'footnote' || found.embed.type === 'endnote';
export const notesIn = (block: Block): readonly FoundNote[] => within(block).filter(isNote);
export const notesInRow = (row: TableRow): readonly FoundNote[] => withinRow(row).filter(isNote);

export class NoteNumbers {
  readonly #numbers = new WeakMap<Note, string>();
  readonly #sections = new WeakMap<Note, number>();
  readonly #endnotes: NoteReference[][];
  readonly #all: boolean;
  hasFootnotes = false;

  // `all`: footnotes too stand at the end, before the others.
  constructor({ body, settings }: WordDocument, { list, starts }: Sections, all: boolean) {
    const counts = { footnote: 0, endnote: 0 }, footnotes: NoteReference[] = [];
    this.#all = all;
    this.#endnotes = list.map(() => []);
    for (const [s, { props }] of list.entries()) {
      const rules = { footnote: { ...settings.footnotes, ...props.footnotes },
        endnote: { format: 'lowerRoman', ...settings.endnotes, ...props.endnotes } };
      for (const type of ['footnote', 'endnote'] as const) if (s === 0
        || rules[type].restart === 'section') counts[type] = (rules[type].start ?? 1) - 1;
      const at = settings.endnotes?.position === 'sectionEnd' ? s : list.length - 1;
      for (let block = starts[s]!; block < starts[s + 1]!; block++) {
        for (const { embed: note, path } of notesIn(body.blocks[block]!)) {
          if (note.mark === undefined) this.#numbers.set(note, formatNumber(++counts[note.type], rules[note.type].format ?? 'decimal'));
          this.#sections.set(note, note.type === 'endnote' ? at : s);
          if (note.type === 'footnote') this.hasFootnotes = true;
          if (note.type === 'endnote') this.#endnotes[at]!.push({ note, place: { block, path } });
          else if (all) footnotes.push({ note, place: { block, path } });
        }
      }
    }
    this.#endnotes[0] = [...footnotes, ...this.#endnotes[0]!];
  }

  // Whether all of it holds after an edit, so that nothing is counted again at every key: typing beside footnotes changes no
  // number, nor does what is written in one, which is another object then. Of notes at the end the place counts too.
  holdsFor(before: readonly Block[], after: readonly Block[]): boolean {
    const anew: (readonly [from: Note, to: Note])[] = [];
    const isAlike = (old: Note, note: Note): boolean => {
      if (old === note) return true;
      anew.push([old, note]);
      return old.mark === note.mark && (!this.#sections.has(note) || (this.#sections.get(note) === this.#sections.get(old) && this.#numbers.get(note) === this.#numbers.get(old)));
    };
    const holds = before.length === after.length && before.every((block, i) => {
      const now = after[i]!;
      if (block === now) return true;
      if (isParagraph(block) ? !isParagraph(now) || block.props !== now.props : block.type !== now.type) return false;
      const old = notesIn(block), notes = notesIn(now);
      if (old.length !== notes.length) return false;
      return old.every(({ embed }, n) => !this.#all && embed.type === 'footnote' && notes[n]!.embed.type === 'footnote' && isAlike(embed, notes[n]!.embed));
    });
    if (holds) for (const [old, note] of anew) {
      const number = this.#numbers.get(old);
      if (number !== undefined) this.#numbers.set(note, number);
      this.#sections.set(note, this.sectionOf(old));
    }
    return holds;
  }

  numberOf(note: Note): string { return note.mark ?? this.#numbers.get(note) ?? ''; }
  // The section it stands in.
  sectionOf(note: Note): number { return this.#sections.get(note) ?? 0; }
  endnotesAfter(section: number): readonly NoteReference[] { return this.#endnotes[section] ?? []; }
}
