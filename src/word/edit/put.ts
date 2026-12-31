// What is put into a line by a command, such as a field: it looks like the text that would be typed there.
import { caret, piecesIn, rangeOf, textOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { Inline } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { paragraphAt } from './text.ts';
import { insertFragment } from './whole.ts';

export const putInLine = (document: WordDocument, selection: TextSelection, content: (look: CharacterProps) => readonly Inline[]): TextEdit =>
  insertFragment(document, selection, { blocks: [{ type: 'paragraph', props: {}, content: content(lookAt(document, selection)), open: true }] });

function lookAt(document: WordDocument, selection: TextSelection): CharacterProps {
  const { path, from } = rangeOf(document, selection), text = textOf(document, path), at = paragraphAt(document, caret(path, from));
  const before = at && [...piecesIn(text, at.start, from)].findLast((piece) => piece.text !== undefined && !piece.props.link);
  const { style: _, ...look } = before?.props ?? at?.paragraph.mark ?? {};
  return { ...look, ...(before?.props.style !== undefined && { style: before.props.style }), ...clean(selection.pending) };
}
const clean = (pending: TextSelection['pending']): CharacterProps => Object.fromEntries(Object.entries(pending ?? {}).filter(([, value]) => value !== null)) as CharacterProps;
