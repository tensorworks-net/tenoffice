// The numbers of a document's notes, counted through it or through each section.
import type { Block } from '../../core/text/text.ts';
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
  readonly #numbers = new Map<Note, string>();
  readonly #sections = new Map<Note, number>();
  readonly #endnotes: NoteReference[][];

  // `all`: footnotes too stand at the end, before the others.
  constructor({ body, settings }: WordDocument, { list, starts }: Sections, all: boolean) {
    const counts = { footnote: 0, endnote: 0 }, footnotes: NoteReference[] = [];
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
          if (note.type === 'endnote') this.#endnotes[at]!.push({ note, place: { block, path } });
          else if (all) footnotes.push({ note, place: { block, path } });
        }
      }
    }
    this.#endnotes[0] = [...footnotes, ...this.#endnotes[0]!];
  }

  get hasFootnotes(): boolean { return [...this.#sections.keys()].some(({ type }) => type === 'footnote'); }
  numberOf(note: Note): string { return note.mark ?? this.#numbers.get(note) ?? ''; }
  // The section it stands in.
  sectionOf(note: Note): number { return this.#sections.get(note) ?? 0; }
  endnotesAfter(section: number): readonly NoteReference[] { return this.#endnotes[section] ?? []; }
}
