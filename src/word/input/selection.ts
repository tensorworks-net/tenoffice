// What is selected in a Word document: text, or drawings. Beside drawings there is no caret, and the text commands have nothing to work
// on but what is written in them.
import { chain, type Edit, type Path } from '../../core/document/op.ts';
import { drawingAt, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Editing } from '../../core/edit/editing.ts';
import { caret, select, textOf, type TextSelection } from '../../core/text/edit/index.ts';
import type { Command } from '../../core/text/edit/input/index.ts';
import { textLength } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';

export type WordSelection = TextSelection | DrawingSelection;

export const isDrawn = (selection: WordSelection): selection is DrawingSelection => 'drawings' in selection;

// Where the text goes on when drawings are no longer selected: before the first of them. With a `length` of 1 the drawing itself, as
// the text that it is in has it.
export function textAt(selection: WordSelection, length: 0 | 1 = 0): TextSelection {
  if (!isDrawn(selection)) return selection;
  const path = selection.drawings[0]?.path ?? [], object = path.slice(0, path.lastIndexOf('drawing')), at = object.at(-1);
  return typeof at === 'number' ? select(object.slice(0, -1), at, at + length) : caret(['body'], 0);
}

// The chart that somebody writes in, in a title or a label. It is selected too, with that part of it.
export function chartAround({ focus: { path } }: TextSelection): DrawingSelection | undefined {
  const at = path.lastIndexOf('chart');
  return at < 0 ? undefined : { drawings: [{ path: path.slice(0, at) }] };
}

// To be called after each change: when somebody else has deleted the drawings that are selected, the caret is where they were.
export function keepsPlace(editor: Editing<WordDocument, WordSelection>): () => void {
  let place: unknown;
  return () => {
    const { selection } = editor;
    if (selection && isDrawn(selection)) place = editor.keep(textAt(selection));
    else if (!selection && place !== undefined) editor.selection = editor.restore(place) ?? caret(['body'], 0);
  };
}

// The texts written in shapes, also in those of a group.
const textsOf = (drawing: Drawing | undefined, path: Path): Path[] => (drawing?.type === 'group' ? drawing.children.flatMap((child, i) => textsOf(child, [...path, 'children', i]))
  : drawing?.type === 'shape' && drawing.text ? [[...path, 'text']] : []);

// A command on text for a button: `input.run(onText((document, selection) => insertTable(document, selection, 2, 3)))`. While drawings
// are selected, or somebody writes in a chart, it does nothing, or, if it is one that only formats, it is done to all that is written in
// them, or to that: `onText(…, true)`.
export const onText = (command: Command<WordDocument, TextSelection>, formats = false): Command<WordDocument, WordSelection> => (document, selection) => {
  if (!formats && (isDrawn(selection) || chartAround(selection))) return undefined;
  if (!isDrawn(selection)) return command(document, selection);
  const texts = selection.drawings.flatMap(({ path }) => textsOf(drawingAt(document, path), path));
  // One without any text stands in a paragraph all the same, which can be centered.
  const all = texts.length ? texts.map((path) => select(path, 0, textLength(textOf(document, path)))) : [textAt(selection, 1)];
  const { ops } = chain<WordDocument, WordSelection>(document, selection, ...all.map((text) => (document: WordDocument): Edit<WordSelection> => ({ ops: command(document, text)?.ops ?? [], selection })));
  return { ops, selection };
};
