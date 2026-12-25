// The notes to a slide. A slide has a notes page once something is written there.
import { Draft } from '../../core/drawing/edit/index.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { caret, type TextSelection } from '../../core/text/edit/index.ts';
import { plainText, richText, type RichText } from '../../core/text/text.ts';
import { defaultNotesMaster } from '../create.ts';
import type { Notes, Presentation, Slide } from '../model.ts';
import { holderLike, isEdge, isHolder } from './placeholders.ts';
import { rewrite } from './rewrite.ts';

// Where the text of a slide's notes is, if there is any.
export function notesPath({ slides }: Presentation, index: number): Path | undefined {
  const at = slides[index]?.notes?.shapes.findIndex((shape) => shape.type === 'shape' && shape.placeholder?.type === 'body' && shape.text) ?? -1;
  return at < 0 ? undefined : ['slides', index, 'notes', 'shapes', at, 'text'];
}

export function notesOf(presentation: Presentation, { notes }: Slide): RichText | undefined {
  const body = notes?.shapes.find((shape) => shape.placeholder?.type === 'body');
  return body?.type === 'shape' ? body.text : undefined;
}

// Makes sure that a slide has notes to write in, with this text to begin with, and puts the caret there.
export function openNotes(document: Presentation, index: number, text: string | RichText = ''): Edit<TextSelection | undefined> {
  const known = notesPath(document, index), draft = new Draft(document);
  if (known) return { ops: [], selection: caret(known, 0) };
  const slide = document.slides[index];
  if (!slide) return { ops: [], selection: undefined };
  const master = document.notesMaster ?? defaultNotesMaster(document);
  if (!document.notesMaster) draft.set(['notesMaster'], master);
  const written = typeof text === 'string' ? richText(text) : text, at = ['slides', index, 'notes'] as const;
  const shapes = master.shapes.filter(isHolder).filter(({ placeholder: { type } }) => !isEdge(type) || type === 'slideNumber')
    .map((pattern, i) => holderLike(pattern, String(i + 2), i + 1)).map((shape) => (shape.placeholder?.type === 'body' ? { ...shape, text: written } : shape));
  if (!slide.notes) draft.set(at, { shapes } satisfies Notes);
  else draft.insert([...at, 'shapes'], slide.notes.shapes.length, shapes.filter(({ placeholder }) => placeholder?.type === 'body'));
  const path = notesPath(draft.document, index);
  return { ops: draft.ops, selection: path && caret(path, 0) };
}

// Writes the notes anew, changing only what differs. To type in them, use the commands on text at `notesPath`.
export function setNotes(document: Presentation, index: number, text: string | RichText): Edit<TextSelection | undefined> {
  const path = notesPath(document, index), written = typeof text === 'string' ? richText(text) : text;
  if (!path) return plainText(written) ? openNotes(document, index, written) : { ops: [], selection: undefined };
  const draft = new Draft(document);
  if (typeof text !== 'string') draft.turn(path, text);
  else {
    const delta = rewrite(draft.get<RichText>(path)!, text.split('\n').map((line) => ({ text: line })));
    if (delta.length) draft.add({ path, delta });
  }
  return { ops: draft.ops, selection: caret(path, 0) };
}

export function removeNotes(document: Presentation, index: number): Edit<undefined> {
  const draft = new Draft(document);
  if (document.slides[index]) draft.set(['slides', index, 'notes'], undefined);
  return { ops: draft.ops, selection: undefined };
}
