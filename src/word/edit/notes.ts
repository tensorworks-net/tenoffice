// Footnotes and endnotes. A note is an object in the text with a text of its own.
import { get, type Path } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { caret, keeping, rangeOf, select, textOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { Patch } from '../../core/text/delta.ts';
import { embedAt, embedded, embeds, paragraph, run } from '../../core/text/text.ts';
import type { Note, NoteMark, NoteProps, WordDocument } from '../model.ts';
import { builtInStyle } from './context.ts';
import { setSectionProps } from './sections.ts';
import { insertEmbed } from './whole.ts';

export type NoteKind = Note['type'];
const STYLES = { footnote: ['FootnoteText', 'FootnoteReference'], endnote: ['EndnoteText', 'EndnoteReference'] } as const;

// Puts a note after the selection. The caret goes into it. With a `mark` it has that instead of a number.
export function insertNote(document: WordDocument, selection: TextSelection, kind: NoteKind = 'footnote', mark?: string): TextEdit {
  const { path, to } = rangeOf(document, selection);
  if (!mayHoldNotes(path)) return { ops: [], selection };
  const [text, reference] = STYLES[kind].map((style) => builtInStyle(document, style)) as [ReturnType<typeof builtInStyle>, ReturnType<typeof builtInStyle>];
  const number = mark === undefined ? [embedded({ type: 'noteMark' } satisfies NoteMark, { style: reference.id })] : [run(mark, { style: reference.id })];
  const note: Note = { type: kind, content: { blocks: [paragraph([...number, run(' ')], { style: text.id })] }, ...(mark !== undefined && { mark }) };
  const { ops, selection: { focus } } = insertEmbed(document, caret(path, to), note, { style: reference.id });
  return { ops: [...text.ops, ...reference.ops, ...ops], selection: caret([...focus.path, focus.offset - 1, 'content'], (mark?.length ?? 1) + 1) };
}

// Notes are in the text itself: not in headers, comments, shapes and other notes.
export const mayHoldNotes = (path: Path): boolean => path[0] === 'body' && !path.includes('drawing') && !noteAround(path);

// The path of the note that something is in.
export function noteAround(path: Path): Path | undefined {
  const at = path.findLastIndex((key, i) => key === 'content' && typeof path[i - 1] === 'number' && path[i - 2] !== 'cells');
  return at < 0 ? undefined : path.slice(0, at);
}

// The caret goes from a note to its place in the text, or from there into the note.
export function followNote(document: WordDocument, { focus: { path, offset } }: TextSelection): TextSelection | undefined {
  const note = noteAround(path);
  if (note) return caret(note.slice(0, -1), (note.at(-1) as number) + 1);
  const text = textOf(document, path), at = [offset - 1, offset].find((place) => place >= 0 && isNote(embedAt(text, place)));
  return at === undefined ? undefined : caret([...path, at, 'content'], 0);
}
const isNote = (embed: unknown): embed is Note => ['footnote', 'endnote'].includes((embed as Note | undefined)?.type ?? '');

export function nextNote(document: WordDocument, selection: TextSelection, direction: -1 | 1, kind?: NoteKind): TextSelection | undefined {
  const { path, offset } = noteAround(selection.focus.path) ? followNote(document, selection)!.focus : selection.focus, all = [...embeds(textOf(document, path))].filter(({ embed }) => isNote(embed) && (!kind || embed.type === kind));
  const next = direction > 0 ? all.find((note) => note.offset >= offset) : all.findLast((note) => note.offset < offset - (offset > 0 ? 1 : 0));
  return next && select(path, next.offset, next.offset + 1);
}

// Footnotes into endnotes or the other way around: the one at a path, or all. Each is set as a whole, for what something is
// cannot be changed without the rest (fits.ts).
export function convertNotes(document: WordDocument, selection: TextSelection, to: NoteKind, which?: Path): TextEdit {
  const paths = which ? [which] : [...embeds(document.body)].filter(({ embed }) => isNote(embed) && embed.type !== to).map(({ offset }): Path => ['body', offset]);
  return keeping(document, selection, paths.flatMap((path) => {
    const note = get(document, path);
    return isNote(note) && note.type !== to ? [{ path, set: { ...note, type: to } satisfies Note }] : [];
  }));
}

// How notes are numbered and where they stand: in all of the document, or in the sections of the selection.
export function setNoteProps(document: WordDocument, selection: TextSelection, kind: NoteKind, change: Patch<NoteProps>, scope: 'document' | 'selection' = 'document'): TextEdit {
  const key = `${kind}s` as const;
  if (scope === 'document') return { ops: setProps<NoteProps>(document, ['settings', key], change), selection };
  return setSectionProps(document, selection, (props) => ({ [key]: Object.fromEntries(Object.entries({ ...props[key], ...change }).filter(([, value]) => value !== null)) }));
}
