// Lists that are made from the document: of contents, figures, the words of an index, the sources that a legal text cites. And
// the entries for the last two, which are fields that show nothing. What the lists say is worked out by word/fields, which has
// to know the pages for it (`facts.paginate`); until then they say what to do.
import { chain, type Op, type Path } from '../../core/document/op.ts';
import { sliceText } from '../../core/text/delta.ts';
import { edited, insertion, mapSelection, piecesIn, rangeOf, settle, Splices, textOf, type Insertion, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { embedded, locate, paragraph, plainText, run, type Block } from '../../core/text/text.ts';
import { inGallery } from '../content.ts';
import { updateFields, type UpdateOptions } from '../fields/index.ts';
import type { FieldEnd, FieldStart, WordDocument } from '../model.ts';
import { builtInStyle } from './context.ts';
import { find } from './format.ts';
import { insertFragment } from './whole.ts';

export interface ContentsOptions {
  readonly title?: string;                 // above it. '': none
  readonly instruction?: string;
  readonly facts?: UpdateOptions;
}

// A table of contents at the selection, in a content control as Word has it.
export function insertContents(document: WordDocument, selection: TextSelection, { title = 'Contents', instruction = 'TOC \\o "1-3" \\h \\z \\u', facts }: ContentsOptions = {}): TextEdit {
  const heading = title ? builtInStyle(document, 'TOCHeading') : undefined;
  return insertList(document, selection, instruction, facts, (blocks) => inGallery('Table of Contents', [...(heading ? [paragraph(title, { style: heading.id })] : []), ...blocks]), heading?.ops);
}

// All captions with this label.
export const insertFigures = (document: WordDocument, selection: TextSelection, label = 'Figure', facts?: UpdateOptions): TextEdit => insertList(document, selection, `TOC \\h \\z \\c ${quoted(label)}`, facts);

// The entries that have been marked, in columns.
export const insertIndex = (document: WordDocument, selection: TextSelection, columns = 2, facts?: UpdateOptions): TextEdit => insertList(document, selection, `INDEX \\c ${quoted(String(columns))}`, facts);

// The sources of a category that have been marked, with its name above them.
export const insertAuthorities = (document: WordDocument, selection: TextSelection, category = 1, facts?: UpdateOptions): TextEdit => insertList(document, selection, `TOA \\h \\c ${quoted(String(category))} \\p`, facts);

function insertList(document: WordDocument, selection: TextSelection, instruction: string, facts: UpdateOptions = {}, around = (blocks: readonly Block[]): readonly Block[] => blocks, styles: readonly Op[] = []): TextEdit {
  const start: FieldStart = { type: 'fieldStart', instruction, dirty: true }, end: FieldEnd = { type: 'fieldEnd' };
  const blocks = around([paragraph([embedded(start), run('Update this field to see what is in it.')]), paragraph([embedded(end)])]);
  return chain(document, selection,
    () => ({ ops: styles, selection }),
    (document, selection) => insertFragment(document, selection, { blocks }),
    (document, selection) => {
      const { ops } = updateFields(document, { ...facts, which: ({ field, within }) => field === start || within?.field === start });
      return { ops, selection: mapSelection(selection, ops, document) };
    });
}

// ---- entries ----

export interface IndexEntry {
  readonly text?: string;                  // if not what is selected
  readonly under?: string;                 // the entry this is one of
  readonly see?: string;                   // said instead of the page: 'See also Trees'
  readonly bold?: boolean;                 // the number of the page
  readonly italic?: boolean;
  readonly everywhere?: boolean;           // the first time that it is in each paragraph of the body, with the same capitals
}

// Marks the selected words for the index.
export function markIndexEntry(document: WordDocument, selection: TextSelection, { text, under, see, bold, italic, everywhere }: IndexEntry = {}): TextEdit {
  const words = selectedWords(document, selection), entry = text ?? words;
  if (!entry) return { ops: [], selection };
  const instruction = ['XE', quoted([under, entry].flatMap((part) => (part === undefined ? [] : [part.replaceAll(':', '\\:')])).join(':')), see !== undefined && `\\t ${quoted(see)}`, bold && '\\b', italic && '\\i'].filter(Boolean).join(' ');
  const places = everywhere && words ? firstOfEach(document, words) : [behindWords(document, selection)];
  const splices = new Splices();
  for (const { path, to } of places) splices.add(path, { at: to, insert: hidden(instruction) });
  return { ops: splices.ops, selection: mapSelection(selection, splices.ops, document) };
}

// Marks the selected words as those that cite a source. The first time it is said in full; `short` is what the others are found by.
export function markCitation(document: WordDocument, selection: TextSelection, { long, short, category = 1 }: { readonly long?: string; readonly short?: string; readonly category?: number } = {}): TextEdit {
  const words = selectedWords(document, selection), name = short ?? words;
  if (!name) return { ops: [], selection };
  const { path, to } = behindWords(document, selection), ops = edited(path, [{ at: to, insert: hidden(`TA ${long === undefined ? '' : `\\l ${quoted(long)} `}\\s ${quoted(name)}${long === undefined ? '' : ` \\c ${category}`}`) }]);
  return { ops, selection: mapSelection(selection, ops, document) };
}

function hidden(instruction: string): Insertion[] {
  const start: FieldStart = { type: 'fieldStart', instruction }, end: FieldEnd = { type: 'fieldEnd' };
  return [insertion(start, {}), insertion(end, {})];
}
const quoted = (text: string): string => `"${text.replace(/["\\]/g, '\\$&')}"`;

function selectedWords(document: WordDocument, selection: TextSelection): string {
  const { path, from, to } = rangeOf(document, selection);
  return plainText(sliceText(textOf(document, path), from, to), () => '').replace(/\s+/g, ' ').trim();
}

// Right after the last letter that is selected, or where the selection ends if there is none.
function behindWords(document: WordDocument, selection: TextSelection): { readonly path: Path; readonly to: number } {
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path), last = [...piecesIn(text, from, to)].findLast((piece) => piece.text !== undefined);
  return { path, to: last ? last.offset + last.length : settle(text, to) ?? to };
}

function firstOfEach(document: WordDocument, text: string): { readonly path: Path; readonly to: number }[] {
  const seen = new Set<string>();
  return find(document, { text, matchCase: true, wholeWords: true }, ['body']).filter(({ path, from }) => {
    const key = `${path.join('/')} ${locate(textOf(document, path), from).index}`;
    return !seen.has(key) && seen.add(key);
  });
}
