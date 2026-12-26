// The notes to a slide. A slide has a notes page once something is written there.
import { Draft } from '../../core/drawing/edit/index.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { thereIs } from '../../core/error.ts';
import { caret, keeping, type TextEdit } from '../../core/text/edit/index.ts';
import { plainText, richText, type RichText } from '../../core/text/text.ts';
import { defaultNotesMaster } from '../blank.ts';
import type { Notes, Presentation, Slide } from '../model.ts';
import { holderLike, isEdge, isHolder, type Holder } from './placeholders.ts';
import { rewrite } from './rewrite.ts';

// Where the text of a slide's notes is, if there is any.
export function notesPath({ slides }: Presentation, index: number): Path | undefined {
  const at = slides[index]?.notes?.shapes.findIndex((shape) => shape.type === 'shape' && shape.placeholder?.type === 'body' && shape.text) ?? -1;
  return at < 0 ? undefined : ['slides', index, 'notes', 'shapes', at, 'text'];
}

// Makes sure that a slide has notes to write in, with this text to begin with, and puts the caret there.
export function openNotes(document: Presentation, index: number, text: string | RichText = ''): TextEdit {
  const known = notesPath(document, index), draft = new Draft(document);
  if (known) return { ops: [], selection: caret(known, 0) };
  const slide = thereIs(document.slides[index], `slide ${index}`);
  const master = document.notesMaster ?? defaultNotesMaster(document);
  if (!document.notesMaster) draft.set(['notesMaster'], master);
  const written = typeof text === 'string' ? richText(text) : text, at = ['slides', index, 'notes'] as const;
  const own = master.shapes.filter(isHolder), isBody = ({ placeholder: { type } }: Holder): boolean => type === 'body';
  const shapes = [...own, ...(own.some(isBody) ? [] : defaultNotesMaster(document).shapes.filter(isHolder).filter(isBody))].filter(({ placeholder: { type } }) => !isEdge(type) || type === 'slideNumber')
    .map((pattern, i) => holderLike(pattern, String(i + 2), i + 1)).map((shape) => (shape.placeholder?.type === 'body' ? { ...shape, text: written } : shape));
  if (!slide.notes) draft.set(at, { shapes } satisfies Notes);
  else draft.insert([...at, 'shapes'], slide.notes.shapes.length, shapes.filter(({ placeholder }) => placeholder?.type === 'body'));
  return { ops: draft.ops, selection: caret(notesPath(draft.document, index)!, 0) };
}

// Writes the notes of a slide anew, changing only what differs. To type in them, use the commands on text at `notesPath`.
export function setNotes<S>(document: Presentation, selection: S, index: number, text: string | RichText): Edit<S> {
  thereIs(document.slides[index], `slide ${index}`);
  const path = notesPath(document, index), written = typeof text === 'string' ? richText(text) : text;
  if (!path) return { ops: plainText(written) ? openNotes(document, index, written).ops : [], selection };
  const draft = new Draft(document);
  if (typeof text !== 'string') draft.turn(path, text);
  else {
    const delta = rewrite(draft.get<RichText>(path)!, text.split('\n').map((line) => ({ text: line })));
    if (delta.length) draft.add({ path, delta });
  }
  return keeping(document, selection, draft.ops);
}

export function removeNotes<S>(document: Presentation, selection: S, index: number): Edit<S> {
  const draft = new Draft(document);
  thereIs(document.slides[index], `slide ${index}`);
  draft.set(['slides', index, 'notes'], undefined);
  return { ops: draft.ops, selection };
}
