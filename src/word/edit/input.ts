// What a browser says that somebody wants (core/text/edit/input), as commands on a Word document.
import { isCaret, selectGap, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { Input } from '../../core/text/edit/input/index.ts';
import type { WordDocument } from '../model.ts';
import { clearFormatting, formatParagraphs, formatText, toggleText } from './format.ts';
import { indentList, toggleList } from './lists.ts';
import { setLink } from './marks.ts';
import { backspace, deleteForward, deleteSelection, enter, insertLineBreak, takeOut } from './text.ts';

// Undefined for what is not up to this: undo and redo are the editor's, what is pasted comes from the event, colors are of the
// browser's own notation. Where a line ends is known to the layout; without it, deleting up to there takes all of the paragraph.
export function doInput(document: WordDocument, selection: TextSelection, input: Input): TextEdit | undefined {
  switch (input.does) {
    case 'enter': return enter(document, selection);
    case 'lineBreak': return insertLineBreak(document, selection);
    case 'cut': return isCaret(selection) ? undefined : takeOut(document, selectGap(document, selection));
    case 'delete': {
      const what = selectGap(document, selection);
      if (input.unit === 'selection') return isCaret(selection) ? undefined : deleteSelection(document, what);
      return (input.direction < 0 ? backspace : deleteForward)(document, what, input.unit === 'line' ? 'paragraph' : input.unit);
    }
    case 'toggle': return toggleText(document, selection, input.what);
    case 'align': return formatParagraphs(document, selection, { align: input.to });
    case 'list': return toggleList(document, selection, input.kind);
    case 'indent': return indentList(document, selection, input.direction);
    case 'clear': return clearFormatting(document, selection);
    case 'link': return setLink(document, selection, input.value ? { url: input.value } : null);
    case 'font': return formatText(document, selection, { font: { latin: input.value, other: input.value } });
    case 'color': case 'highlight': case 'rule': case 'undo': case 'redo': case 'paste': case 'drop': return undefined;
  }
}
