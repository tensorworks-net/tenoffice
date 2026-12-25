// What fields refer to, found in one walk through the document: every paragraph in order, the fields and the bookmarks.
// Remembered by the document.
import type { Path } from '../../core/document/op.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { sliceText, toDelta } from '../../core/text/delta.ts';
import { markersIn } from '../../core/text/edit/index.ts';
import { insertion, newText, type Insertion } from '../../core/text/edit/pieces.ts';
import { blockStarts, inlineLength, isParagraph, locate, type Paragraph, type RichText } from '../../core/text/text.ts';
import { sectionOf, type BookmarkStart, type FieldStart, type InlineDrawing, type Note, type Ruby, type Table, type WordDocument, type WordEmbed } from '../model.ts';
import { labelsOf, type Label, type TextLabels } from '../resolve/index.ts';

export type Part = 'body' | 'note' | 'header' | 'comment';

export interface TextPlace {
  readonly path: Path;
  readonly text: RichText;
  readonly part: Part;
  readonly cell?: { readonly table: Table; readonly row: number; readonly cell: number };
}

export interface ParagraphPlace extends TextPlace {
  readonly paragraph: Paragraph;
  readonly start: number;                  // its offset in the text
  readonly order: number;                  // of all paragraphs. One within another, as in a text box, comes after it
  readonly section: number;                // counted from 1
  readonly label?: Label;
}

export interface FieldPlace {
  readonly field: FieldStart;
  readonly props: CharacterProps;          // of its start
  readonly at: ParagraphPlace;             // where it starts
  readonly start: number;                  // offsets of its two markers in the text
  readonly end: number;
  readonly within?: FieldPlace;            // whose result it is a part of
}

export interface BookmarkPlace {
  readonly name: string;
  readonly at: ParagraphPlace;
  readonly from: number;                   // what is between its markers
  readonly to: number;
}

export interface NotePlace { readonly note: Note; readonly at: ParagraphPlace; readonly offset: number }

export interface Survey {
  readonly paragraphs: readonly ParagraphPlace[];
  readonly fields: readonly FieldPlace[];
  readonly bookmarks: ReadonlyMap<string, BookmarkPlace>; // by the name in small letters
  readonly notes: readonly NotePlace[];
}

const known = new WeakMap<WordDocument, Survey>();

export function surveyOf(document: WordDocument): Survey {
  let survey = known.get(document);
  if (!survey) known.set(document, (survey = new Walk(document).survey));
  return survey;
}

class Walk {
  readonly survey = { paragraphs: [] as ParagraphPlace[], fields: [] as FieldPlace[], bookmarks: new Map<string, BookmarkPlace>(), notes: [] as NotePlace[] };
  readonly #document: WordDocument;
  #section = 1;

  constructor(document: WordDocument) {
    this.#document = document;
    this.#text({ path: ['body'], text: document.body, part: 'body' });
    for (const [id, text] of Object.entries(document.headers)) this.#text({ path: ['headers', id], text, part: 'header' });
    for (const [id, { content }] of Object.entries(document.comments)) this.#text({ path: ['comments', id, 'content'], text: content, part: 'comment' });
    this.survey.fields.sort((a, b) => a.at.order - b.at.order || a.start - b.start);
  }

  #text(place: TextPlace, labels: TextLabels | undefined = labelsOf(this.#document, place.text)): void {
    const { path, text, part, cell } = place, { blocks } = text, starts = blockStarts(text), byBlock = new Map<number, ParagraphPlace>();
    for (const [index, block] of blocks.entries()) {
      const start = starts[index]!;
      if (!isParagraph(block)) {
        this.#inside(block as WordEmbed, [...path, start], part, labels, index);
        continue;
      }
      const label = labels?.paragraphs.get(index);
      const here: ParagraphPlace = { path, text, part, ...(cell && { cell }), paragraph: block, start, order: this.survey.paragraphs.length, section: this.#section, ...(label && { label }) };
      this.survey.paragraphs.push(here);
      byBlock.set(index, here);
      let offset = start;
      for (const inline of block.content) {
        const embed = inline.embed as WordEmbed | undefined;
        if (embed?.type === 'footnote' || embed?.type === 'endnote') this.survey.notes.push({ note: embed as Note, at: here, offset });
        if (embed) this.#inside(embed, [...path, offset], part);
        offset += inlineLength(inline);
      }
      if (path.length === 1 && sectionOf(block.props)) this.#section++;
    }
    this.#markers(text, byBlock);
  }

  // Fields and bookmarks. They may start and end in different paragraphs, but are of one text.
  #markers(text: RichText, byBlock: ReadonlyMap<number, ParagraphPlace>): void {
    const { pairs, loose } = markersIn(text), around: FieldPlace[] = [];
    const placeOf = (offset: number): ParagraphPlace | undefined => byBlock.get(locate(text, offset).index);
    for (const { start, end, embed } of pairs) {
      const at = placeOf(start);
      if (!at) continue;
      if (embed.type === 'bookmarkStart') this.#bookmark({ name: (embed as BookmarkStart).name, at, from: start + 1, to: end });
      if (embed.type !== 'fieldStart') continue;
      while (around.length && around.at(-1)!.end < start) around.pop();
      const within = around.at(-1), place: FieldPlace = { field: embed as FieldStart, props: propsAt(at, start), at, start, end, ...(within && { within }) };
      around.push(place);
      this.survey.fields.push(place);
    }
    // One that ends in another text, in another cell say, is at least a place.
    for (const { offset, embed } of loose) {
      const at = embed.type === 'bookmarkStart' ? placeOf(offset) : undefined;
      if (at) this.#bookmark({ name: (embed as BookmarkStart).name, at, from: offset + 1, to: offset + 1 });
    }
  }

  #bookmark(place: BookmarkPlace): void {
    const key = place.name.toLowerCase();
    if (!this.survey.bookmarks.has(key)) this.survey.bookmarks.set(key, place);
  }

  // The texts within an object.
  #inside(embed: WordEmbed, path: Path, part: Part, labels?: TextLabels, index = 0): void {
    switch (embed.type) {
      case 'table': {
        const table = embed as Table;
        for (const [row, { cells }] of table.rows.entries()) {
          for (const [cell, { content }] of cells.entries()) {
            this.#text({ path: [...path, 'rows', row, 'cells', cell, 'content'], text: content, part, cell: { table, row, cell } }, labels?.tables.get(index)?.[row]?.[cell]);
          }
        }
        break;
      }
      case 'footnote': case 'endnote': this.#text({ path: [...path, 'content'], text: (embed as Note).content, part: 'note' }); break;
      case 'ruby': this.#text({ path: [...path, 'base'], text: (embed as Ruby).base, part }); break;
      case 'drawing': this.#drawing((embed as InlineDrawing).drawing, [...path, 'drawing'], part);
    }
  }

  #drawing(drawing: Drawing, path: Path, part: Part): void {
    if (drawing.type === 'group') for (const [i, child] of drawing.children.entries()) this.#drawing(child, [...path, 'children', i], part);
    else if (drawing.type === 'shape' && drawing.text) this.#text({ path: [...path, 'text'], text: drawing.text, part });
  }
}

const NONE: CharacterProps = Object.freeze({});
function propsAt({ paragraph, start }: ParagraphPlace, offset: number): CharacterProps {
  let at = start;
  for (const inline of paragraph.content) {
    if (at === offset) return inline.props;
    at += inlineLength(inline);
  }
  return NONE;
}

// ---- what text says ----

// The text between two offsets as it is read: without the codes of fields, whose results may be new ones, and without
// what has been deleted. Paragraphs are lines.
export function textBetween(text: RichText, from: number, to: number, results?: ReadonlyMap<FieldStart, string>): string {
  const starts = blockStarts(text);
  let out = '', skipping = 0; // fields within one whose result is known
  for (let index = locate(text, from).index; index < text.blocks.length && starts[index]! < to; index++) {
    const block = text.blocks[index]!;
    let offset = starts[index]!;
    if (!isParagraph(block)) continue;
    for (const { text: run, embed, props } of block.content) {
      const end = offset + (run?.length ?? 1), low = Math.max(from, offset), high = Math.min(to, end);
      if (low < high) {
        if (run !== undefined) out += skipping || props.deleted ? '' : run.slice(low - offset, high - offset);
        else if (embed!.type === 'fieldStart') {
          const result = skipping ? '' : results?.get(embed as FieldStart);
          if (skipping || result !== undefined) skipping++;
          out += result ?? '';
        } else if (embed!.type === 'fieldEnd' && skipping) skipping--;
      }
      offset = end;
    }
    if (!block.open && offset >= from && offset < to && !skipping) out += '\n';
  }
  return out;
}

// A part of the text for another place: without what marks this one, codes of fields, and what has been deleted.
export function copyOf(text: RichText, from: number, to: number): Insertion[] {
  return toDelta(sliceText(text, from, to)).flatMap((item): Insertion[] => {
    if (!('insert' in item) || item.props?.deleted) return [];
    const { insert, props = {}, paragraph } = item;
    if (typeof insert !== 'string' && !COPIED.has(insert.type)) return [];
    const { section: _, formatChange: __, ...rest } = paragraph ?? {};
    return [{ ...insertion(insert, newText(props)), ...(Object.keys(rest).length && { paragraph: rest }) }];
  });
}
const COPIED: ReadonlySet<string> = new Set(['table', 'drawing', 'math', 'ruby', 'positionedTab', 'clearingBreak']);

// Without its mark.
export const length = ({ paragraph, start, text }: ParagraphPlace): number => blockStarts(text)[text.blocks.indexOf(paragraph) + 1]! - start - (paragraph.open ? 0 : 1);

export const isBefore = (a: { readonly at: ParagraphPlace }, offsetA: number, b: { readonly at: ParagraphPlace }, offsetB: number): boolean =>
  a.at.order < b.at.order || (a.at.order === b.at.order && offsetA < offsetB);
