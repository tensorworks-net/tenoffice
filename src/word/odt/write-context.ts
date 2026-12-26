// What the writers of a text share: of the whole file, and of the part of it they write to.
import { entryOf } from '../../core/entries.ts';
import type { OdfTarget } from '../../core/odf/context.ts';
import { keptElement } from '../../core/odf/codec.ts';
import { encodeName, isName } from '../../core/odf/values.ts';
import type { FrameProps, Note, SectionProps, Style, WordDocument } from '../model.ts';
import type { ChangeWriter } from './write-changes.ts';
import type { ListWriter, Numbering } from './write-lists.ts';
import type { StyleWriter } from './write-styles.ts';
import { numbered, toOdfName, toWordName, withoutNumber } from './names.ts';

export interface NoteId { readonly id: string; readonly type: Note['type'] }

export interface SharedOutput {
  readonly document: WordDocument;
  readonly fromOdf: boolean;               // the document was read from OpenDocument, whose names are its ids
  readonly gapAfterNotes: boolean;         // LibreOffice shows the number of a note as wide as the first line hangs over
  readonly names: StyleNames;
  readonly frames: ReadonlyMap<string, FrameProps>;     // by the styles that put their paragraphs into one
  readonly lists: ListWriter;
  readonly count: (what: string) => number;             // 1, 2, 3…
  readonly uniqueName: (what: string, wanted: string) => string; // the wanted one, unless something has it already
  readonly notes: ReadonlyMap<string, NoteId>;          // by the bookmarks around them
  readonly noteIds: ReadonlyMap<Note, string>;
  readonly noteStyles: Readonly<Record<Note['type'], { readonly anchor?: string; readonly symbol?: string }>>; // ids of the character styles of their numbers
  readonly bookmarks: ReadonlyMap<string, string>;      // names by id: each once in the document
  readonly answered: ReadonlySet<string>;               // comments that others are answers to
  readonly begun: Set<string>;                          // comments that are written
  readonly sequences: Set<string>;                      // the names of all SEQ fields
  readonly variables: Map<string, 'variable' | 'user'>; // the names that fields refer to
}

export interface OdtTarget extends OdfTarget {
  readonly inShape?: boolean;              // where no style holds
  readonly inCell?: boolean;
  readonly inBox?: boolean;                // in a shape or a frame, where nothing floats as Word has it
  readonly shared: SharedOutput;
  readonly look: StyleWriter;              // for the automatic styles of this part
  readonly changes: ChangeWriter;
  readonly numbering: Numbering;
  readonly marks: { open: number };        // fields that go on in the next paragraph
  readonly room: number;                   // how wide the text is
  readonly section?: SectionProps;         // whose pages it is on
}

// The names of styles in the file. The styles that all applications have go by LibreOffice's names.
export class StyleNames {
  readonly #names = new Map<string, string>();
  readonly #shown = new Map<string, string>();        // LibreOffice puts two styles that are shown by one name together
  readonly #isShown = new Set<string>();
  readonly #used = new Map<string, Set<string>>();
  readonly #document: WordDocument;
  readonly defaultParagraph: string | undefined;

  constructor(document: WordDocument, fromOdf: boolean) {
    this.#document = document;
    const { styles } = document;
    this.defaultParagraph = Object.keys(styles).findLast((id) => entryOf(styles, id)!.type === 'paragraph' && entryOf(styles, id)!.default);
    if (this.defaultParagraph !== undefined) this.#take(this.defaultParagraph, 'paragraph', 'Standard', 'Standard');
    for (const [id, style] of Object.entries(styles)) {
      if (this.#names.has(id) || (style.type !== 'paragraph' && style.type !== 'character')) continue;
      const shown = displayName(style), own = fromOdf && isName(id) ? (style.type === 'character' && entryOf(styles, id.replace(/-text$/, ''))?.type === 'paragraph' ? id.replace(/-text$/, '') : id) : encodeName(shown);
      this.#take(id, style.type, own, shown);
    }
  }
  #take(id: string, type: string, wanted: string, shown: string): void {
    this.#names.set(id, this.free(type, wanted));
    let name = shown;
    for (let n = 2; this.#isShown.has(`${type} ${name}`); n++) name = numbered(shown, n);
    this.#isShown.add(`${type} ${name}`);
    this.#shown.set(id, name);
  }
  shown(id: string): string {
    return this.#shown.get(id) ?? '';
  }
  // The wanted name, unless a style of this type has it: what is given is taken.
  free(type: string, wanted: string): string {
    let names = this.#used.get(type);
    if (!names) this.#used.set(type, (names = new Set()));
    let name = wanted || 'Style';
    for (let i = 2; names.has(name); i++) name = `${wanted}_${i}`;
    names.add(name);
    return name;
  }

  has(type: string, name: string): boolean {
    return this.#used.get(type)?.has(name) === true;
  }
  // Undefined if there is no such style of this type.
  of(type: 'paragraph' | 'character', id: string | undefined): string | undefined {
    return id !== undefined && entryOf(this.#document.styles, id)?.type === type ? this.#names.get(id) : undefined;
  }
}

// What a style is called in the file. One that has been called so in its own file, and not only like one of LibreOffice's, says that.
const displayName = ({ type, name, extra }: Style): string => {
  const family = type === 'character' ? 'text' : 'paragraph', own = extra?.includes('style:display-name') ? keptElement(extra, 'style:style')?.attributes['style:display-name'] : undefined;
  return own !== undefined && withoutNumber(name) === toWordName(family, own) ? own : toOdfName(family, name);
};
