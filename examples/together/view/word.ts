// A Word document in an element, to write in, with what others have selected in it. Only the pages in sight are drawn, and
// those after them are laid out in the pauses.
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { PIXELS_PER_POINT, showPage, stackPages, type Scene } from '@tensorworks-net/tenoffice/core/paint';
import type { WordDocument } from '@tensorworks-net/tenoffice/word';
import { applyStyle, select, toggleText } from '@tensorworks-net/tenoffice/word/edit';
import { isDrawn, onText, placeOf, selectedRects, wordInput, type WordSelection } from '@tensorworks-net/tenoffice/word/input';
import { layoutDocument, loadPainters, needsPainters, paintPage, type LaidPage, type Painters, type WordLayout } from '@tensorworks-net/tenoffice/word/layout';
import type { Show } from '../kinds.ts';
import { caretMark, element, selectedMark } from './marks.ts';

const fonts = canvasFonts();

export const showWord: Show<WordDocument, WordSelection> = async (parent, editor, presence) => {
  let painters: Painters = await loadPainters(editor.document), layout = layoutDocument(editor.document, { fonts, ...painters });
  const view = element('div', 'window', parent), all = element('div', 'all', view), pages = element('div', '', all), marks = element('div', '', all);
  const canvases = new Map<number, { readonly page: LaidPage; readonly grips: Scene; readonly canvas: HTMLCanvasElement }>(); // by the number of the page
  let stack = stackPages(layout.expected), frame = 0, stop = (): void => {};
  editor.selection ??= select(['body'], 0);

  const draw = (): void => {
    frame = 0;
    stack = stackPages(layout.expected);
    Object.assign(all.style, { width: `${stack.width}px`, height: `${stack.height}px` });
    const seen = stack.seen(view.scrollTop, view.scrollTop + view.clientHeight).flatMap((index) => layout.pageAt(index) ?? []);
    for (const [index, { canvas }] of canvases) if (!seen.some((page) => page.index === index)) {
      canvas.remove();
      canvases.delete(index);
    }
    for (const page of seen) {
      const known = canvases.get(page.index), grips = input.marks(page.index), canvas = known?.canvas ?? element('canvas', 'page', pages), place = stack.places[page.index]!;
      Object.assign(canvas.style, { left: `${place.x}px`, top: `${place.y}px` });
      if (known?.page !== page || grips.length || known.grips.length) {
        const painted = paintPage(layout.context, page);
        void showPage(canvas, { ...painted, scene: [...painted.scene, ...grips] }, { fonts, media: editor.document.media });
      }
      canvases.set(page.index, { page, grips, canvas });
    }
    marks.replaceChildren();
    const { selection } = input.shown;
    mark(selection, seen, '#000000');
    for (const other of presence?.others ?? []) if (other.selection) mark(other.selection, seen, other.color, other.name);
  };
  const soon = (): void => { frame ||= requestAnimationFrame(draw); };

  // What somebody has selected, and where they write, with their name if it is not oneself.
  const mark = (selection: WordSelection, seen: readonly LaidPage[], color: string, name?: string): void => {
    for (const { page, matrix, rects } of selectedRects(layout, selection, seen)) {
      const { x, y } = stack.places[page]!;
      selectedMark(marks, rects, name && color, { at: [x, y], scale: PIXELS_PER_POINT, matrix });
    }
    const at = placeOf(layout, selection, name ? seen : undefined);
    if (!at) return;
    const [x, y] = stack.place(at), height = at.height * PIXELS_PER_POINT;
    if (name || !isDrawn(selection)) caretMark(marks, { x, y, height, angle: at.angle }, color, name); // drawings have handles
    if (!name) input.place(x, y, height);
  };

  const show = (next: WordLayout): void => {
    layout = next;
    stop();
    // Give the visible pages the first frame after a keystroke. Otherwise the timer for the rest of the
    // document can use up that frame before the caret moves.
    const start = requestAnimationFrame(() => { stop = layout.finishLater(soon); });
    stop = () => cancelAnimationFrame(start);
  };

  const input = wordInput({
    editor,
    label: 'Document',
    layout: () => layout,
    pointAt({ clientX, clientY }) {
      const { left, top } = all.getBoundingClientRect();
      return stack.at(clientX - left, clientY - top);
    },
    changed() {
      const { document } = input.shown;    // with what is being dragged where the pointer has it
      if (document !== layout.document) show(layout.update(document));
      // Something may have come in that there was nothing of, such as a chart.
      if (needsPainters(document, painters)) void loadPainters(document).then((all) => { painters = { ...painters, ...all }; show(layout.withOptions({ fonts, ...painters })); soon(); });
      presence?.update();                  // what one has selected may be all that is new
      soon();
    },
  });
  stop = layout.finishLater(soon);
  const deaf = input.listen(all), quiet = presence?.subscribe(soon), watch = new ResizeObserver(soon);
  view.addEventListener('scroll', soon);
  watch.observe(view);
  return {
    buttons: {
      Bold: () => input.run(onText((document, selection) => toggleText(document, selection, 'bold'), true)),
      Heading: () => input.run(onText((document, selection) => applyStyle(document, selection, 'Heading2'))),
    },
    stop() {
      stop();
      deaf();
      quiet?.();
      watch.disconnect();
      cancelAnimationFrame(frame);
      view.remove();
    },
  };
};
