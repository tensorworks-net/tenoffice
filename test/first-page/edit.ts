// And what it needs beyond that for somebody to write in it.
import { editDocument, select } from '@tensorworks-net/tenoffice/word/edit';
import { selectedRects, wordInput } from '@tensorworks-net/tenoffice/word/input';
import { caret, type WordLayout } from '@tensorworks-net/tenoffice/word/layout';
import './show.ts';

let { layout } = globalThis as unknown as { layout: WordLayout };
const editor = editDocument(layout.document);
editor.selection = select(['body'], 0);
const input = wordInput({
  editor,
  layout: () => layout,
  pointAt: ({ offsetX, offsetY }) => ({ page: 0, x: offsetX, y: offsetY }),
  changed() {
    layout = layout.update(editor.document);
    const at = caret(layout, editor.selection!.focus);
    if (at) input.place(at.x, at.y, at.height);
    selectedRects(layout, editor.selection!);
  },
});
input.listen(document.body);
input.focus();
Object.assign(globalThis, { ready: true });
