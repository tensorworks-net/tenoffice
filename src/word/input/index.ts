// Writing in a Word document that is shown in a browser: keys, input methods, the pointer and the clipboard, all of it
// done by the commands of word/edit on the pages of word/layout. An application only has to say which page is where:
//
//   const editor = editDocument(document);
//   let layout = layoutDocument(editor.document, options);
//   const input = wordInput({
//     editor,
//     layout: () => layout,
//     pointAt: (event) => stack.at(x, y),                            // `stackPages` of core/paint knows it
//     changed() {
//       layout = layout.update(editor.document);
//       …                                   // draw the pages again, and what is on them: `caret`, `selectedRects`
//       input.place(…);                     // where the caret is
//     },
//   });
//   const stop = input.listen(element);
import { EditorInput, fieldOf, typeOver, type Clipboard, type EditorInputOptions } from '../../core/text/edit/input/index.ts';
import { isCaret, selectAll, selectOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import { PAGE_BREAK } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { clipboardWriter, fromClipboard } from '../edit/clipboard/exchange.ts';
import { copy } from '../edit/clipboard/copy.ts';
import { paste } from '../edit/clipboard/paste.ts';
import { doInput } from '../edit/input.ts';
import { inputRule } from '../edit/input-rules.ts';
import { tab } from '../edit/keys.ts';
import { deleteSelection, typeText } from '../edit/text.ts';
import type { WordLayout } from '../layout/layout.ts';
import { lineEdges, lineStarts } from '../layout/positions.ts';
import { moveTo, pointTo, sideOf } from './moving.ts';

export { moveTo, pointTo, selectedRects, sideOf, type Moved } from './moving.ts';

export interface WordInputOptions extends EditorInputOptions<WordDocument, TextSelection> {
  readonly layout: () => WordLayout;       // of the document as it is now
  readonly pointAt: (event: MouseEvent) => PagePoint | undefined;
}

export function wordInput({ layout, pointAt, ...options }: WordInputOptions): EditorInput<WordDocument, TextSelection> {
  const { editor } = options, moved = (selection: TextSelection | undefined): TextEdit | undefined => selection && { ops: [], selection };
  let column: { readonly x?: number; readonly selection: TextSelection } | undefined; // that the caret keeps to from line to line
  let begun: unknown;                      // what the pointer had selected where it was pressed, kept through what others change
  // What makes RTF and HTML is loaded when there is something that could be copied, for a copy event does not wait.
  let write: ((fragment: WordDocument) => Clipboard) | undefined, loading: Promise<unknown> | undefined;
  const changed = (): void => {
    if (!loading && editor.selection && !isCaret(editor.selection)) loading = clipboardWriter().then((writer) => { write = writer; });
    options.changed?.();
  };

  return new EditorInput({ ...options, changed }, {
    // Of a layout that is not up to date yet nobody knows where the lines end.
    field: (document, selection) => fieldOf(document, selection, undefined, layout().document === document ? (path, from, to) => lineStarts(layout(), path, from, to) : undefined),
    type: (document, selection, typing) => typeOver(document, selection, typing, typeText),
    typed: inputRule,
    input(document, selection, input) {
      if (input.does !== 'delete' || input.unit !== 'line' || !isCaret(selection)) return doInput(document, selection, input);
      const { path, offset } = selection.focus, line = lineEdges(layout(), selection.focus, sideOf(selection)), edge = input.direction < 0 ? line?.start : line?.end;
      if (!edge || edge.offset === offset) return doInput(document, selection, { ...input, unit: 'letter' }); // as on a Mac, on to the next line
      return deleteSelection(document, selectOf({ path, from: Math.min(offset, edge.offset), to: Math.max(offset, edge.offset) }));
    },
    press(document, selection, press) {
      if (press.does === 'move') {
        const next = moveTo(layout(), selection, press, column?.selection === selection ? column.x : undefined);
        column = next;
        return moved(next.selection);
      }
      if (press.does === 'tab') return tab(document, selection, press.back);
      if (press.does === 'enter' && press.held === 'command') return typeText(document, selection, PAGE_BREAK);
      return press.does === 'all' ? moved(selectAll(document, selection)) : undefined;
    },
    point(_, selection, { event, phase, clicks }) {
      const place = phase === 'up' ? undefined : pointAt(event);
      if (!place) return undefined;
      const from = phase === 'drag' ? editor.restore(begun) : event.shiftKey ? selection : undefined, next = pointTo(layout(), place, clicks, from);
      if (phase === 'down') begun = next && editor.keep(event.shiftKey && selection ? selection : next);
      return moved(next);
    },
    copy: (document, selection) => { const fragment = write && copy(document, selection); return fragment && write!(fragment); },
    async paste(clipboard, files) {
      const picture = files.find(({ type }) => type.startsWith('image/'));
      if (picture && !clipboard['text/html'] && !clipboard['text/rtf']) {
        const [{ insertPicture }, { pictureFrom }] = await Promise.all([import('../edit/objects/index.ts'), import('../../core/drawing/edit/media.ts')]);
        const media = pictureFrom(new Uint8Array(await picture.arrayBuffer()), picture.type, picture.name);
        return (document, selection) => insertPicture(document, selection, media);
      }
      const fragment = await fromClipboard(clipboard);
      return fragment === undefined ? undefined : (document, selection) => paste(document, selection, fragment);
    },
  });
}
