// What a browser says that somebody wants (core/text/edit/input), as commands on the text of a shape, or on all that is written in the
// shapes that are selected.
import {
  anythingBefore, blockAt, clearFormatting, deleteBackward, deleteForward, deleteSelection, formatParagraphs, formatText, isCaret, select, selectGap, splitParagraph, textOf, toggleBullets, toggleText, TOGGLES, typeText, type TextContext, type TextEdit, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { Input } from '../../core/text/edit/input/index.ts';
import type { Bullet } from '../../core/text/properties.ts';
import { blockStarts, isParagraph, LINE_BREAK, textLength } from '../../core/text/text.ts';
import { pickedIn, type ShapeSelection } from '../edit/context.ts';
import { leavesOf } from '../edit/look.ts';
import { TEXT } from '../edit/text.ts';
import type { VisioDocument } from '../model.ts';

const LISTS: Readonly<Record<'bullet' | 'number', Bullet | undefined>> = { bullet: undefined, number: { type: 'number', scheme: 'arabicPeriod' } };

// What only formats. Undefined: it is something else.
export function format(drawing: VisioDocument, selection: TextSelection, input: Input, context: TextContext<VisioDocument> = TEXT): TextEdit | undefined {
  switch (input.does) {
    case 'toggle': return toggleText(drawing, selection, context, TOGGLES[input.what]);
    case 'align': return formatParagraphs(drawing, selection, context, { align: input.to });
    case 'list': return toggleBullets(drawing, selection, context, LISTS[input.kind]);
    case 'clear': return clearFormatting(drawing, selection, context);
    case 'font': return formatText(drawing, selection, context, { font: { latin: input.value } });
    default: return undefined;
  }
}

// Undefined for what is not up to this: undo and redo are the editor's, what is pasted comes from the event.
export function doInput(drawing: VisioDocument, selection: TextSelection, input: Input): TextEdit | undefined {
  switch (input.does) {
    case 'enter': return splitParagraph(drawing, selection);
    case 'lineBreak': return typeText(drawing, selection, LINE_BREAK);
    case 'cut': return deleteSelection(drawing, selectGap(drawing, selection));
    case 'delete': {
      if (input.unit === 'selection' || !isCaret(selection)) return deleteSelection(drawing, selectGap(drawing, selection));
      const unit = input.unit === 'line' ? 'paragraph' : input.unit;
      if (input.direction > 0) return deleteForward(drawing, selection, unit);
      const bullet = atStart(drawing, selection);
      return bullet ? toggleBullets(drawing, selection, TEXT, bullet) : deleteBackward(drawing, selection, unit);
    }
    default: return format(drawing, selection, input);
  }
}

// The bullet that the caret stands right behind: it is what goes first.
function atStart(drawing: VisioDocument, { focus: { path, offset } }: TextSelection): Bullet | undefined {
  const text = textOf(drawing, path), { index } = blockAt(text, offset), paragraph = text.blocks[index];
  if (!isParagraph(paragraph) || anythingBefore(paragraph, offset - blockStarts(text)[index]!)) return undefined;
  const { bullet } = TEXT.paragraph(drawing, path, paragraph);
  return bullet && bullet.type !== 'none' ? bullet : undefined;
}

// All that is written in shapes, with what is in groups, for commands on text. Undefined: there is nothing.
export function allTexts(drawing: VisioDocument, shapes: ShapeSelection): { readonly selection: TextSelection; readonly context: TextContext<VisioDocument> } | undefined {
  const paths = [...leavesOf(drawing, pickedIn(drawing, shapes))].flatMap(({ path, shape }) => (shape.text ? [[...path, 'text']] : [])), [first] = paths;
  if (!first) return undefined;
  const whole = (path: (typeof paths)[number]) => ({ path, from: 0, to: textLength(textOf(drawing, path)) });
  return { selection: select(first, 0, whole(first).to), context: { ...TEXT, ranges: () => paths.map(whole) } };
}
